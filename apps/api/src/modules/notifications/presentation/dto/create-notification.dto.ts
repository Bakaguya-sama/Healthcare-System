import { Transform } from 'class-transformer';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsIn,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PageSortQueryDto } from '../../../../common/pagination';

function parseOptionalBooleanQuery(value: unknown): boolean | undefined {
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return undefined;
}

export class UpdateNotificationDto {
  @ApiProperty({
    description: 'Mark as read',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  read?: boolean;
}

export const NOTIFICATION_SORT_FIELDS = ['createdAt'] as const;
export type NotificationSortField = (typeof NOTIFICATION_SORT_FIELDS)[number];

export class QueryNotificationDto extends PageSortQueryDto {
  @ApiProperty({
    required: false,
    description: 'Opaque cursor for notification history',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
  @ApiProperty({ required: false, enum: ['info', 'success', 'warning', 'critical'] })
  @IsOptional()
  @IsIn(['info', 'success', 'warning', 'critical'])
  severity?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBooleanQuery(value))
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiProperty({
    required: false,
    enum: NOTIFICATION_SORT_FIELDS,
    default: 'createdAt',
  })
  @IsOptional()
  @IsIn(NOTIFICATION_SORT_FIELDS)
  sortBy: NotificationSortField = 'createdAt';
}
