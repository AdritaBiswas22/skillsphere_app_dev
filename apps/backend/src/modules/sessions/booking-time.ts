import { BadRequestException } from '@nestjs/common';
import { BookingErrorCode } from './booking.errors.js';

/** Scheduling rules (the database CHECKs repeat the duration range). */
export const BOOKING_RULES = {
  minDurationMinutes: 15,
  maxDurationMinutes: 240,
  durationStepMinutes: 15,
  /** A session must start at least this far in the future. */
  minLeadMinutes: 1,
  /** ... and at most this far ahead. */
  maxAheadDays: 365,
} as const;

const MINUTE = 60_000;

export interface SessionWindow {
  startsAt: Date;
  endsAt: Date;
}

/**
 * Turns a validated ISO 8601 start (with offset) + duration into a UTC window,
 * enforcing "in the future", "not too far ahead" and whole minutes.
 * The DTO already checked the format and the duration range/step.
 */
export function sessionWindow(
  startsAtIso: string,
  durationMinutes: number,
  now: Date = new Date(),
): SessionWindow {
  const startsAt = new Date(startsAtIso);
  if (Number.isNaN(startsAt.getTime()))
    throw invalidTime('startsAt is not a valid date-time.');
  if (startsAt.getUTCSeconds() !== 0 || startsAt.getUTCMilliseconds() !== 0) {
    throw invalidTime('startsAt must be a whole minute (no seconds).');
  }
  if (
    startsAt.getTime() <
    now.getTime() + BOOKING_RULES.minLeadMinutes * MINUTE
  ) {
    throw invalidTime('The session must start in the future.');
  }
  if (
    startsAt.getTime() >
    now.getTime() + BOOKING_RULES.maxAheadDays * 24 * 60 * MINUTE
  ) {
    throw invalidTime(
      `Sessions can be booked at most ${BOOKING_RULES.maxAheadDays} days ahead.`,
    );
  }
  return {
    startsAt,
    endsAt: new Date(startsAt.getTime() + durationMinutes * MINUTE),
  };
}

export function durationMinutes(startsAt: Date, endsAt: Date): number {
  return Math.round((endsAt.getTime() - startsAt.getTime()) / MINUTE);
}

function invalidTime(message: string): BadRequestException {
  return new BadRequestException({
    message,
    code: BookingErrorCode.INVALID_SESSION_TIME,
  });
}
