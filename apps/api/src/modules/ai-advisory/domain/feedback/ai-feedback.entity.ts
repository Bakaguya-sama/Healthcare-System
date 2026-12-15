import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiFeedbackDocument = AiFeedback & Document;

@Schema({ timestamps: true })
export class AiFeedback extends Document {
  @Prop({ required: true, type: Types.ObjectId, ref: 'User' })
  patientId: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId })
  aiConversationId: Types.ObjectId;

  @Prop({ required: true })
  content: string;

  @Prop({ type: Number, default: 0, min: 0 })
  helpfulCount: number;

  @Prop({ type: [Types.ObjectId], default: [] })
  helpfulByUserIds: Types.ObjectId[];

  @Prop({ type: Boolean, default: false })
  isVerified: boolean;

  @Prop({ type: Date, default: null })
  verifiedAt?: Date | null;
}

export const AiFeedbackSchema = SchemaFactory.createForClass(AiFeedback);

// Create indexes
AiFeedbackSchema.index({ patientId: 1, createdAt: -1 });
AiFeedbackSchema.index({ aiConversationId: 1, createdAt: -1 });
