import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NotificationDocument = HydratedDocument<Notification> & {
  createdAt: Date;
  updatedAt: Date;
};

export enum NotificationSeverity {
  INFO = 'info',
  SUCCESS = 'success',
  WARNING = 'warning',
  CRITICAL = 'critical',
}

export enum NotificationCategory {
  APPOINTMENT = 'appointment',
  CONSULTATION_UPDATE = 'consultation_update',
  PATIENT_TASK_REMINDER = 'patient_task_reminder',
  CAMPAIGN = 'campaign',
  FAMILY_COMPANION = 'family_companion',
  CARE_ALERT = 'care_alert',
  HEALTH_METRIC = 'health_metric',
  SYSTEM = 'system',
}

export enum PushDeliveryStatus {
  NOT_REQUESTED = 'not_requested',
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  PARTIAL = 'partial',
  FAILED = 'failed',
  SKIPPED = 'skipped',
}

@Schema({ timestamps: true, collection: 'notifications' })
export class Notification {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'NotificationCampaign', default: null })
  campaignId?: Types.ObjectId | null;

  @Prop({ type: String, enum: NotificationSeverity, required: true })
  severity!: NotificationSeverity;

  @Prop({
    type: String,
    enum: NotificationCategory,
    required: true,
    default: NotificationCategory.SYSTEM,
  })
  category!: NotificationCategory;

  @Prop({ required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 1000 })
  message!: string;

  @Prop({ type: String, maxlength: 80 })
  resourceType?: string;

  @Prop({ type: String, maxlength: 120 })
  resourceId?: string;

  @Prop({ type: Object })
  data?: Record<string, unknown>;

  @Prop({
    type: Object,
    default: () => ({ push: { status: PushDeliveryStatus.NOT_REQUESTED } }),
  })
  delivery!: {
    push?: {
      status: PushDeliveryStatus;
      attemptedAt?: Date;
      acceptedAt?: Date;
      errorCode?: string;
      acceptedDeviceIds?: string[];
      invalidDeviceIds?: string[];
    };
    email?: {
      status: string;
      attemptedAt?: Date;
      acceptedAt?: Date;
      errorCode?: string;
    };
  };

  @Prop({ default: false })
  isRead!: boolean;

  @Prop({ type: Date })
  readAt?: Date;

  @Prop({ type: String, required: true, maxlength: 180 })
  uniqueKey!: string;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index(
  { userId: 1, createdAt: -1, _id: -1 },
  { name: 'userId_1_createdAt_-1__id_-1' },
);
NotificationSchema.index(
  { userId: 1, isRead: 1, createdAt: -1, _id: -1 },
  { name: 'userId_1_isRead_1_createdAt_-1__id_-1' },
);
NotificationSchema.index(
  { uniqueKey: 1 },
  { name: 'uniqueKey_unique', unique: true },
);
NotificationSchema.index(
  { category: 1, createdAt: -1 },
  { name: 'category_1_createdAt_-1' },
);
