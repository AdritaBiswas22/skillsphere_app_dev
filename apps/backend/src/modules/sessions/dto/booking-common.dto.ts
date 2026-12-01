import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  Matches,
  Max,
  Min,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';
import { canonicalTimeZone } from '../../profiles/dto/profiles.dto.js';
import { BOOKING_RULES } from '../booking-time.js';

/** ISO 8601 with an explicit offset ("Z" or "+05:30"), so the instant is unambiguous. */
const ISO_WITH_OFFSET = /T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

const DURATIONS: number[] = [];
for (
  let m = BOOKING_RULES.minDurationMinutes;
  m <= BOOKING_RULES.maxDurationMinutes;
  m += BOOKING_RULES.durationStepMinutes
) {
  DURATIONS.push(m);
}

function IsIanaZone(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isIanaZone',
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

/** When a session should happen: used by new requests and reschedule proposals. */
export class SessionTimeDto {
  @ApiProperty({
    example: '2026-12-15T14:30:00+00:00',
    description:
      'Start as ISO 8601 with an offset (Z or ±hh:mm), whole minutes. Stored in UTC. Must be in the future (max 1 year ahead).',
  })
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET, {
    message: 'startsAt must include a time zone offset, e.g. "Z" or "+05:30"',
  })
  startsAt!: string;

  @ApiProperty({
    example: 60,
    enum: DURATIONS,
    description: 'Minutes: 15-240 in steps of 15.',
  })
  @IsInt()
  @Min(BOOKING_RULES.minDurationMinutes)
  @Max(BOOKING_RULES.maxDurationMinutes)
  @IsIn(DURATIONS, {
    message: 'durationMinutes must be a multiple of 15 between 15 and 240',
  })
  durationMinutes!: number;

  @ApiProperty({
    example: 'Europe/London',
    description: 'IANA time zone the time was chosen in (kept for display).',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? (canonicalTimeZone(value.trim()) ?? value)
      : value,
  )
  @IsString()
  @IsIanaZone()
  timezone!: string;
}

// ─────────────────────────────── Responses ───────────────────────────────

export class BookingRefDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class BookingSkillDto extends BookingRefDto {
  @ApiProperty({ type: BookingRefDto }) category!: BookingRefDto;
}

export class ParticipantUniversityDto {
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) shortName!: string | null;
}

/** The other person in a request or session: public card fields only. */
export class ParticipantDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Maya F.' }) displayName!: string;
  @ApiProperty({ nullable: true, type: String }) avatarUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) headline!: string | null;
  @ApiPropertyOptional({ type: ParticipantUniversityDto, nullable: true })
  university!: ParticipantUniversityDto | null;
}
