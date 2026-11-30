import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export class InviteCallDto {
  @ApiProperty({ enum: ['audio', 'video'] })
  @IsIn(['audio', 'video'])
  mode!: 'audio' | 'video';
}

export class CallActionDto {
  @ApiProperty({ enum: ['accept', 'reject', 'cancel', 'end'] })
  @IsIn(['accept', 'reject', 'cancel', 'end'])
  action!: 'accept' | 'reject' | 'cancel' | 'end';
}

export class CallInvitationDto {
  @ApiProperty() id!: string;
  @ApiProperty() consultationId!: string;
  @ApiProperty() callerId!: string;
  @ApiProperty() calleeId!: string;
  @ApiProperty({ enum: ['audio', 'video'] }) mode!: string;
  @ApiProperty({
    enum: ['ringing', 'accepted', 'rejected', 'cancelled', 'expired', 'ended'],
  })
  status!: string;
  @ApiProperty() version!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() updatedAt!: Date;
  @ApiPropertyOptional() callerName?: string;
  @ApiPropertyOptional({ enum: ['patient', 'doctor'] }) callerRole?: string;
}
