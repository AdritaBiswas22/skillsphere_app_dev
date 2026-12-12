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
  DISPUTE_OUTCOMES,
  type DisputeOutcome,
} from '../../admin/disputes/dto/disputes.dto.js';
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

/** `PATCH /sessions/:id/dispute`. */
export class ReportProblemDto {
  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    example: 'Nobody came to the call.',
    description: 'Only you and the administrators can read it.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(500)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'reason contains invalid characters',
  })
  reason?: string | null;
}

// ─────────────────────────────── Responses ───────────────────────────────

/** Where the credits of a session go. */
export class CreditSplitDto {
  @ApiProperty({ example: 0.5 }) toLearner!: number;
  @ApiProperty({ example: 0.5 }) toTeacher!: number;
}

/** The SkillSphere team's decision, as both participants see it. */
export class SessionDisputeDecisionDto {
  @ApiProperty({ enum: DISPUTE_OUTCOMES }) outcome!: DisputeOutcome;
  @ApiProperty({ format: 'date-time' }) decidedAt!: Date;
  @ApiProperty({ description: 'The explanation for both participants.' })
  note!: string;
}

export class DisputeDto {
  @ApiProperty() reportedByMe!: boolean;
  @ApiProperty({ format: 'date-time' }) reportedAt!: Date;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Only for the participant who wrote it.',
  })
  reason!: string | null;
  @ApiProperty({
    type: SessionDisputeDecisionDto,
    nullable: true,
    description:
      'Null until the SkillSphere team decides. Never says which administrator decided.',
  })
  decision!: SessionDisputeDecisionDto | null;
}

export class RescheduleProposalViewDto {
  @ApiProperty({ format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty() durationMinutes!: number;
  @ApiProperty({ description: 'Price at this time. 0 = free.' })
  creditCost!: number;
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
  @ApiProperty({ description: 'Price in learning credits. 0 = free.' })
  creditCost!: number;
  @ApiProperty({
    type: CreditSplitDto,
    nullable: true,
    description:
      'Who got the credits. Only for completed and cancelled sessions that were not free.',
  })
  settlement!: CreditSplitDto | null;
  @ApiProperty({
    type: CreditSplitDto,
    nullable: true,
    description:
      'Who would get the credits if you cancelled now. Empty if you cannot, or if the session is free.',
  })
  ifCancelledNow!: CreditSplitDto | null;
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
  @ApiProperty({
    description:
      'You confirmed that the session took place. It is completed when both did, or 24 hours after its end.',
  })
  confirmedByMe!: boolean;
  @ApiProperty() confirmedByOther!: boolean;
  @ApiProperty({
    type: DisputeDto,
    nullable: true,
    description:
      'A reported problem: the session is not completed and its credits stay held until an administrator decides.',
  })
  dispute!: DisputeDto | null;
  @ApiProperty() hasStarted!: boolean;
  @ApiProperty() hasEnded!: boolean;
  @ApiProperty({
    description: 'Actions you may take now (the server enforces them too).',
  })
  canCancel!: boolean;
  @ApiProperty() canComplete!: boolean;
  @ApiProperty() canReportProblem!: boolean;
  @ApiProperty() canReview!: boolean;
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
