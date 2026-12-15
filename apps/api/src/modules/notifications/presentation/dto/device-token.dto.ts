import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export enum DevicePlatformDto {
  IOS = 'ios',
  ANDROID = 'android',
  WEB = 'web',
}

export enum DeviceLocaleDto {
  VI = 'vi',
  EN = 'en',
}

export class RegisterDeviceTokenDto {
  @ApiProperty({ minLength: 20, maxLength: 4096, writeOnly: true })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  token!: string;

  @ApiProperty({ enum: DevicePlatformDto })
  @IsEnum(DevicePlatformDto)
  platform!: DevicePlatformDto;

  @ApiPropertyOptional({ enum: DeviceLocaleDto })
  @IsOptional()
  @IsEnum(DeviceLocaleDto)
  locale?: DeviceLocaleDto;
}

export class DeviceResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: DevicePlatformDto }) platform!: DevicePlatformDto;
  @ApiPropertyOptional({ enum: DeviceLocaleDto }) locale?: DeviceLocaleDto;
  @ApiProperty({ format: 'date-time' }) lastSeenAt!: Date;
  @ApiProperty({ description: 'Opaque registration version for conditional deletion' }) version!: string;
}

export class DeviceListPaginationDto {
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() hasNextPage!: boolean;
}

export class DeviceRegistrationResponseDto {
  @ApiProperty() statusCode!: number;
  @ApiProperty() message!: string;
  @ApiProperty({ type: DeviceResponseDto }) data!: DeviceResponseDto;
}

export class DeviceListResponseDto {
  @ApiProperty() statusCode!: number;
  @ApiProperty() message!: string;
  @ApiProperty({ type: [DeviceResponseDto] }) data!: DeviceResponseDto[];
  @ApiProperty({ type: DeviceListPaginationDto }) pagination!: DeviceListPaginationDto;
}
