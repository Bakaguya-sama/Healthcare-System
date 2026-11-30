import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { CallInvitationStatus } from '../../../domain/policies/call-invitation.policy';

@Schema({
  collection: 'consultationcallinvitations',
  id: false,
  versionKey: false,
})
export class CallInvitationRecord {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) consultationId!: string;
  @Prop({ required: true }) callerId!: string;
  @Prop({ required: true }) calleeId!: string;
  @Prop({ required: true }) callerFamily!: string;
  @Prop() calleeFamily?: string;
  @Prop({ required: true, enum: ['audio', 'video'] }) mode!: 'audio' | 'video';
  @Prop({ type: String, required: true }) status!: CallInvitationStatus;
  @Prop({ required: true }) version!: number;
  @Prop({ required: true }) createdAt!: Date;
  @Prop({ required: true }) updatedAt!: Date;
  @Prop({ required: true }) expiresAt!: Date;
  @Prop({ required: true }) requestKey!: string;
  @Prop({ required: true }) active!: boolean;
}

export type CallInvitationDocument = HydratedDocument<CallInvitationRecord>;
export const CallInvitationSchema =
  SchemaFactory.createForClass(CallInvitationRecord);
