import {
  IsString,
  IsOptional,
  IsDateString,
  IsArray,
  IsNumber,
  IsBoolean,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsCloudinaryUrl } from '../../../../../core/validators/is-cloudinary-url.validator';

class UpdateAddressDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  street?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  ward?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  district?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  country?: string;
}

export class UpdateUserDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiProperty({
    required: false,
    description:
      '🌥️ Cloudinary URL only. Upload via POST /upload/single first, then use returned URL here',
    example: 'https://res.cloudinary.com/healthcare/image/upload/...',
  })
  @IsOptional()
  @IsCloudinaryUrl()
  avatarUrl?: string;

  @ApiProperty({
    required: false,
    description: 'Cloudinary publicId of avatar',
  })
  @IsOptional()
  @IsString()
  avatarPublicId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiProperty({ required: false, type: UpdateAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateAddressDto)
  address?: UpdateAddressDto;

  @ApiProperty({ required: false, description: 'Doctor only: specialty' })
  @IsOptional()
  @IsString()
  specialty?: string;

  @ApiProperty({
    required: false,
    description: 'Doctor only: workplace location',
  })
  @IsOptional()
  @IsString()
  workplace?: string;

  @ApiProperty({
    required: false,
    type: [String],
    description: 'Alias of existingVerificationDocuments for retained files',
  })
  @IsOptional()
  @IsArray()
  @IsCloudinaryUrl({ each: true })
  verificationDocuments?: string[];

  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Previously attached document URLs to retain. Omit to keep all. An empty array clears the old list.',
  })
  @IsArray()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const input = value.trim();
    if (!input || input === '[]') return [];
    return input
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean);
  })
  @IsString({ each: true })
  existingVerificationDocuments?: string[];

  @ApiProperty({
    required: false,
    description: 'Doctor only: years of experience',
    example: 5,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  experienceYears?: number;

  @ApiProperty({
    required: false,
    description: 'Doctor only: average rating (0-5)',
    example: 4.5,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  averageRating?: number;

  @ApiProperty({
    required: false,
    description: 'Doctor only: online status',
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isOnline?: boolean;
}
