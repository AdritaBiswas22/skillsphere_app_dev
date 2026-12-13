/** Machine-readable error codes for learning requests and sessions. */
export const BookingErrorCode = {
  // Requests
  LEARNING_REQUEST_NOT_FOUND: 'LEARNING_REQUEST_NOT_FOUND',
  CANNOT_REQUEST_SELF: 'CANNOT_REQUEST_SELF',
  /** Unknown, hidden or ineligible recipient (one code for all, no enumeration). */
  RECIPIENT_NOT_AVAILABLE: 'RECIPIENT_NOT_AVAILABLE',
  /** The recipient does not (or no longer) teach this skill, or it is inactive. */
  SKILL_NOT_TAUGHT: 'SKILL_NOT_TAUGHT',
  REQUEST_ALREADY_PENDING: 'REQUEST_ALREADY_PENDING',
  PENDING_REQUEST_LIMIT: 'PENDING_REQUEST_LIMIT',
  NOT_REQUEST_RECIPIENT: 'NOT_REQUEST_RECIPIENT',
  NOT_REQUEST_REQUESTER: 'NOT_REQUEST_REQUESTER',
  REQUEST_NOT_PENDING: 'REQUEST_NOT_PENDING',
  /** The proposed start has passed; the request can only be rejected/cancelled. */
  REQUEST_TIME_PASSED: 'REQUEST_TIME_PASSED',
  /** The other participant can no longer take part (suspended, deactivated ...). */
  PARTICIPANT_UNAVAILABLE: 'PARTICIPANT_UNAVAILABLE',
  STUDENT_NOT_ELIGIBLE: 'STUDENT_NOT_ELIGIBLE',
  // Time
  INVALID_SESSION_TIME: 'INVALID_SESSION_TIME',
  /** Overlaps another scheduled session of one of the participants. */
  SESSION_CONFLICT: 'SESSION_CONFLICT',
  /** The learner can't pay for the session (or its longer new time). */
  NOT_ENOUGH_CREDITS: 'NOT_ENOUGH_CREDITS',
  // Sessions
  SESSION_NOT_FOUND: 'SESSION_NOT_FOUND',
  SESSION_NOT_SCHEDULED: 'SESSION_NOT_SCHEDULED',
  SESSION_ALREADY_STARTED: 'SESSION_ALREADY_STARTED',
  SESSION_NOT_STARTED: 'SESSION_NOT_STARTED',
  SESSION_NOT_ENDED: 'SESSION_NOT_ENDED',
  /** A problem was reported: the credits stay held until an admin decides. */
  SESSION_DISPUTED: 'SESSION_DISPUTED',
  // Reviews
  SESSION_NOT_COMPLETED: 'SESSION_NOT_COMPLETED',
  ALREADY_REVIEWED: 'ALREADY_REVIEWED',
  // Rescheduling
  SAME_TIME: 'SAME_TIME',
  RESCHEDULE_PENDING_FROM_OTHER: 'RESCHEDULE_PENDING_FROM_OTHER',
  NO_RESCHEDULE_PROPOSAL: 'NO_RESCHEDULE_PROPOSAL',
  NOT_PROPOSAL_RECIPIENT: 'NOT_PROPOSAL_RECIPIENT',
  NOT_PROPOSER: 'NOT_PROPOSER',
} as const;
