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
  MultiLineOrNull,
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
} from '../../../../common/dto/text-transforms.js';
import {
  CREDIT_TRANSACTION_TYPES,
  type CreditTransactionType,
} from '../../../credits/dto/credits.dto.js';

export const DISPUTE_STATES = ['open', 'resolved'] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];

/** Decision A (approved 2026-12-11). */
export const DISPUTE_OUTCOMES = [
  'LEARNER_REFUNDED',
  'SPLIT',
  'TEACHER_PAID',
] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export const PARTICIPANT_ROLES = ['TEACHER', 'LEARNER'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

/** `GET /admin/disputes`. */
export class DisputeListQueryDto {
  @ApiPropertyOptional({
    enum: DISPUTE_STATES,
    default: 'open',
    description: 'open: oldest report first. resolved: newest decision first.',
  })
  @IsOptional()
  @IsIn(DISPUTE_STATES)
  state: DisputeState = 'open';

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

/**
 * At most `max` characters as PostgreSQL counts them (code points). MaxLength
 * alone doesn't count some characters, such as emoji variation selectors.
 */
const atMost = (max: number) => new RegExp(`^[\\s\\S]{0,${max}}$`, 'u');

/** `POST /admin/disputes/:sessionId/resolve` (decisions A and E). */
export class ResolveDisputeDto {
  @ApiProperty({ enum: DISPUTE_OUTCOMES })
  @IsIn(DISPUTE_OUTCOMES)
  outcome!: DisputeOutcome;

  @ApiProperty({
    minLength: 1,
    maxLength: 1000,
    example: 'The teacher was there; the learner did not join.',
    description: 'Required. Shown to both students.',
  })
  @MultiLineOrNull()
  @IsString({ message: 'note must not be empty' })
  @MaxLength(1000)
  @Matches(atMost(1000), { message: 'note must be at most 1000 characters' })
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'note contains invalid characters',
  })
  note!: string;

  @ApiPropertyOptional({
    maxLength: 2000,
    nullable: true,
    description:
      'Optional. Only for administrators: stored in the audit entry, never shown to students.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(2000)
  @Matches(atMost(2000), {
    message: 'privateNote must be at most 2000 characters',
  })
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'privateNote contains invalid characters',
  })
  privateNote?: string | null;
}

export class DisputeSkillDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Python' }) name!: string;
}

export class DisputeUniversityDto {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) shortName!: string | null;
}

/** A participant as shown in the list: no email address (decision J). */
export class DisputeParticipantDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Maya F.' }) displayName!: string;
  @ApiProperty({ type: DisputeUniversityDto, nullable: true })
  university!: DisputeUniversityDto | null;
}

/** The administrator who decided. Only administrators see this (decision L). */
export class DisputeDeciderDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Empty if the administrator has no profile.',
  })
  displayName!: string | null;
}

/** One row of the work list. Never the reason, emails or notes. */
export class DisputeListItemDto {
  @ApiProperty({ format: 'uuid' }) sessionId!: string;
  @ApiProperty({ type: DisputeSkillDto }) skill!: DisputeSkillDto;
  @ApiProperty({ format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty({
    example: 1,
    description: '0 for a free session (booked before the launch).',
  })
  creditCost!: number;
  @ApiProperty({
    enum: PARTICIPANT_ROLES,
    description: 'Who reported the problem.',
  })
  reportedBy!: ParticipantRole;
  @ApiProperty({ format: 'date-time' }) reportedAt!: Date;
  @ApiProperty({ type: DisputeParticipantDto }) teacher!: DisputeParticipantDto;
  @ApiProperty({ type: DisputeParticipantDto }) learner!: DisputeParticipantDto;
  @ApiProperty({ enum: ['OPEN', 'RESOLVED'] }) state!: 'OPEN' | 'RESOLVED';
  @ApiProperty({ enum: DISPUTE_OUTCOMES, nullable: true })
  outcome!: DisputeOutcome | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: Date })
  resolvedAt!: Date | null;
  @ApiProperty({ type: DisputeDeciderDto, nullable: true })
  resolvedBy!: DisputeDeciderDto | null;
}

export class DisputePageDto {
  @ApiProperty({ type: [DisputeListItemDto] }) items!: DisputeListItemDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class DisputeBalanceDto {
  @ApiProperty({ example: 9 }) available!: number;
  @ApiProperty({ example: 1 }) held!: number;
}

/** A participant on the detail page: with email (decision J) and balance. */
export class DisputeParticipantDetailDto extends DisputeParticipantDto {
  @ApiProperty({ example: 'maya@university.example' }) email!: string;
  @ApiProperty({ type: DisputeBalanceDto }) balance!: DisputeBalanceDto;
}

/** One row of the session's credit history. */
export class DisputeCreditRowDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: CREDIT_TRANSACTION_TYPES }) type!: CreditTransactionType;
  @ApiProperty({ enum: PARTICIPANT_ROLES }) participant!: ParticipantRole;
  @ApiProperty({ example: -1 }) availableChange!: number;
  @ApiProperty({ example: 1 }) heldChange!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
}

export class DisputeTimelineDto {
  @ApiProperty({
    format: 'date-time',
    description: 'When the session was booked.',
  })
  bookedAt!: Date;
  @ApiProperty({ format: 'date-time', nullable: true, type: Date })
  learnerConfirmedAt!: Date | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: Date })
  teacherConfirmedAt!: Date | null;
  @ApiProperty({
    format: 'date-time',
    description: 'Last change of the session.',
  })
  updatedAt!: Date;
}

export class DisputeResolutionDto {
  @ApiProperty({ enum: DISPUTE_OUTCOMES }) outcome!: DisputeOutcome;
  @ApiProperty({ format: 'date-time' }) resolvedAt!: Date;
  @ApiProperty({ type: DisputeDeciderDto }) resolvedBy!: DisputeDeciderDto;
  @ApiProperty({ description: 'The note both participants see.' })
  note!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Only for administrators, from the audit entry (decision E).',
  })
  privateNote!: string | null;
}

/** The credits one decision would pay out of the held credits. */
export class DisputeSettlementAmountsDto {
  @ApiProperty({
    example: 0.5,
    description: "Back to the learner's available credits.",
  })
  toLearner!: number;
  @ApiProperty({
    example: 0.5,
    description: "To the teacher's available credits.",
  })
  toTeacher!: number;
}

/**
 * What each decision would pay out, worked out by the server with the same
 * code that settles (CreditsService.payout() → splitHeld()). Read only:
 * computing it writes nothing (decision F).
 */
export class DisputeSettlementPreviewDto {
  @ApiProperty({
    example: 1,
    description:
      'The held credits the amounts are worked out from (equals heldNow).',
  })
  held!: number;
  @ApiProperty({ type: DisputeSettlementAmountsDto })
  LEARNER_REFUNDED!: DisputeSettlementAmountsDto;
  @ApiProperty({
    type: DisputeSettlementAmountsDto,
    nullable: true,
    description: 'null when not allowed: a free session (decision D).',
  })
  SPLIT!: DisputeSettlementAmountsDto | null;
  @ApiProperty({ type: DisputeSettlementAmountsDto })
  TEACHER_PAID!: DisputeSettlementAmountsDto;
}

/** `GET /admin/disputes/:sessionId`. */
export class DisputeDetailDto {
  @ApiProperty({ format: 'uuid' }) sessionId!: string;
  @ApiProperty({ enum: ['SCHEDULED', 'COMPLETED', 'CANCELLED'] })
  status!: string;
  @ApiProperty({ type: DisputeSkillDto }) skill!: DisputeSkillDto;
  @ApiProperty({ format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ example: 'Asia/Dhaka' }) timezone!: string;
  @ApiProperty({ example: 1 }) creditCost!: number;
  @ApiProperty({
    example: 1,
    description: 'Credits held for this session now.',
  })
  heldNow!: number;
  @ApiProperty({ enum: PARTICIPANT_ROLES }) reportedBy!: ParticipantRole;
  @ApiProperty({ format: 'date-time' }) reportedAt!: Date;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Only on this page.',
  })
  reason!: string | null;
  @ApiProperty({ type: DisputeParticipantDetailDto })
  teacher!: DisputeParticipantDetailDto;
  @ApiProperty({ type: DisputeParticipantDetailDto })
  learner!: DisputeParticipantDetailDto;
  @ApiProperty({ type: DisputeTimelineDto }) timeline!: DisputeTimelineDto;
  @ApiProperty({ type: [DisputeCreditRowDto] }) credits!: DisputeCreditRowDto[];
  @ApiProperty({ enum: ['OPEN', 'RESOLVED'] }) state!: 'OPEN' | 'RESOLVED';
  @ApiProperty({ type: DisputeResolutionDto, nullable: true })
  resolution!: DisputeResolutionDto | null;
  @ApiProperty({
    type: DisputeSettlementPreviewDto,
    nullable: true,
    description:
      'Only for an open dispute whose held credits match its cost; ' +
      'null once decided (the real rows are in credits).',
  })
  settlementPreview!: DisputeSettlementPreviewDto | null;
}
