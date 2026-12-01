import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
  MultiLineOrNull,
} from '../../../common/dto/text-transforms.js';
import { LearningSessionStatus } from '../../../generated/prisma/client.js';
import {
  BookingSkillDto,
  ParticipantDto,
  SessionTimeDto,
} from './booking-common.dto.js';

export const SESSION_VIEWS = [
  'upcoming',
  'completed',
  'cancelled',
  'all',
] as const;
export type SessionView = (typeof SESSION_VIEWS)[number];

export class SessionListQueryDto {
  @ApiPropertyOptional({
    enum: SESSION_VIEWS,
    default: 'upcoming',
    description:
      'upcoming = SCHEDULED (soonest first, including ended sessions still waiting to be marked completed); completed / cancelled = history (newest first).',
  })
  @IsOptional()
  @IsIn(SESSION_VIEWS, {
    message: 'view must be upcoming, completed, cancelled or all',
  })
  view: SessionView = 'upcoming';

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

/** `PATCH /sessions/:id/reschedule`: propose a new time. */
export class RescheduleProposalDto extends SessionTimeDto {}

/** `PATCH /sessions/:id/cancel`. */
export class CancelSessionDto {
  @ApiPropertyOptional({
    maxLength: 300,
    nullable: true,
    example: 'I have an exam that day, sorry!',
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

// ─────────────────────────────── Responses ───────────────────────────────

export class RescheduleProposalViewDto {
  @ApiProperty({ format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty() durationMinutes!: number;
  @ApiProperty() timezone!: string;
  @ApiProperty({ format: 'uuid' }) proposedBy!: string;
  @ApiProperty({
    description: 'True if you proposed it (the other person must confirm).',
  })
  proposedByMe!: boolean;
  @ApiProperty({ format: 'date-time' }) proposedAt!: Date;
}

export class SessionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) requestId!: string;
  @ApiProperty({ enum: LearningSessionStatus }) status!: LearningSessionStatus;
  @ApiProperty({ type: BookingSkillDto }) skill!: BookingSkillDto;
  @ApiProperty({ type: ParticipantDto }) teacher!: ParticipantDto;
  @ApiProperty({ type: ParticipantDto }) learner!: ParticipantDto;
  @ApiProperty({
    enum: ['TEACHER', 'LEARNER'],
    description: 'Your role in this session.',
  })
  myRole!: 'TEACHER' | 'LEARNER';
  @ApiProperty({ format: 'date-time', description: 'UTC' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time', description: 'UTC' }) endsAt!: Date;
  @ApiProperty() durationMinutes!: number;
  @ApiProperty({
    example: 'Europe/London',
    description: 'Zone the time was agreed in.',
  })
  timezone!: string;
  @ApiProperty({ nullable: true, type: String }) location!: string | null;
  @ApiProperty({ type: RescheduleProposalViewDto, nullable: true })
  proposal!: RescheduleProposalViewDto | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) cancelledBy!:
    string | null;
  @ApiProperty({ nullable: true, type: Date }) cancelledAt!: Date | null;
  @ApiProperty({ nullable: true, type: String }) cancellationReason!:
    string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) completedBy!:
    string | null;
  @ApiProperty({ nullable: true, type: Date }) completedAt!: Date | null;
  @ApiProperty() hasStarted!: boolean;
  @ApiProperty() hasEnded!: boolean;
  @ApiProperty({
    description: 'Actions you may take now (the server enforces them too).',
  })
  canCancel!: boolean;
  @ApiProperty() canComplete!: boolean;
  @ApiProperty() canProposeReschedule!: boolean;
  @ApiProperty() canRespondToProposal!: boolean;
  @ApiProperty() canWithdrawProposal!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
}

export class SessionPageDto {
  @ApiProperty({ type: [SessionDto] }) items!: SessionDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}
