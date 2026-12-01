import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { UUID_PATTERN } from '../../../common/pipes/uuid-param.pipe.js';
import {
  ProficiencyLevel,
  StudyLevel,
  UserSkillType,
} from '../../../generated/prisma/client.js';

const trimOrUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

class PageQueryDto {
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

export const DISCOVERY_SORTS = ['name', 'newest'] as const;
export type DiscoverySort = (typeof DISCOVERY_SORTS)[number];

/** `GET /discovery/students`. All filters are optional and combine with AND. */
export class StudentSearchQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Matches display name, headline, field of study or the name of a listed skill (case-insensitive). Never matches legal names or emails.',
    example: 'python',
  })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only students with a listing of this skill.',
  })
  @IsOptional()
  @Matches(UUID_PATTERN, { message: 'skillId must be a valid UUID' })
  skillId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only students with a listing in this category.',
  })
  @IsOptional()
  @Matches(UUID_PATTERN, { message: 'categoryId must be a valid UUID' })
  categoryId?: string;

  @ApiPropertyOptional({
    enum: UserSkillType,
    description:
      'TEACH = can teach it, LEARN = wants to learn it. Omit for either.',
  })
  @IsOptional()
  @IsEnum(UserSkillType, { message: 'type must be TEACH or LEARN' })
  type?: UserSkillType;

  @ApiPropertyOptional({
    enum: ProficiencyLevel,
    description: 'Minimum level of the matching listing.',
  })
  @IsOptional()
  @IsEnum(ProficiencyLevel, {
    message: 'minLevel must be BEGINNER, INTERMEDIATE, ADVANCED or EXPERT',
  })
  minLevel?: ProficiencyLevel;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @Matches(UUID_PATTERN, { message: 'universityId must be a valid UUID' })
  universityId?: string;

  @ApiPropertyOptional({
    enum: DISCOVERY_SORTS,
    default: 'name',
    description:
      'name = display name A-Z; newest = most recently joined first.',
  })
  @IsOptional()
  @IsIn(DISCOVERY_SORTS, { message: 'sort must be name or newest' })
  sort: DiscoverySort = 'name';
}

export const MATCH_DIRECTIONS = [
  'ALL',
  'CAN_TEACH_ME',
  'WANT_TO_LEARN_FROM_ME',
] as const;
export type MatchDirection = (typeof MATCH_DIRECTIONS)[number];

/** `GET /discovery/matches`. */
export class MatchQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    enum: MATCH_DIRECTIONS,
    default: 'ALL',
    description:
      'CAN_TEACH_ME = they teach something you want to learn (or a related skill); WANT_TO_LEARN_FROM_ME = they want to learn something you teach.',
  })
  @IsOptional()
  @IsIn(MATCH_DIRECTIONS, {
    message: 'direction must be ALL, CAN_TEACH_ME or WANT_TO_LEARN_FROM_ME',
  })
  direction: MatchDirection = 'ALL';
}

// ─────────────────────────────── Responses ───────────────────────────────

export class RefDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class CardSkillDto {
  @ApiProperty({ format: 'uuid' }) skillId!: string;
  @ApiProperty({ example: 'Python' }) name!: string;
  @ApiProperty({ enum: ProficiencyLevel }) level!: ProficiencyLevel;
  @ApiProperty({ type: RefDto }) category!: RefDto;
}

export class CardUniversityDto {
  @ApiProperty({ example: 'Northbridge University' }) name!: string;
  @ApiProperty({ example: 'NBU', nullable: true, type: String })
  shortName!: string | null;
}

/** A student in discovery results: public fields only. */
export class StudentCardDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Maya F.' }) displayName!: string;
  @ApiProperty({ nullable: true, type: String }) headline!: string | null;
  @ApiProperty({ nullable: true, type: String }) avatarUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) fieldOfStudy!: string | null;
  @ApiProperty({ enum: StudyLevel, nullable: true })
  studyLevel!: StudyLevel | null;
  @ApiProperty({ nullable: true, type: Number }) yearOfStudy!: number | null;
  @ApiProperty({ type: CardUniversityDto, nullable: true })
  university!: CardUniversityDto | null;
  @ApiProperty({ type: [CardSkillDto], description: 'Skills they can teach.' })
  teaching!: CardSkillDto[];
  @ApiProperty({
    type: [CardSkillDto],
    description: 'Skills they want to learn.',
  })
  learning!: CardSkillDto[];
}

export class StudentPageDto {
  @ApiProperty({ type: [StudentCardDto] }) items!: StudentCardDto[];
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty({ example: 20 }) pageSize!: number;
  @ApiProperty({ example: 42 }) total!: number;
  @ApiProperty({ example: 3 }) totalPages!: number;
}

export const MATCH_REASON_KINDS = [
  'CAN_TEACH_YOU',
  'WANTS_TO_LEARN_FROM_YOU',
  'RELATED_CATEGORY',
  'SAME_UNIVERSITY',
] as const;
export type MatchReasonKind = (typeof MATCH_REASON_KINDS)[number];

/** One reason why a student is suggested; the app turns it into a sentence. */
export class MatchReasonDto {
  @ApiProperty({ enum: MATCH_REASON_KINDS }) kind!: MatchReasonKind;
  @ApiPropertyOptional({
    type: RefDto,
    description: 'CAN_TEACH_YOU / WANTS_TO_LEARN_FROM_YOU',
  })
  skill?: RefDto;
  @ApiPropertyOptional({
    enum: ProficiencyLevel,
    description: "The other student's level for this skill.",
  })
  theirLevel?: ProficiencyLevel;
  @ApiPropertyOptional({
    enum: ProficiencyLevel,
    description: 'Your level for this skill.',
  })
  yourLevel?: ProficiencyLevel;
  @ApiPropertyOptional({ type: RefDto, description: 'RELATED_CATEGORY' })
  category?: RefDto;
  @ApiPropertyOptional({
    type: [String],
    description: 'RELATED_CATEGORY: the related skills they teach.',
  })
  skills?: string[];
  @ApiPropertyOptional({ description: 'SAME_UNIVERSITY: university name.' })
  university?: string;
}

export class MatchDto {
  @ApiProperty({ type: StudentCardDto }) student!: StudentCardDto;
  @ApiProperty({
    example: 23,
    description:
      'Relevance points used for ordering (see docs). Not a probability or a compatibility guarantee.',
  })
  score!: number;
  @ApiProperty({
    description:
      'Both can teach each other something (a possible skill exchange).',
  })
  mutual!: boolean;
  @ApiProperty({ type: [MatchReasonDto] }) reasons!: MatchReasonDto[];
}

export class MatchBasisDto {
  @ApiProperty({ description: 'Your listings of skills you want to learn.' })
  learningSkills!: number;
  @ApiProperty({ description: 'Your listings of skills you teach.' })
  teachingSkills!: number;
}

export class MatchPageDto {
  @ApiProperty({ type: [MatchDto] }) items!: MatchDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty({
    type: MatchBasisDto,
    description: 'What the matches are based on (0 + 0 = no matches possible).',
  })
  basis!: MatchBasisDto;
}
