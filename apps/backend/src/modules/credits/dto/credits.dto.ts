import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const CREDIT_TRANSACTION_TYPES = [
  'INITIAL_GRANT',
  'RESERVATION',
  'RELEASE',
  'REFUND',
  'SETTLEMENT',
  'TRANSFER',
] as const;
export type CreditTransactionType = (typeof CREDIT_TRANSACTION_TYPES)[number];

/** `GET /credits`. */
export class CreditSummaryDto {
  @ApiProperty({ example: 9, description: 'Credits you can spend.' })
  available!: number;
  @ApiProperty({ example: 1, description: 'Reserved for booked sessions.' })
  held!: number;
  @ApiProperty({ example: 1, description: 'Price of one hour.' })
  pricePerHour!: number;
}

/** `GET /credits/transactions`. */
export class CreditTransactionQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}

export class CreditTransactionSessionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Python' }) skillName!: string;
}

export class CreditTransactionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: CREDIT_TRANSACTION_TYPES }) type!: CreditTransactionType;
  @ApiProperty({ example: -1, description: 'Change of your available credits' })
  availableChange!: number;
  @ApiProperty({ example: 1, description: 'Change of your held credits' })
  heldChange!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({
    type: CreditTransactionSessionDto,
    nullable: true,
    description: 'Empty for the starting credits.',
  })
  session!: CreditTransactionSessionDto | null;
}

export class CreditTransactionPageDto {
  @ApiProperty({ type: [CreditTransactionDto] }) items!: CreditTransactionDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}
