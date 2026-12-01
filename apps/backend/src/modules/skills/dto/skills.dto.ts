import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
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
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
  MultiLineOrNull,
} from '../../../common/dto/text-transforms.js';
import { UUID_PATTERN } from '../../../common/pipes/uuid-param.pipe.js';
import {
  ProficiencyLevel,
  UserSkillType,
} from '../../../generated/prisma/client.js';

// ─────────────────────────────── Requests ───────────────────────────────

/** `GET /skills` query: search, category filter and pagination. */
export class SkillSearchQueryDto {
  @ApiPropertyOptional({
    description: 'Case-insensitive match on the skill name.',
    example: 'py',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only skills in this category.',
  })
  @IsOptional()
  @Matches(UUID_PATTERN, { message: 'categoryId must be a valid UUID' })
  categoryId?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}

/** `POST /skills/me`: list a skill the student teaches or wants to learn. */
export class CreateSkillListingDto {
  @ApiProperty({ format: 'uuid' })
  @Matches(UUID_PATTERN, { message: 'skillId must be a valid UUID' })
  skillId!: string;

  @ApiProperty({ enum: UserSkillType, example: UserSkillType.TEACH })
  @IsEnum(UserSkillType, { message: 'type must be TEACH or LEARN' })
  type!: UserSkillType;

  @ApiProperty({
    enum: ProficiencyLevel,
    example: ProficiencyLevel.INTERMEDIATE,
    description: 'For TEACH: your level. For LEARN: your current level.',
  })
  @IsEnum(ProficiencyLevel, {
    message: 'level must be BEGINNER, INTERMEDIATE, ADVANCED or EXPERT',
  })
  level!: ProficiencyLevel;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    example: 'Python basics and pandas for data analysis.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(500)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'description contains invalid characters',
  })
  description?: string | null;
}

/** `PATCH /skills/me/:listingId`: the skill and type are fixed; remove and re-add to change them. */
export class UpdateSkillListingDto {
  @ApiPropertyOptional({ enum: ProficiencyLevel })
  @IsOptional()
  @IsEnum(ProficiencyLevel, {
    message: 'level must be BEGINNER, INTERMEDIATE, ADVANCED or EXPERT',
  })
  level?: ProficiencyLevel;

  @ApiPropertyOptional({
    maxLength: 500,
    nullable: true,
    description: 'null or "" clears it.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(500)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'description contains invalid characters',
  })
  description?: string | null;
}

// ─────────────────────────────── Responses ───────────────────────────────

export class CategorySummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Programming & Tech' }) name!: string;
  @ApiProperty({ example: 'programming-tech' }) slug!: string;
}

export class SkillCategoryDto extends CategorySummaryDto {
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'code',
    description: 'Icon name for the apps.',
  })
  icon!: string | null;
  @ApiProperty({ example: 10 }) sortOrder!: number;
  @ApiProperty({
    example: 5,
    description: 'Number of active skills in the category.',
  })
  skillCount!: number;
}

export class SkillDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Python' }) name!: string;
  @ApiProperty({ example: 'python' }) slug!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: CategorySummaryDto }) category!: CategorySummaryDto;
}

export class SkillPageDto {
  @ApiProperty({ type: [SkillDto] }) items!: SkillDto[];
  @ApiProperty({ example: 1 }) page!: number;
  @ApiProperty({ example: 20 }) pageSize!: number;
  @ApiProperty({ example: 26 }) total!: number;
  @ApiProperty({ example: 2 }) totalPages!: number;
}

export class SkillListingDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: UserSkillType }) type!: UserSkillType;
  @ApiProperty({ enum: ProficiencyLevel }) level!: ProficiencyLevel;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: SkillDto }) skill!: SkillDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ format: 'date-time' }) updatedAt!: Date;
}

export class MySkillsDto {
  @ApiProperty({
    type: [SkillListingDto],
    description: 'Skills you can teach.',
  })
  teaching!: SkillListingDto[];
  @ApiProperty({
    type: [SkillListingDto],
    description: 'Skills you want to learn.',
  })
  learning!: SkillListingDto[];
}
