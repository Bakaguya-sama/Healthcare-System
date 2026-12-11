import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../../domain/entities/users/user.schema';
import { UpdateUserDto } from '../../presentation/dto/users/update-user.dto';
import {
  UserRole,
  DoctorVerificationStatus,
  AccountStatus,
} from '../../../../core/domain/user.enums';
import { DoctorPrefillData } from '../../presentation/dto/doctors/doctor-prefill.dto';
import {
  CloudinaryService,
  type CloudinaryUploadResult,
} from '../../../../infrastructure/files/cloudinary.service';
import { UsersCacheService } from './users-cache.service';
import { QueryUsersDto } from '../../presentation/dto/users/query-users.dto';

const USER_PUBLIC_READ_PROJECTION =
  '_id fullName email emailVerifiedAt gender dateOfBirth role phoneNumber avatarUrl accountStatus isOnline address banReason createdAt updatedAt';
const USER_ADMIN_SEARCH_PROJECTION = `${USER_PUBLIC_READ_PROJECTION} doctorProfile.specialty doctorProfile.workplace doctorProfile.verificationStatus adminProfile.adminRole`;
// Legacy array endpoints remain bounded until their canonical paginated adapters are introduced.
const DIRECTORY_RESULT_HARD_CAP = 100;

export type ProfileReport = {
  id: string;
  reason: string;
  date: string;
  resolved: boolean;
};

export type DoctorReview = {
  id: string;
  reviewer_name: string;
  reviewer_avatar_initials?: string;
  rating: number;
  comment: string;
  created_at: string;
};

export type DoctorReviewMetrics = {
  average_rating: number;
  total_reviews: number;
  rating_distribution: Record<number, number>;
};

export type NotificationAudiencePageInput = {
  targetType: 'individual' | 'segment' | 'all';
  userIds?: string[];
  roles?: Array<'patient' | 'doctor'>;
  after?: { createdAt: Date; userId: string };
  upperBound: { createdAt: Date; userId: string };
  limit: number;
};

export type NotificationAudienceUser = {
  id: string;
  role: UserRole.PATIENT | UserRole.DOCTOR;
  createdAt: Date;
};

export type CareIdentitySummary = {
  id: string;
  fullName: string;
  avatarUrl?: string;
  role: UserRole.PATIENT | UserRole.DOCTOR;
  specialty?: string;
};

export type UserProfileResponse = {
  id: string;
  full_name: string;
  email?: string;
  phone_number: string;
  date_of_birth: string;
  gender: string;
  account_status: 'active' | 'banned';
  created_at: string;
  address_display: string;
  role: 'admin' | 'patient' | 'doctor';
  avatar_url?: string;
  reports?: ProfileReport[];
  doctor_reviews?: DoctorReview[];
  doctor_review_metrics?: DoctorReviewMetrics;
  role_specific?: {
    specialty?: string;
    workplace?: string;
    experience_years?: number;
    verified_at?: string;
    verification_status?: 'pending' | 'approved' | 'rejected';
    reject_reason?: string;
    admin_role?: 'super_admin' | 'user_manager' | 'ai_manager';
  };
};

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly usersCache: UsersCacheService,
  ) {}

  /** Public application query used by notification campaigns; admins are never eligible. */
  async getNotificationAudienceUpperBound(startedAt: Date) {
    const user = await this.userModel
      .findOne({
        // Strict cutoff: an account created at the exact start millisecond is
        // outside the frozen audience, including a concurrent insert sharing
        // that millisecond. The _id remains the stable tie-breaker below.
        createdAt: { $lt: startedAt },
        $or: [
          { role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
          {
            role: UserRole.DOCTOR,
            accountStatus: AccountStatus.ACTIVE,
            'doctorProfile.verificationStatus':
              DoctorVerificationStatus.APPROVED,
          },
        ],
      })
      .select('_id createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .lean()
      .exec();
    return user
      ? { createdAt: user.createdAt, userId: String(user._id) }
      : null;
  }

  private buildNotificationAudienceFilter(
    input: Pick<
      NotificationAudiencePageInput,
      'targetType' | 'userIds' | 'roles'
    >,
  ): Record<string, unknown> | null {
    const eligible = [
      { role: UserRole.PATIENT, accountStatus: AccountStatus.ACTIVE },
      {
        role: UserRole.DOCTOR,
        accountStatus: AccountStatus.ACTIVE,
        'doctorProfile.verificationStatus': DoctorVerificationStatus.APPROVED,
      },
    ];
    const roles =
      input.targetType === 'all' || input.targetType === 'individual'
        ? [UserRole.PATIENT, UserRole.DOCTOR]
        : (input.roles?.map((role) => role as UserRole) ?? []);
    const matched = eligible.filter((entry) =>
      roles.includes(entry.role as UserRole),
    );
    if (matched.length === 0) return null;

    const filter: Record<string, unknown> = { $or: matched };
    if (input.targetType === 'individual') {
      const validIds = (input.userIds ?? []).filter((id) =>
        Types.ObjectId.isValid(id),
      );
      if (validIds.length === 0) return null;
      filter._id = { $in: validIds.map((id) => new Types.ObjectId(id)) };
    }
    return filter;
  }

  /** Counts active Patient/approved Doctor accounts matching a campaign target. */
  async countNotificationAudience(
    input: Pick<
      NotificationAudiencePageInput,
      'targetType' | 'userIds' | 'roles'
    >,
  ): Promise<number> {
    const filter = this.buildNotificationAudienceFilter(input);
    if (!filter) return 0;
    return this.userModel.countDocuments(filter).exec();
  }

  /** Scans active Patient/approved Doctor accounts with a stable (createdAt, _id) cursor. */
  async findNotificationAudiencePage(
    input: NotificationAudiencePageInput,
  ): Promise<NotificationAudienceUser[]> {
    const baseFilter = this.buildNotificationAudienceFilter(input);
    if (!baseFilter) return [];
    const filter: Record<string, unknown> = {
      ...baseFilter,
      $and: [
        {
          $or: [
            { createdAt: { $lt: input.upperBound.createdAt } },
            {
              createdAt: input.upperBound.createdAt,
              _id: { $lte: new Types.ObjectId(input.upperBound.userId) },
            },
          ],
        },
      ],
    };
    if (input.after) {
      (filter.$and as Record<string, unknown>[]).push({
        $or: [
          { createdAt: { $gt: input.after.createdAt } },
          {
            createdAt: input.after.createdAt,
            _id: { $gt: new Types.ObjectId(input.after.userId) },
          },
        ],
      });
    }
    const users = await this.userModel
      .find(filter)
      .select('_id role createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .limit(Math.max(1, Math.min(input.limit, 501)))
      .lean()
      .exec();
    return users.map((user) => ({
      id: String(user._id),
      role: user.role as UserRole.PATIENT | UserRole.DOCTOR,
      createdAt: user.createdAt,
    }));
  }

  async isActiveNotificationRecipient(userId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(userId)) return false;
    return Boolean(
      await this.userModel.exists({
        _id: new Types.ObjectId(userId),
        accountStatus: AccountStatus.ACTIVE,
        $or: [
          { role: UserRole.PATIENT },
          {
            role: UserRole.DOCTOR,
            'doctorProfile.verificationStatus':
              DoctorVerificationStatus.APPROVED,
          },
        ],
      }),
    );
  }

  private formatAddress(address?: {
    street?: string;
    ward?: string;
    district?: string;
    city?: string;
    country?: string;
  }) {
    if (!address) {
      return '-';
    }

    const parts = [
      address.street,
      address.ward,
      address.district,
      address.city,
      address.country,
    ].filter(Boolean);

    return parts.length > 0 ? parts.join(', ') : '-';
  }

  async findAll() {
    const users = await this.userModel
      .find({
        $or: [
          { role: { $ne: UserRole.DOCTOR } },
          {
            role: UserRole.DOCTOR,
            accountStatus: AccountStatus.ACTIVE,
            'doctorProfile.verificationStatus':
              DoctorVerificationStatus.APPROVED,
          },
        ],
      })
      .select(`${USER_PUBLIC_READ_PROJECTION} doctorProfile.specialty`)
      .sort({ _id: 1 })
      .limit(DIRECTORY_RESULT_HARD_CAP)
      .lean();
    return users.map((user) =>
      user.role === UserRole.DOCTOR
        ? { ...user, specialty: user.doctorProfile?.specialty }
        : user,
    );
  }

  async findCareIdentitySummaries(
    ids: readonly string[],
  ): Promise<CareIdentitySummary[]> {
    const objectIds = [...new Set(ids)]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (!objectIds.length) return [];
    const users = await this.userModel
      .find({
        _id: { $in: objectIds },
        role: { $in: [UserRole.PATIENT, UserRole.DOCTOR] },
      })
      .select('_id fullName avatarUrl role doctorProfile.specialty')
      .lean()
      .exec();
    return users.map((user) => ({
      id: String(user._id),
      fullName: user.fullName,
      avatarUrl: user.avatarUrl || undefined,
      role: user.role as UserRole.PATIENT | UserRole.DOCTOR,
      specialty:
        user.role === UserRole.DOCTOR
          ? user.doctorProfile?.specialty || undefined
          : undefined,
    }));
  }

  async findAllPaged(query: QueryUsersDto) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const filter: Record<string, unknown> = {};
    if (query.role) filter.role = query.role;
    if (query.accountStatus) filter.accountStatus = query.accountStatus;
    if (query.search?.trim()) {
      const escaped = query.search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'i');
      filter.$or = [
        { fullName: pattern },
        { email: pattern },
        { phoneNumber: pattern },
      ];
    }
    const sort =
      query.sortOrder === 1 ? { _id: 1 as const } : { _id: -1 as const };
    const [items, total] = await Promise.all([
      this.userModel
        .find(filter)
        .select(USER_ADMIN_SEARCH_PROJECTION)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.userModel.countDocuments(filter),
    ]);
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  }

  async findDoctors() {
    return this.usersCache.getDoctorDirectory(() => this.loadDoctorDirectory());
  }

  private async loadDoctorDirectory() {
    return this.userModel
      .find({
        role: UserRole.DOCTOR,
        accountStatus: AccountStatus.ACTIVE,
        'doctorProfile.verificationStatus': DoctorVerificationStatus.APPROVED,
      })
      .select(`${USER_PUBLIC_READ_PROJECTION} doctorProfile`)
      .sort({ _id: 1 })
      .limit(DIRECTORY_RESULT_HARD_CAP)
      .lean();
  }

  async findDoctorByEmail(email: string): Promise<DoctorPrefillData> {
    const user = await this.userModel
      .findOne({ email: email })
      .select('_id fullName email phoneNumber role doctorProfile')
      .lean();

    if (!user) {
      throw new NotFoundException('User not found with this email.');
    }

    if (user.role !== UserRole.DOCTOR) {
      throw new NotFoundException('User is not a doctor.');
    }

    const doctorProfile = user.doctorProfile;

    if (!doctorProfile) {
      throw new NotFoundException('Doctor profile not found for this user.');
    }

    return {
      email: user.email ?? email,
      phoneNumber: user.phoneNumber ?? '',
      fullName: user.fullName,
      specialty: doctorProfile.specialty,
      workplace: doctorProfile.workplace,
      experienceYears: doctorProfile.experienceYears,
      verificationDocuments: doctorProfile.verificationDocuments,
      verificationStatus: doctorProfile.verificationStatus,
      rejectReason: doctorProfile.rejectReason,
    };
  }

  async findById(id: string) {
    const user = await this.userModel
      .findById(id)
      .select(`${USER_PUBLIC_READ_PROJECTION} doctorProfile adminProfile`)
      .lean();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async findProfileBaseById(id: string): Promise<UserProfileResponse> {
    const user = await this.userModel
      .findById(id)
      .select(`${USER_PUBLIC_READ_PROJECTION} doctorProfile adminProfile`)
      .lean();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const createdAtValue =
      'createdAt' in user
        ? (user as unknown as { createdAt?: Date }).createdAt
        : undefined;

    const profile: UserProfileResponse = {
      id: user._id.toString(),
      full_name: user.fullName,
      email: user.email,
      phone_number: user.phoneNumber ?? '',
      date_of_birth: user.dateOfBirth?.toISOString() || '',
      gender: user.gender ?? '',
      account_status:
        user.accountStatus as UserProfileResponse['account_status'],
      created_at: createdAtValue?.toISOString() ?? new Date().toISOString(),
      address_display: this.formatAddress(user.address),
      role: user.role,
      avatar_url: user.avatarUrl,
    };

    if (user.role === UserRole.DOCTOR) {
      const doctor = user.doctorProfile;
      if (doctor) {
        profile.role_specific = {
          specialty: doctor.specialty,
          workplace: doctor.workplace,
          experience_years: doctor.experienceYears,
          verified_at: doctor.verifiedAt
            ? new Date(doctor.verifiedAt).toISOString()
            : undefined,
          verification_status: doctor.verificationStatus,
          reject_reason: doctor.rejectReason,
        };
      }

      profile.doctor_review_metrics = {
        average_rating: doctor?.averageRating ?? 0,
        total_reviews: doctor?.reviewCount ?? 0,
        rating_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      };
    }

    if (user.role === UserRole.ADMIN) {
      const admin = user.adminProfile;

      if (admin) {
        profile.role_specific = {
          ...(profile.role_specific ?? {}),
          admin_role: admin.adminRole,
        };
      }
    }

    return profile;
  }

  async findDisplayUsersByIds(ids: string[]) {
    const objectIds = ids
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (objectIds.length === 0) return [];
    return this.userModel
      .find({ _id: { $in: objectIds } })
      .select('_id fullName avatarUrl')
      .lean<{ _id: Types.ObjectId; fullName: string; avatarUrl?: string }[]>();
  }

  async requireDoctorProfile(doctorUserId: string) {
    if (!Types.ObjectId.isValid(doctorUserId)) {
      throw new NotFoundException('Doctor profile not found');
    }
    const doctor = await this.userModel
      .findOne({
        _id: new Types.ObjectId(doctorUserId),
        role: UserRole.DOCTOR,
        doctorProfile: { $exists: true },
      })
      .select('_id fullName email avatarUrl doctorProfile')
      .lean();
    if (!doctor?.doctorProfile) {
      throw new NotFoundException('Doctor profile not found');
    }
    return doctor;
  }

  async applyDoctorRatingDelta(
    doctorUserId: string,
    ratingDelta: number,
    reviewCountDelta: number,
  ) {
    if (!Types.ObjectId.isValid(doctorUserId)) {
      throw new NotFoundException('Doctor profile not found');
    }
    const result = await this.userModel.updateOne(
      {
        _id: new Types.ObjectId(doctorUserId),
        role: UserRole.DOCTOR,
        doctorProfile: { $exists: true },
      },
      [
        {
          $set: {
            'doctorProfile.ratingSum': {
              $add: [{ $ifNull: ['$doctorProfile.ratingSum', 0] }, ratingDelta],
            },
            'doctorProfile.reviewCount': {
              $add: [
                { $ifNull: ['$doctorProfile.reviewCount', 0] },
                reviewCountDelta,
              ],
            },
            'doctorProfile.averageRating': {
              $let: {
                vars: {
                  nextSum: {
                    $add: [
                      { $ifNull: ['$doctorProfile.ratingSum', 0] },
                      ratingDelta,
                    ],
                  },
                  nextCount: {
                    $add: [
                      { $ifNull: ['$doctorProfile.reviewCount', 0] },
                      reviewCountDelta,
                    ],
                  },
                },
                in: {
                  $cond: [
                    { $gt: ['$$nextCount', 0] },
                    { $divide: ['$$nextSum', '$$nextCount'] },
                    0,
                  ],
                },
              },
            },
          },
        },
      ],
      { updatePipeline: true },
    );
    if (result.matchedCount === 0) {
      throw new NotFoundException('Doctor profile not found');
    }
    await this.usersCache.invalidateDoctorDirectory();
    return this.requireDoctorProfile(doctorUserId);
  }

  async findTopDoctors(limit: number) {
    return this.userModel
      .find({
        role: UserRole.DOCTOR,
        'doctorProfile.verificationStatus': DoctorVerificationStatus.APPROVED,
        'doctorProfile.reviewCount': { $gt: 0 },
      })
      .select('_id fullName avatarUrl doctorProfile')
      .sort({
        'doctorProfile.averageRating': -1,
        'doctorProfile.reviewCount': -1,
        _id: 1,
      })
      .limit(limit)
      .lean();
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    newFilesToUpload?: Express.Multer.File[],
  ) {
    const existingUser = await this.userModel.findById(id);
    if (!existingUser) throw new NotFoundException('User not found');

    const {
      specialty,
      workplace,
      existingVerificationDocuments,
      verificationDocuments,
      experienceYears,
      averageRating,
      ...userUpdatePayload
    } = dto;
    const canonicalUserUpdate: Record<string, unknown> = {
      ...userUpdatePayload,
    };
    void averageRating;

    const filter: Record<string, unknown> = { _id: id };
    const uploaded: CloudinaryUploadResult[] = [];
    const removed: { secureUrl: string; publicId: string }[] = [];
    const folder = `healthcare/doctors/verification/${id}`;
    let user;
    try {
      if (existingUser.role === UserRole.DOCTOR) {
        const profile = existingUser.doctorProfile;
        if (!profile) throw new ConflictException('Doctor profile not found');
        if (specialty !== undefined)
          canonicalUserUpdate['doctorProfile.specialty'] = specialty;
        if (workplace !== undefined)
          canonicalUserUpdate['doctorProfile.workplace'] = workplace;
        if (experienceYears !== undefined)
          canonicalUserUpdate['doctorProfile.experienceYears'] =
            experienceYears;
        if (
          existingVerificationDocuments !== undefined ||
          verificationDocuments !== undefined ||
          newFilesToUpload?.length
        ) {
          const previous = [...(profile.verificationDocuments ?? [])];
          const retained = this.resolveRetainedDoctorDocuments(
            previous,
            existingVerificationDocuments,
            verificationDocuments,
          );
          this.assertValidDoctorDocuments(newFilesToUpload ?? []);
          for (const file of newFilesToUpload ?? []) {
            uploaded.push(
              await this.cloudinaryService.uploadFile(
                {
                  ...file,
                  originalname:
                    randomUUID() + extname(file.originalname).toLowerCase(),
                },
                folder,
                'document',
                true,
              ),
            );
          }

          const next = [
            ...new Set([
              ...retained,
              ...uploaded.map(({ secureUrl }) => secureUrl),
            ]),
          ];
          filter.role = UserRole.DOCTOR;
          if (previous.length > 0) {
            filter['doctorProfile.verificationDocuments'] = previous;
          } else {
            filter.$or = [
              { 'doctorProfile.verificationDocuments': [] },
              { 'doctorProfile.verificationDocuments': null },
            ];
          }
          canonicalUserUpdate['doctorProfile.verificationDocuments'] = next;
          const kept = new Set(next);
          for (const secureUrl of previous) {
            if (kept.has(secureUrl)) continue;
            const publicId = this.cloudinaryService.ownedRawUploadId(
              secureUrl,
              folder,
            );
            if (publicId) removed.push({ secureUrl, publicId });
          }
        }
      }
      user = await this.userModel
        .findOneAndUpdate(filter, { $set: canonicalUserUpdate }, { new: true })
        .select('-passwordHash');
      if (!user) {
        if (filter.role === UserRole.DOCTOR)
          throw new ConflictException('Profile changed. Reload before saving');
        throw new NotFoundException('User not found');
      }
    } catch (error) {
      await this.cleanDoctorDocuments(uploaded);
      throw error;
    }
    await this.cleanDoctorDocuments(removed);

    if (String(existingUser.role) === UserRole.DOCTOR) {
      await this.usersCache.invalidateDoctorDirectory();
    }

    return user;
  }

  private resolveRetainedDoctorDocuments(
    previous: string[],
    retained?: string[],
    alias?: string[],
  ): string[] {
    if (retained && alias) {
      const aliasUrls = new Set(alias);
      const retainedUrls = new Set(retained);
      if (
        aliasUrls.size !== retainedUrls.size ||
        [...retainedUrls].some((url) => !aliasUrls.has(url))
      )
        throw new BadRequestException(
          'Conflicting retained verification documents',
        );
    }
    const selected = retained ?? alias ?? previous;
    const owned = new Set(previous);
    if (selected.some((url) => !owned.has(url)))
      throw new BadRequestException('Invalid retained verification document');
    return selected;
  }

  private async cleanDoctorDocuments(
    assets: ReadonlyArray<{ secureUrl: string; publicId: string }>,
  ) {
    for (const { secureUrl, publicId } of assets) {
      try {
        // If the outcome of the write is uncertain, check current references
        // before removing storage. Leave the asset alone if that check fails.
        if (
          !(await this.userModel.exists({
            'doctorProfile.verificationDocuments': secureUrl,
          }))
        )
          await this.cloudinaryService.deleteFile(publicId, 'document', true);
      } catch {
        this.logger.warn({
          event: 'doctor.verification_document.cleanup_failed',
        });
      }
    }
  }

  private assertValidDoctorDocuments(files: Express.Multer.File[]) {
    const allowedMimeTypes = new Set([
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    for (const file of files) {
      const mime = (file.mimetype ?? '').toLowerCase();
      const hasAllowedExt = /\.(pdf|doc|docx)$/i.test(file.originalname ?? '');
      const isValidType =
        allowedMimeTypes.has(mime) ||
        (mime === 'application/octet-stream' && hasAllowedExt);
      if (!isValidType) {
        throw new BadRequestException(
          'Invalid file type. Only PDF and Word documents are allowed.',
        );
      }
    }
  }

  async deactivate(id: string) {
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { accountStatus: AccountStatus.BANNED },
        { new: true },
      )
      .select('-passwordHash');
    if (!user) throw new NotFoundException('User not found');
    if (String(user.role) === UserRole.DOCTOR) {
      await this.usersCache.invalidateDoctorDirectory();
    }
    return user;
  }
}
