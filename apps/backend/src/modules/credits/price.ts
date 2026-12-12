import {
  durationMinutes,
  type SessionWindow,
} from '../sessions/booking-time.js';

/** The database checks this price as well. */
export const CREDITS_PER_HOUR = 1;

/** What a session that uses credits costs. */
export const creditPrice = ({ startsAt, endsAt }: SessionWindow): number =>
  (durationMinutes(startsAt, endsAt) / 60) * CREDITS_PER_HOUR;

const DAY = 24 * 3_600_000;

/**
 * The part of the price that the teacher gets when this participant cancels at
 * this time: half when the learner does it in the last 24 hours before the start.
 * The learner gets the rest back. The database checks this as well.
 */
export const teacherShareWhenCancelled = (
  session: { learnerId: string; startsAt: Date },
  cancelledById: string | null,
  at: Date,
): 0 | 0.5 =>
  cancelledById === session.learnerId &&
  session.startsAt.getTime() - at.getTime() <= DAY
    ? 0.5
    : 0;
