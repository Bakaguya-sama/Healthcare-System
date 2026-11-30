import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { UserRole, AccountStatus } from '../../../../../core/domain/user.enums';
import {
  DoctorProfile,
  DoctorProfileSchema,
} from '../doctors/doctor-profile.schema';
import {
  AdminProfile,
  AdminProfileSchema,
} from '../admins/admin-profile.schema';
import { Address, AddressSchema } from './address.schema';

export type UserDocument = HydratedDocument<User> & {
  createdAt: Date;
  updatedAt: Date;
};

// timestamps: true -> Mongoose tự thêm & quản lý createdAt / updatedAt (camelCase, tự động)
@Schema({ timestamps: true, collection: 'users' })
export class User {
  @Prop({ required: true, trim: true })
  fullName: string;

  @Prop({ lowercase: true, trim: true })
  email?: string;

  // select: false -> mặc định KHÔNG trả về passwordHash khi query, phải .select('+passwordHash') khi cần (vd lúc login)
  @Prop({ select: false })
  passwordHash?: string;

  /** Present only after a local email-verification OTP is consumed. */
  @Prop({ type: Date, default: null })
  emailVerifiedAt?: Date | null;

  @Prop() gender: string;

  @Prop() dateOfBirth: Date;

  @Prop({ type: String, enum: UserRole, required: true })
  role: UserRole;

  @Prop() phoneNumber: string;

  /** Present only after a trusted phone verification flow consumes an OTP. */
  @Prop({ type: Date, default: null })
  phoneVerifiedAt?: Date | null;

  // Ảnh đại diện chung cho Bác sĩ, Bệnh nhân, Admin
  @Prop() avatarUrl: string;

  @Prop() avatarPublicId: string;

  @Prop({ type: String, enum: AccountStatus, default: AccountStatus.ACTIVE })
  accountStatus: AccountStatus;

  @Prop({ default: false }) isOnline: boolean;

  @Prop({ type: AddressSchema }) address: Address;

  @Prop() banReason: string;

  // Chỉ có giá trị khi role = 'doctor'
  @Prop({ type: DoctorProfileSchema })
  doctorProfile?: DoctorProfile;

  // Chỉ có giá trị khi role = 'admin'
  @Prop({ type: AdminProfileSchema })
  adminProfile?: AdminProfile;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: 'string' } },
  },
);
UserSchema.index({ role: 1, accountStatus: 1 });
UserSchema.index({ 'doctorProfile.specialty': 1 });
UserSchema.index({ 'doctorProfile.verificationStatus': 1 });
UserSchema.index({ 'doctorProfile.averageRating': -1 });
