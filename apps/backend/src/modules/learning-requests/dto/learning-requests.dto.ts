import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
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
  NO_CONTROL_CHARS,
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
  SingleLineOrNull,
} from '../../../common/dto/text-transforms.js';
import { UUID_PATTERN } from '../../../common/pipes/uuid-param.pipe.js';
import { LearningRequestStatus } from '../../../generated/prisma/client.js';
import {
  BookingSkillDto,
  ParticipantDto,
  SessionTimeDto,
} from '../../sessions/dto/booking-common.dto.js';
import { SessionDto } from '../../sessions/dto/sessions.dto.js';

/** `POST /learning-requests`: ask a student to teach you a skill at a proposed time. */
export class CreateLearningRequestDto extends SessionTimeDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The student who teaches the skill.',
  })
  @Matches(UUID_PATTERN, { message: 'recipientId must be a valid UUID' })
  recipientId!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'A skill the recipient teaches.',
  })
  @Matches(UUID_PATTERN, { message: 'skillId must be a valid UUID' })
  skillId!: string;

  @ApiPropertyOptional({
    maxLength: 200,
    nullable: true,
    example: 'Online (Zoom)',
  })
  @IsOptional()
  @SingleLineOrNull()
  @IsString()
  @MaxLength(200)
  @Matches(NO_CONTROL_CHARS, {
    message: 'location contains invalid characters',
  })
  location?: string | null;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    example: "Hi! I'm a beginner and would love help with pandas.",
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(500)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'message contains invalid characters',
  })
  message?: string | null;
}

/** `PATCH /learning-requests/:id/reject`. */
export class RejectLearningRequestDto {
  @ApiPropertyOptional({
    maxLength: 300,
    nullable: true,
    example: "Sorry, I'm busy that week.",
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(300)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'reason contains invalid characters',
  })
  reason?: string | null;
}

export class LearningRequestListQueryDto {
  @ApiPropertyOptional({
    enum: LearningRequestStatus,
    description: 'Only this status.',
  })
  @IsOptional()
  @IsEnum(LearningRequestStatus, {
    message: 'status must be PENDING, ACCEPTED, REJECTED or CANCELLED',
  })
  status?: LearningRequestStatus;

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

export class LearningRequestDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: LearningRequestStatus }) status!: LearningRequestStatus;
  @ApiProperty({
    enum: ['REQUESTER', 'RECIPIENT'],
    description: 'Your side of the request.',
  })
  myRole!: 'REQUESTER' | 'RECIPIENT';
  @ApiProperty({ type: BookingSkillDto }) skill!: BookingSkillDto;
  @ApiProperty({ type: ParticipantDto, description: 'The learner who asked.' })
  requester!: ParticipantDto;
  @ApiProperty({
    type: ParticipantDto,
    description: 'The student asked to teach.',
  })
  recipient!: ParticipantDto;
  @ApiProperty({ nullable: true, type: String }) message!: string | null;
  @ApiProperty({ format: 'date-time', description: 'UTC' })
  proposedStartsAt!: Date;
  @ApiProperty({ format: 'date-time', description: 'UTC' })
  proposedEndsAt!: Date;
  @ApiProperty() durationMinutes!: number;
  @ApiProperty({
    description:
      'Price in learning credits, reserved when the request is accepted. 0 = free.',
  })
  creditCost!: number;
  @ApiProperty({ example: 'Europe/London' }) timezone!: string;
  @ApiProperty({ nullable: true, type: String }) location!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Note sent with a rejection.',
  })
  responseMessage!: string | null;
  @ApiProperty({ nullable: true, type: Date }) respondedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) cancelledAt!: Date | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Set once accepted.',
  })
  sessionId!: string | null;
  @ApiProperty({ description: 'PENDING but the proposed start has passed.' })
  isExpired!: boolean;
  @ApiProperty() canAccept!: boolean;
  @ApiProperty() canReject!: boolean;
  @ApiProperty() canCancel!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
}

export class LearningRequestPageDto {
  @ApiProperty({ type: [LearningRequestDto] }) items!: LearningRequestDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class AcceptLearningRequestResultDto {
  @ApiProperty({ type: LearningRequestDto }) request!: LearningRequestDto;
  @ApiProperty({
    type: SessionDto,
    description: 'The session booked by accepting.',
  })
  session!: SessionDto;
}
