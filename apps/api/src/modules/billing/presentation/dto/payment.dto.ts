import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';
export class CreatePaymentOrderDto {
  @ApiProperty()
  @IsMongoId()
  planId!: string;
}
