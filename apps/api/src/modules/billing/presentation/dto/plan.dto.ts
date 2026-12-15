import {
  PartialType,
  OmitType,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import { IsEnum, Matches } from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { PlanStatus } from '../../domain/entities/plan.entity';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
export class CreatePlanDraftDto {
  @IsString() @IsNotEmpty() @MaxLength(32) code!: string;
  @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsInt() @Min(0) price!: number;
  @ApiPropertyOptional({ enum: ['VND'] })
  @IsIn(['VND'])
  @IsOptional()
  currency?: string;
  @IsInt() @Min(1) @Max(366) durationDays!: number;
  @IsInt() @Min(0) aiRequestLimit!: number;
  @ApiProperty() @IsInt() @Min(0) aiTokenLimit!: number;
  @IsIn(['day', 'subscription_cycle']) aiQuotaPeriod!:
    | 'day'
    | 'subscription_cycle';
  @IsInt() @Min(0) consultationLimitPerCycle!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(100) activeCareProgramLimit!: number;
  @IsInt() @Min(0) @Max(10) familyLinkLimit!: number;
  @IsObject() benefits!: Record<string, unknown>;
}

export class UpdatePlanDraftDto extends PartialType(
  OmitType(CreatePlanDraftDto, ['code'] as const),
  { skipNullProperties: false },
) {}

export class QueryAdminPlansDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{1,31}$/)
  code?: string;
  @ApiPropertyOptional({ enum: PlanStatus })
  @IsOptional()
  @IsEnum(PlanStatus)
  status?: PlanStatus;
}
