/** The teacher's share of a session's held credits: none, half or all. */
export type TeacherShare = 0 | 0.5 | 1;

/** Credits paid out of a session's held credits. */
export interface Payout {
  /** Back to the learner's available credits. */
  toLearner: number;
  /** To the teacher's available credits. */
  toTeacher: number;
}

/**
 * How held credits are paid out for a teacher share: the share to the teacher,
 * the rest back to the learner. The only place this is worked out:
 * CreditsService.settle() (cancel, complete, resolve), the administrators'
 * settlement preview and the students' session view all call it.
 *
 * Exact, never rounded: a session lasts a multiple of 15 minutes (15 to 240)
 * at 1 credit per hour, and the database checks the cost against the duration,
 * so every cost and held amount is a multiple of 1/4 credit and every half a
 * multiple of 1/8. Those are exact both in DECIMAL(10,3) and in a JavaScript
 * number (powers of two), so the products and the difference below are exact.
 */
export function splitHeld(held: number, teacherShare: TeacherShare): Payout {
  const toTeacher = held * teacherShare;
  return { toLearner: held - toTeacher, toTeacher };
}
