import { PageQueryDto } from '../../../../common/pagination/pagination.dto';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsMongoId,
  IsOptional,
  IsString,
  IsInt,
  Min,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum CampaignAudienceTypeDto {
  INDIVIDUAL = 'individual',
  SEGMENT = 'segment',
  ALL = 'all',
}

export enum CampaignRecipientRoleDto {
  PATIENT = 'patient',
  DOCTOR = 'doctor',
}

export enum CampaignSeverityDto {
  INFO = 'info',
  SUCCESS = 'success',
  WARNING = 'warning',
  CRITICAL = 'critical',
}

export class CampaignTargetFilterDto {
  @ApiPropertyOptional({ type: [String], maxItems: 500 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsMongoId({ each: true })
  userIds?: string[];

  @ApiPropertyOptional({ enum: CampaignRecipientRoleDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsEnum(CampaignRecipientRoleDto, { each: true })
  roles?: CampaignRecipientRoleDto[];
}

export class CreateNotificationCampaignDto {
  @ApiProperty({ maxLength: 160 })
  @IsString()
  @MaxLength(160)
  title!: string;

  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @MaxLength(1000)
  message!: string;

  @ApiProperty({ enum: CampaignSeverityDto })
  @IsEnum(CampaignSeverityDto)
  severity!: CampaignSeverityDto;

  @ApiProperty({ enum: CampaignAudienceTypeDto })
  @IsEnum(CampaignAudienceTypeDto)
  targetType!: CampaignAudienceTypeDto;

  @ApiProperty({ type: CampaignTargetFilterDto })
  @ValidateNested()
  @Type(() => CampaignTargetFilterDto)
  targetFilter!: CampaignTargetFilterDto;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  pushEnabled = false;
}

export class UpdateNotificationCampaignDto extends CreateNotificationCampaignDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;
}

export class ScheduleNotificationCampaignDto {
  @ApiProperty({ format: 'date-time' })
  @IsDateString()
  scheduledAt!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;
}

export class CancelNotificationCampaignDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;
}

export class QueryNotificationCampaignDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: [
      'draft',
      'scheduled',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ],
  })
  @IsOptional()
  @IsString()
  status?: string;
}

export class NotificationCampaignStatsResponseDto {
  @ApiProperty() processed!: number;
  @ApiProperty() failed!: number;
}

export class NotificationCampaignResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() message!: string;
  @ApiProperty({ enum: CampaignSeverityDto }) severity!: CampaignSeverityDto;
  @ApiProperty({ enum: CampaignAudienceTypeDto })
  targetType!: CampaignAudienceTypeDto;
  @ApiProperty({ type: CampaignTargetFilterDto })
  targetFilter!: CampaignTargetFilterDto;
  @ApiProperty() pushEnabled!: boolean;
  @ApiProperty({
    enum: [
      'draft',
      'scheduled',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ],
  })
  status!: string;
  @ApiPropertyOptional({ nullable: true, format: 'date-time' }) scheduledAt?:
    | string
    | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time' }) startedAt?:
    | string
    | null;
  @ApiPropertyOptional({ nullable: true, format: 'date-time' }) completedAt?:
    | string
    | null;
  @ApiProperty() totalRecipients!: number;
  @ApiPropertyOptional({ nullable: true }) estimatedRecipients?: number | null;
  @ApiProperty({ type: NotificationCampaignStatsResponseDto })
  stats!: NotificationCampaignStatsResponseDto;
  @ApiPropertyOptional({ nullable: true }) failureReasonCode?: string | null;
  @ApiProperty() revision!: number;
  @ApiProperty() createdBy!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class NotificationCampaignResponseEnvelopeDto {
  @ApiProperty() statusCode!: number;
  @ApiProperty() message!: string;
  @ApiProperty({ type: NotificationCampaignResponseDto })
  data!: NotificationCampaignResponseDto;
}

export class ListPageDto {
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() hasNextPage!: boolean;
}

export class NotificationCampaignListResponseEnvelopeDto {
  @ApiProperty() statusCode!: number;
  @ApiProperty() message!: string;
  @ApiProperty({ type: [NotificationCampaignResponseDto] })
  data!: NotificationCampaignResponseDto[];
  @ApiProperty({ type: ListPageDto }) pagination!: ListPageDto;
}
