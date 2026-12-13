/** Machine-readable error codes for the admin dispute endpoints. */
export const DisputeErrorCode = {
  /** Unknown session, or a session without a dispute (one answer for both). */
  DISPUTE_NOT_FOUND: 'DISPUTE_NOT_FOUND',
  /** Already decided, also for a repeated or simultaneous request (decision K). */
  DISPUTE_ALREADY_RESOLVED: 'DISPUTE_ALREADY_RESOLVED',
  /** Not possible for this session, e.g. half/half for a free one (decision D). */
  OUTCOME_NOT_ALLOWED: 'OUTCOME_NOT_ALLOWED',
  /** The administrator is one of the two students of this session. */
  OWN_SESSION: 'OWN_SESSION',
  /** The database's rules refused the decision; nothing was changed. */
  RESOLUTION_REFUSED: 'RESOLUTION_REFUSED',
} as const;
