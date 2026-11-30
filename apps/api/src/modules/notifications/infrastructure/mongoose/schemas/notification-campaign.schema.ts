import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import type {
  CampaignAudienceUpperBound,
  CampaignCursor,
  CampaignTargetFilter,
  NotificationCampaignStatus,
  NotificationCampaignTargetType,
} from '../../../domain/campaign/notification-campaign';

export type NotificationCampaignDocument =
  HydratedDocument<NotificationCampaign>;

@Schema({ _id: false })
class CampaignStats {
  @Prop({ type: Number, default: 0, min: 0 }) processed!: number;
  @Prop({ type: Number, default: 0, min: 0 }) failed!: number;
}

@Schema({ timestamps: true, collection: 'notificationcampaigns' })
export class NotificationCampaign {
  @Prop({ required: true, trim: true, maxlength: 160 }) title!: string;
  @Prop({ required: true, trim: true, maxlength: 1000 }) message!: string;
  @Prop({ required: true, enum: ['info', 'success', 'warning', 'critical'] })
  severity!: string;
  @Prop({
    type: String,
    required: true,
    enum: ['individual', 'segment', 'all'],
  })
  targetType!: NotificationCampaignTargetType;
  @Prop({ type: Object, required: true }) targetFilter!: CampaignTargetFilter;
  @Prop({
    type: String,
    required: true,
    enum: [
      'draft',
      'scheduled',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ],
    default: 'draft',
  })
  status!: NotificationCampaignStatus;
  @Prop({ type: Date }) scheduledAt?: Date;
  @Prop({ type: Date }) startedAt?: Date;
  @Prop({ type: Date }) completedAt?: Date;
  @Prop({ type: Number, default: 0, min: 0 }) totalRecipients!: number;
  @Prop({ type: CampaignStats, default: () => ({ processed: 0, failed: 0 }) })
  stats!: CampaignStats;
  @Prop({ type: Object }) batchCursor?: CampaignCursor;
  @Prop({ type: Object }) audienceUpperBound?: CampaignAudienceUpperBound;
  @Prop({ type: Boolean, default: false }) pushEnabled!: boolean;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;
  @Prop({ type: Number, default: 1, min: 1 }) revision!: number;
  @Prop({ type: Number, default: 0, min: 0 }) batchAttemptCount!: number;
  @Prop({ type: String, maxlength: 64 }) batchAttemptCursor?: string;
  @Prop({ type: Date }) batchRetryAt?: Date;
  @Prop({ type: String, maxlength: 64 }) failureReasonCode?: string;
}

export const NotificationCampaignSchema =
  SchemaFactory.createForClass(NotificationCampaign);
NotificationCampaignSchema.index(
  { status: 1, scheduledAt: 1, _id: 1 },
  { name: 'campaign_status_schedule' },
);
NotificationCampaignSchema.index(
  { status: 1, startedAt: 1, _id: 1 },
  { name: 'campaign_status_started' },
);
NotificationCampaignSchema.index(
  { createdBy: 1, createdAt: -1, _id: -1 },
  { name: 'campaign_creator_created' },
);
