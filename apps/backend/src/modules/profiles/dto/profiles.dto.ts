import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  registerDecorator,
  ValidateIf,
  type ValidationOptions,
} from 'class-validator';
import {
  MultiLineOrNull,
  NO_CONTROL_CHARS,
  NO_CONTROL_CHARS_EXCEPT_NEWLINE,
  SingleLineOrNull,
} from '../../../common/dto/text-transforms.js';
import { StudyLevel } from '../../../generated/prisma/client.js';
import { NAME_PATTERN } from '../../auth/dto/auth-requests.dto.js';
import { MySkillsDto } from '../../skills/dto/skills.dto.js';

/** Letters, digits, spaces, apostrophes, dots, underscores and hyphens; must start with a letter or digit. */
export const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}' ._-]*$/u;
/** ISO 639-1 (2 letters) or 639-2/3 (3 letters) language code, lower-case. */
export const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}$/;
/** Shape of an IANA zone name ("UTC", "Europe/London", "America/Argentina/Buenos_Aires", "Etc/GMT+5"). */
const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
export const MAX_LANGUAGES = 10;
export const BIO_MAX_LENGTH = 1000;

/**
 * Returns the IANA name to store, or null if the zone is unknown.
 * Only the capitalisation is corrected ("europe/london" -> "Europe/London").
 * A valid name that the runtime maps to a legacy alias is kept as sent: Node's
 * ICU resolves "Asia/Kolkata" to "Asia/Calcutta" and "Europe/Kyiv" to
 * "Europe/Kiev", but students should see the name they chose.
 */
export function canonicalTimeZone(value: string): string | null {
  if (value.length > 64 || !TIME_ZONE_SHAPE.test(value)) return null;
  try {
    const resolved = new Intl.DateTimeFormat('en-US', {
      timeZone: value,
    }).resolvedOptions().timeZone;
    return resolved.toLowerCase() === value.toLowerCase() ? resolved : value;
  } catch {
    return null;
  }
}

function IsIanaTimeZone(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isIanaTimeZone',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be an IANA time zone such as "Europe/London"`,
        ...options,
      },
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && canonicalTimeZone(value) === value,
      },
    });
}

/** `@ValidateIf` that runs the validators whenever the field was sent - so an explicit `null` is rejected. */
const RejectNull = () =>
  ValidateIf((_object: object, value: unknown) => value !== undefined);

/**
 * `PATCH /profiles/me`. Every field is optional; send only what changes.
 * Fields that may be cleared accept `null` (or an empty string).
 * Anything not listed here (email, avatarUrl, university, role ...) is rejected with 400.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({
    example: 'Maya Fernandes',
    minLength: 2,
    maxLength: 100,
  })
  @RejectNull()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : value,
  )
  @IsString()
  @Length(2, 100)
  @Matches(NAME_PATTERN, {
    message:
      'fullName may only contain letters, spaces, apostrophes, hyphens and dots',
  })
  fullName?: string;

  @ApiPropertyOptional({
    example: 'Maya F.',
    minLength: 2,
    maxLength: 60,
    description: 'The name other students see.',
  })
  @RejectNull()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : value,
  )
  @IsString()
  @Length(2, 60)
  @Matches(DISPLAY_NAME_PATTERN, {
    message:
      'displayName may only contain letters, numbers, spaces, apostrophes, dots, underscores and hyphens',
  })
  displayName?: string;

  @ApiPropertyOptional({
    example: 'Maya',
    maxLength: 60,
    nullable: true,
    type: String,
  })
  @IsOptional()
  @SingleLineOrNull()
  @IsString()
  @MaxLength(60)
  @Matches(NAME_PATTERN, {
    message:
      'firstName may only contain letters, spaces, apostrophes, hyphens and dots',
  })
  firstName?: string | null;

  @ApiPropertyOptional({
    example: 'Fernandes',
    maxLength: 60,
    nullable: true,
    type: String,
  })
  @IsOptional()
  @SingleLineOrNull()
  @IsString()
  @MaxLength(60)
  @Matches(NAME_PATTERN, {
    message:
      'lastName may only contain letters, spaces, apostrophes, hyphens and dots',
  })
  lastName?: string | null;

  @ApiPropertyOptional({
    example: 'CS student who loves teaching Python',
    maxLength: 120,
    nullable: true,
    type: String,
  })
  @IsOptional()
  @SingleLineOrNull()
  @IsString()
  @MaxLength(120)
  @Matches(NO_CONTROL_CHARS, {
    message: 'headline contains invalid characters',
  })
  headline?: string | null;

  @ApiPropertyOptional({
    maxLength: BIO_MAX_LENGTH,
    nullable: true,
    type: String,
    description: 'Line breaks are kept.',
  })
  @IsOptional()
  @MultiLineOrNull()
  @IsString()
  @MaxLength(BIO_MAX_LENGTH)
  @Matches(NO_CONTROL_CHARS_EXCEPT_NEWLINE, {
    message: 'bio contains invalid characters',
  })
  bio?: string | null;

  @ApiPropertyOptional({
    example: 'Computer Science',
    maxLength: 120,
    nullable: true,
    type: String,
  })
  @IsOptional()
  @SingleLineOrNull()
  @IsString()
  @MaxLength(120)
  @Matches(NO_CONTROL_CHARS, {
    message: 'fieldOfStudy contains invalid characters',
  })
  fieldOfStudy?: string | null;

  @ApiPropertyOptional({ enum: StudyLevel, nullable: true })
  @IsOptional()
  @IsEnum(StudyLevel, {
    message:
      'studyLevel must be UNDERGRADUATE, POSTGRADUATE, DOCTORAL or OTHER',
  })
  studyLevel?: StudyLevel | null;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 10,
    nullable: true,
    type: Number,
    example: 2,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  yearOfStudy?: number | null;

  @ApiPropertyOptional({
    example: 'Europe/London',
    description: 'IANA time zone name.',
  })
  @RejectNull()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? (canonicalTimeZone(value.trim()) ?? value)
      : value,
  )
  @IsString()
  @IsIanaTimeZone()
  timezone?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['en', 'bn'],
    maxItems: MAX_LANGUAGES,
    description:
      'ISO 639 language codes you can teach or learn in. Duplicates are removed; send [] to clear.',
  })
  @RejectNull()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.map((v: unknown) =>
              typeof v === 'string' ? v.trim().toLowerCase() : v,
            ),
          ),
        ]
      : value,
  )
  @IsArray()
  @ArrayMaxSize(MAX_LANGUAGES)
  @IsString({ each: true })
  @Matches(LANGUAGE_CODE_PATTERN, {
    each: true,
    message: 'each language must be a 2- or 3-letter ISO 639 code, e.g. "en"',
  })
  languages?: string[];

  @ApiPropertyOptional({
    description: 'When false, other students cannot open your profile.',
  })
  @RejectNull()
  @IsBoolean()
  isDiscoverable?: boolean;
}

// ─────────────────────────────── Responses ───────────────────────────────

class UniversityRefDto {
  @ApiProperty({ example: 'Northbridge University' }) name!: string;
  @ApiProperty({ example: 'NBU', nullable: true, type: String }) shortName!:
    string | null;
}

class MyUniversityDto extends UniversityRefDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

/** Fields visible to every signed-in student (when the profile is discoverable). */
class PublicProfileFieldsDto extends MySkillsDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Maya F.' }) displayName!: string;
  @ApiProperty({ nullable: true, type: String }) headline!: string | null;
  @ApiProperty({ nullable: true, type: String }) bio!: string | null;
  @ApiProperty({ nullable: true, type: String }) avatarUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) fieldOfStudy!: string | null;
  @ApiProperty({ enum: StudyLevel, nullable: true })
  studyLevel!: StudyLevel | null;
  @ApiProperty({ nullable: true, type: Number }) yearOfStudy!: number | null;
  @ApiProperty({ example: 'Europe/London' }) timezone!: string;
  @ApiProperty({ type: [String], example: ['en'] }) languages!: string[];
  @ApiProperty({
    format: 'date-time',
    description: 'When the account was created.',
  })
  memberSince!: Date;
}

/** Another student's profile: never contains email, legal names, account status or settings. */
export class PublicProfileDto extends PublicProfileFieldsDto {
  @ApiProperty({ type: UniversityRefDto, nullable: true })
  university!: UniversityRefDto | null;
}

/** Your own profile, including private fields. */
export class MyProfileDto extends PublicProfileFieldsDto {
  @ApiProperty({ example: 'maya.fernandes@student.northbridge.example' })
  email!: string;
  @ApiProperty({ example: 'Maya Fernandes' }) fullName!: string;
  @ApiProperty({ nullable: true, type: String }) firstName!: string | null;
  @ApiProperty({ nullable: true, type: String }) lastName!: string | null;
  @ApiProperty() isDiscoverable!: boolean;
  @ApiProperty({ type: MyUniversityDto, nullable: true })
  university!: MyUniversityDto | null;
  @ApiProperty({ format: 'date-time' }) updatedAt!: Date;
}
