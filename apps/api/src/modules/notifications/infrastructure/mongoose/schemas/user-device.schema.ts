import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type UserDeviceDocument = HydratedDocument<UserDevice>;

@Schema({ timestamps: true, collection: 'userdevices' })
export class UserDevice {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;
  @Prop({ required: true, select: false }) tokenHash!: string;
  @Prop({ required: true, select: false }) tokenCiphertext!: string;
  // Optional for legacy records. Unbound devices cannot receive push.
  @Prop({ type: String, select: false }) sessionFamilyId?: string;
  @Prop({ type: String, required: true, enum: ['ios', 'android', 'web'] })
  platform!: 'ios' | 'android' | 'web';
  @Prop({ type: String, enum: ['vi', 'en'] })
  locale?: 'vi' | 'en';
  @Prop({ type: Date, required: true, default: Date.now }) lastSeenAt!: Date;
}

export const UserDeviceSchema = SchemaFactory.createForClass(UserDevice);
UserDeviceSchema.index(
  { tokenHash: 1 },
  { name: 'user_device_token_hash', unique: true },
);
UserDeviceSchema.index(
  { userId: 1, lastSeenAt: -1, _id: -1 },
  { name: 'user_device_owner_seen' },
);
