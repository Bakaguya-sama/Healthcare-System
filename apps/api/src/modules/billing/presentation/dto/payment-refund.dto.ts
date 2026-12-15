import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import {
  REFUND_STATUSES,
  type RefundStatus,
} from '../../domain/policies/payment-refund';

export class RefundReasonDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 500)
  reason!: string;
}

export class RefundSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: REFUND_STATUSES }) status!: RefundStatus;
  @ApiProperty() amount!: number;
  @ApiProperty({ enum: ['VND'] }) currency!: 'VND';
  @ApiProperty({ type: String, enum: ['mock'], nullable: true }) provider!:
    | 'mock'
    | null;
  @ApiProperty() requestedAt!: string;
  @ApiPropertyOptional() completedAt?: string;
  @ApiPropertyOptional() failureReason?: string;
  @ApiPropertyOptional() rejectionReason?: string;
}

class RefundOriginalPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty() amount!: number;
  @ApiProperty({ type: String, nullable: true }) providerTransactionNo!:
    | string
    | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  providerPaidAt!: string | null;
}

export class AdminRefundDetailDto extends RefundSummaryDto {
  @ApiPropertyOptional() reason?: string;
  @ApiPropertyOptional() attempt?: number;
  @ApiPropertyOptional() decidedAt?: string;
  @ApiPropertyOptional() policyVersion?: string;
  @ApiProperty() paymentTransactionId!: string;
  @ApiPropertyOptional({ type: RefundOriginalPaymentDto })
  originalPayment?: RefundOriginalPaymentDto;
  @ApiPropertyOptional({ enum: ['held', 'refunded'] }) grantState?:
    | 'held'
    | 'refunded';
  @ApiProperty({ type: [String] }) reviewReasons!: string[];
  @ApiProperty({ enum: ['approve', 'reject'], isArray: true })
  allowedActions!: string[];
}
