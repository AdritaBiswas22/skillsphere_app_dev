import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MultiLineOrNull,
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
} from '../../../common/dto/text-transforms.js';
import { ParticipantDto } from '../../sessions/dto/booking-common.dto.js';

/** `POST /sessions/:id/review`. The reviewed student is the other participant. */
export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({
    maxLength: 1000,
    nullable: true,
    type: String,
    example: 'Explained everything patiently.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'comment contains invalid characters',
  })
  comment?: string | null;
}

/** `GET /profiles/:userId/reviews`. */
export class ReviewListQueryDto {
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

// ─────────────────────────────── Responses ───────────────────────────────

/** Public: no session details. */
export class ReviewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ nullable: true, type: String }) comment!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({
    type: ParticipantDto,
    nullable: true,
    description: 'Who wrote it. Null if that profile is not public.',
  })
  reviewer!: ParticipantDto | null;
}

export class ReviewPageDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    example: 4.7,
    description:
      'Average of all reviews, with one decimal. Null without reviews.',
  })
  averageRating!: number | null;
  @ApiProperty({ type: [ReviewDto], description: 'Newest first.' })
  items!: ReviewDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ description: 'Number of reviews.' }) total!: number;
  @ApiProperty() totalPages!: number;
}
