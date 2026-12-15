import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AiFeedback,
  AiFeedbackDocument,
} from '../../domain/feedback/ai-feedback.entity';
import {
  CreateAiFeedbackDto,
  UpdateAiFeedbackDto,
  QueryAiFeedbackDto,
} from '../../presentation/feedback/create-ai-feedback.dto';

const AI_FEEDBACK_READ_PROJECTION =
  '_id aiConversationId patientId content helpfulCount helpfulByUserIds isVerified verifiedAt createdAt updatedAt';

export type PublicAiFeedback = Omit<
  Record<string, unknown>,
  'helpfulByUserIds'
> & {
  helpfulCount: number;
  isVerified: boolean;
  verifiedAt: Date | null;
  isHelpful: boolean;
  isHelpfulByMe: boolean;
};

@Injectable()
export class AiFeedbacksService {
  constructor(
    @InjectModel(AiFeedback.name)
    private aiFeedbackModel: Model<AiFeedbackDocument>,
  ) {}

  private toObjectId(id: string, label: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} ID`);
    }
    return new Types.ObjectId(id);
  }

  private serializeFeedback(
    raw: unknown,
    viewerUserId?: string,
  ): PublicAiFeedback {
    const plain =
      raw &&
      typeof raw === 'object' &&
      'toObject' in raw &&
      typeof (raw as { toObject?: () => Record<string, unknown> }).toObject ===
        'function'
        ? (raw as { toObject: () => Record<string, unknown> }).toObject()
        : ((raw ?? {}) as Record<string, unknown>);

    const rawHelpfulBy = Array.isArray(plain.helpfulByUserIds)
      ? plain.helpfulByUserIds
      : [];
    const helpfulByIds = rawHelpfulBy.map((id) => String(id));
    const helpfulCount =
      typeof plain.helpfulCount === 'number' &&
      Number.isFinite(plain.helpfulCount)
        ? Math.max(0, plain.helpfulCount)
        : helpfulByIds.length;
    const isHelpful = Boolean(
      viewerUserId && helpfulByIds.includes(String(viewerUserId)),
    );

    const { helpfulByUserIds: _removed, ...rest } = plain;
    void _removed;

    return {
      ...rest,
      helpfulCount,
      isVerified: Boolean(plain.isVerified),
      verifiedAt: (plain.verifiedAt as Date | null | undefined) ?? null,
      isHelpful,
      isHelpfulByMe: isHelpful,
    };
  }

  async create(
    patientId: string,
    createDto: CreateAiFeedbackDto,
  ): Promise<PublicAiFeedback> {
    try {
      const feedback = new this.aiFeedbackModel({
        ...createDto,
        patientId: this.toObjectId(patientId, 'patient'),
        aiConversationId: this.toObjectId(
          createDto.aiConversationId,
          'AI conversation',
        ),
      });
      const saved = await feedback.save();
      return this.serializeFeedback(saved, patientId);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new BadRequestException(`Failed to create AI feedback: ${message}`);
    }
  }

  async findByPatientId(
    patientId: string,
    query: QueryAiFeedbackDto,
  ): Promise<{ data: PublicAiFeedback[]; total: number }> {
    const {
      page = 1,
      limit = 10,
      aiConversationId,
      sortBy = 'createdAt',
      sortOrder = -1,
    } = query;

    const filter: Record<string, unknown> = {
      patientId: this.toObjectId(patientId, 'patient'),
    };

    if (aiConversationId) {
      filter.aiConversationId = this.toObjectId(
        aiConversationId,
        'AI conversation',
      );
    }

    const skip = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.aiFeedbackModel
        .find(filter)
        .select(AI_FEEDBACK_READ_PROJECTION)
        .sort({ [sortBy]: sortOrder as any, _id: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.aiFeedbackModel.countDocuments(filter),
    ]);

    return {
      data: rows.map((row) => this.serializeFeedback(row, patientId)),
      total,
    };
  }

  async findByConversationId(
    aiConversationId: string,
    query: QueryAiFeedbackDto,
    viewerUserId?: string,
  ): Promise<{ data: PublicAiFeedback[]; total: number }> {
    const {
      page = 1,
      limit = 10,
      sortBy = 'createdAt',
      sortOrder = -1,
    } = query;

    const filter: Record<string, unknown> = {
      aiConversationId: this.toObjectId(aiConversationId, 'AI conversation'),
    };

    const skip = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.aiFeedbackModel
        .find(filter)
        .select(AI_FEEDBACK_READ_PROJECTION)
        .sort({ [sortBy]: sortOrder as any, _id: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.aiFeedbackModel.countDocuments(filter),
    ]);

    return {
      data: rows.map((row) => this.serializeFeedback(row, viewerUserId)),
      total,
    };
  }

  async findAll(
    query: QueryAiFeedbackDto,
    viewerUserId?: string,
  ): Promise<{ data: PublicAiFeedback[]; total: number }> {
    const {
      page = 1,
      limit = 10,
      aiConversationId,
      sortBy = 'createdAt',
      sortOrder = -1,
    } = query;

    const filter: Record<string, unknown> = {};
    if (aiConversationId) {
      filter.aiConversationId = this.toObjectId(
        aiConversationId,
        'AI conversation',
      );
    }

    const skip = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.aiFeedbackModel
        .find(filter)
        .select(AI_FEEDBACK_READ_PROJECTION)
        .populate('patientId', 'fullName email')
        .sort({ [sortBy]: sortOrder as any, _id: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.aiFeedbackModel.countDocuments(filter),
    ]);

    return {
      data: rows.map((row) => this.serializeFeedback(row, viewerUserId)),
      total,
    };
  }

  async findById(
    feedbackId: string,
    viewerUserId?: string,
  ): Promise<PublicAiFeedback> {
    const fid = this.toObjectId(feedbackId, 'AI feedback');
    const feedback = await this.aiFeedbackModel
      .findById(fid)
      .select(AI_FEEDBACK_READ_PROJECTION)
      .populate('patientId', 'fullName email')
      .lean()
      .exec();
    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found`,
      );
    }
    return this.serializeFeedback(feedback, viewerUserId);
  }

  async findByIdAndUserId(
    feedbackId: string,
    userId: string,
  ): Promise<PublicAiFeedback> {
    const fid = this.toObjectId(feedbackId, 'AI feedback');
    const uid = this.toObjectId(userId, 'user');
    const feedback = await this.aiFeedbackModel
      .findOne({
        _id: fid,
        patientId: uid,
      })
      .select(AI_FEEDBACK_READ_PROJECTION)
      .lean()
      .exec();

    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found or access denied`,
      );
    }
    return this.serializeFeedback(feedback, userId);
  }

  async update(
    feedbackId: string,
    userId: string,
    updateDto: UpdateAiFeedbackDto,
  ): Promise<PublicAiFeedback> {
    const fid = this.toObjectId(feedbackId, 'AI feedback');
    const uid = this.toObjectId(userId, 'user');
    const feedback = await this.aiFeedbackModel
      .findOne({
        _id: fid,
        patientId: uid,
      })
      .exec();

    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found or access denied`,
      );
    }

    if (updateDto.content !== undefined) {
      feedback.content = updateDto.content;
    }
    const saved = await feedback.save();
    return this.serializeFeedback(saved, userId);
  }

  async markHelpful(
    feedbackId: string,
    userId: string,
  ): Promise<PublicAiFeedback> {
    const fid = this.toObjectId(feedbackId, 'AI feedback');
    const uid = this.toObjectId(userId, 'user');

    const unmarked = await this.aiFeedbackModel
      .findOneAndUpdate(
        { _id: fid, helpfulByUserIds: uid },
        { $pull: { helpfulByUserIds: uid }, $inc: { helpfulCount: -1 } },
        { new: true },
      )
      .select(AI_FEEDBACK_READ_PROJECTION)
      .populate('patientId', 'fullName email')
      .lean()
      .exec();

    if (unmarked) {
      if (
        typeof unmarked.helpfulCount === 'number' &&
        unmarked.helpfulCount < 0
      ) {
        await this.aiFeedbackModel
          .updateOne(
            { _id: fid, helpfulCount: { $lt: 0 } },
            { $set: { helpfulCount: 0 } },
          )
          .exec();
        unmarked.helpfulCount = 0;
      }
      return this.serializeFeedback(unmarked, userId);
    }

    const marked = await this.aiFeedbackModel
      .findOneAndUpdate(
        { _id: fid, helpfulByUserIds: { $ne: uid } },
        { $addToSet: { helpfulByUserIds: uid }, $inc: { helpfulCount: 1 } },
        { new: true },
      )
      .select(AI_FEEDBACK_READ_PROJECTION)
      .populate('patientId', 'fullName email')
      .lean()
      .exec();

    if (marked) {
      return this.serializeFeedback(marked, userId);
    }

    const existing = await this.aiFeedbackModel
      .findById(fid)
      .select(AI_FEEDBACK_READ_PROJECTION)
      .populate('patientId', 'fullName email')
      .lean()
      .exec();
    if (!existing) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found`,
      );
    }
    return this.serializeFeedback(existing, userId);
  }

  async verifyFeedback(
    feedbackId: string,
    viewerUserId?: string,
  ): Promise<PublicAiFeedback> {
    const fid = this.toObjectId(feedbackId, 'AI feedback');
    const feedback = await this.aiFeedbackModel
      .findByIdAndUpdate(
        fid,
        {
          $set: { isVerified: true, verifiedAt: new Date() },
        },
        { new: true },
      )
      .select(AI_FEEDBACK_READ_PROJECTION)
      .populate('patientId', 'fullName email')
      .lean()
      .exec();

    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found`,
      );
    }
    return this.serializeFeedback(feedback, viewerUserId);
  }

  async getFeedbackCount(
    conversationId: string,
  ): Promise<{ totalFeedbacks: number }> {
    const totalFeedbacks = await this.aiFeedbackModel.countDocuments({
      aiConversationId: new Types.ObjectId(conversationId),
    });

    return { totalFeedbacks };
  }

  async delete(feedbackId: string, userId: string): Promise<AiFeedback> {
    const feedback = await this.aiFeedbackModel.findOneAndDelete({
      _id: new Types.ObjectId(feedbackId),
      patientId: new Types.ObjectId(userId),
    });

    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found or access denied`,
      );
    }
    return feedback;
  }

  async deleteById(feedbackId: string): Promise<AiFeedback> {
    const feedback = await this.aiFeedbackModel.findByIdAndDelete(
      new Types.ObjectId(feedbackId),
    );

    if (!feedback) {
      throw new NotFoundException(
        `AI Feedback with ID ${feedbackId} not found`,
      );
    }
    return feedback;
  }

  async deleteByConversationId(
    conversationId: string,
  ): Promise<{ deletedCount: number }> {
    const result = await this.aiFeedbackModel.deleteMany({
      aiConversationId: new Types.ObjectId(conversationId),
    });

    return { deletedCount: result.deletedCount };
  }
}
