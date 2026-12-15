import { RefundSummaryDto } from './payment-refund.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsISO8601, Matches } from 'class-validator';
import { PageSortQueryDto } from '../../../../common/pagination';
import { PaymentOrderStatus } from '../../domain/entities/payment.entity';

export class QueryPatientPaymentOrdersDto extends PageSortQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  orderCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  to?: string;

  @ApiPropertyOptional({ enum: PaymentOrderStatus })
  @IsOptional()
  @IsEnum(PaymentOrderStatus)
  status?: PaymentOrderStatus;

  @ApiPropertyOptional({ enum: ['createdAt'], default: 'createdAt' })
  @IsOptional()
  @IsIn(['createdAt'])
  sortBy = 'createdAt' as const;
}

export class PatientPaymentOrderPlanDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() version: number;
}

export class PatientPaymentOrderListItemDto {
  @ApiProperty() id: string;
  @ApiProperty() orderCode: string;
  @ApiProperty({ enum: PaymentOrderStatus }) status: PaymentOrderStatus;
  @ApiProperty() amount: number;
  @ApiProperty({ example: 'VND' }) currency: string;
  @ApiProperty({ type: PatientPaymentOrderPlanDto })
  plan: PatientPaymentOrderPlanDto;
  @ApiProperty() expiresAt: string;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
  @ApiPropertyOptional() paidAt?: string;
  @ApiPropertyOptional() cancelledAt?: string;
}

/**
 * BILL-05 intentionally uses the same bounded, immutable snapshot projection
 * as history.  The detail route is not an escape hatch to PaymentTransaction,
 * VNPAY/IPN, reconciliation, audit, or idempotency data.
 */
export class PatientPaymentOrderDetailDto extends PatientPaymentOrderListItemDto {
  @ApiPropertyOptional({ type: RefundSummaryDto }) refund?: RefundSummaryDto;
  @ApiPropertyOptional({ enum: ['request_refund'], isArray: true })
  allowedActions?: string[];
}

export class PatientPaymentOrderPageDto {
  @ApiProperty({ type: [PatientPaymentOrderListItemDto] })
  items: PatientPaymentOrderListItemDto[];
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}

export class CreatePaymentOrderResponseDto {
  @ApiProperty({ type: PatientPaymentOrderDetailDto })
  order: PatientPaymentOrderDetailDto;

  @ApiProperty({ type: String, nullable: true })
  paymentUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  paymentQrDataUrl: string | null;
}
