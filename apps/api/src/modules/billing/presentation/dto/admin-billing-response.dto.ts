import { AdminRefundDetailDto, RefundSummaryDto } from './payment-refund.dto';
import {
  REFUND_STATUSES,
  type RefundStatus,
} from '../../domain/policies/payment-refund';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsIn, IsMongoId, IsOptional } from 'class-validator';
import { PlanStatus } from '../../domain/entities/plan.entity';
import {
  RECONCILIATION_STATES,
  type ReconciliationState,
} from '../../domain/policies/payment-order';
import { CreatePlanDraftDto } from './plan.dto';
import {
  PatientPaymentOrderListItemDto,
  PatientPaymentOrderPageDto,
  QueryPatientPaymentOrdersDto,
} from './patient-payment-order-read.dto';

export class AdminPlanDto extends OmitType(CreatePlanDraftDto, [] as const) {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: PlanStatus }) status!: PlanStatus;
  @ApiPropertyOptional() effectiveFrom?: Date;
  @ApiPropertyOptional() effectiveUntil?: Date;
}

export class AdminPlanPageDto {
  @ApiProperty({ type: [AdminPlanDto] }) items!: AdminPlanDto[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class QueryAdminPaymentOrdersDto extends QueryPatientPaymentOrdersDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  userId?: string;

  @ApiPropertyOptional({ enum: RECONCILIATION_STATES })
  @IsOptional()
  @IsIn(RECONCILIATION_STATES)
  reconciliationStatus?: ReconciliationState;

  @ApiPropertyOptional({ enum: REFUND_STATUSES })
  @IsOptional()
  @IsIn(REFUND_STATUSES)
  refundStatus?: RefundStatus;
}

export class AdminPaymentCaptureDto {
  @ApiProperty() id!: string;
  @ApiProperty() amount!: number;
  @ApiProperty({ type: String, nullable: true }) providerTransactionNo!:
    | string
    | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  providerPaidAt!: string | null;
}

export class AdminPaymentOrderListItemDto extends PatientPaymentOrderListItemDto {
  @ApiProperty() userId: string;
  @ApiProperty({ enum: RECONCILIATION_STATES })
  reconciliationStatus: ReconciliationState;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  nextPlanStartsAt?: string;

  @ApiPropertyOptional({ type: AdminPaymentCaptureDto })
  latestPayment?: AdminPaymentCaptureDto;
  @ApiPropertyOptional({ type: RefundSummaryDto }) refund?: RefundSummaryDto;
}

export class AdminPaymentOrderPageDto extends PatientPaymentOrderPageDto {
  @ApiProperty({ type: [AdminPaymentOrderListItemDto] })
  declare items: AdminPaymentOrderListItemDto[];
}
class AdminOrderDto extends OmitType(AdminPaymentOrderListItemDto, [
  'latestPayment',
  'refund',
] as const) {
  @ApiPropertyOptional({ type: AdminRefundDetailDto })
  refund?: AdminRefundDetailDto;
}

export class AdminOrderDetailDto {
  @ApiProperty({ type: AdminOrderDto }) order!: AdminOrderDto;
}
