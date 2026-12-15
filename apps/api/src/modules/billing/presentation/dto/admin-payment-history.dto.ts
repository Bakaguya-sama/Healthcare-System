import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { AdminPaymentCaptureDto } from './admin-billing-response.dto';
import { PatientPaymentOrderPlanDto } from './patient-payment-order-read.dto';

export class QueryPaymentHistoryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['payment', 'refund'] })
  @IsOptional()
  @IsIn(['payment', 'refund'])
  type?: 'payment' | 'refund';

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  transactionFrom?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  transactionTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  orderCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{1,15}$/)
  providerTransactionNo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{1,20}$/)
  bankCode?: string;
}

class PaymentHistoryItemDto extends AdminPaymentCaptureDto {
  @ApiProperty() orderId!: string;
  @ApiProperty({ type: String, nullable: true }) orderCode!: string | null;
  @ApiProperty({ type: PatientPaymentOrderPlanDto, nullable: true })
  plan!: PatientPaymentOrderPlanDto | null;
  @ApiProperty({ type: String, nullable: true }) bankCode!: string | null;
  @ApiProperty({ enum: ['VND'] }) currency!: 'VND';
  @ApiProperty({ enum: ['payment', 'refund'] }) type!: 'payment' | 'refund';
  @ApiProperty() provider!: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  transactionAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) parentTransactionId!:
    | string
    | null;
}

export class PaymentHistoryPageDto {
  @ApiProperty({ type: [PaymentHistoryItemDto] })
  items!: PaymentHistoryItemDto[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty() totalAmount!: number;
  @ApiProperty() incomingAmount!: number;
  @ApiProperty() outgoingAmount!: number;
  @ApiProperty() netAmount!: number;
  @ApiProperty({ enum: ['VND'] }) currency!: 'VND';
}
