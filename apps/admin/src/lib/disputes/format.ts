/**
 * Wording and formatting for the dispute screens. Display only: no credit
 * amount is ever worked out here; amounts come from the server as they are.
 */

import type {
  CreditType,
  DisputeOutcome,
  DisputeParticipant,
  DisputeUniversity,
  ParticipantRole,
} from "./types";

// ---- outcomes (decisions A, B, C, D) ----------------------------------------

export interface OutcomeText {
  label: string;
  /** What happens, for a session that cost credits. */
  paid: string;
  /** What it means for a free session, or null if not allowed there (decision D). */
  free: { label: string; text: string } | null;
}

export const OUTCOME_TEXT: Record<DisputeOutcome, OutcomeText> = {
  LEARNER_REFUNDED: {
    label: "Full refund to the learner",
    paid: "All credits held for this session go back to the learner. The session becomes Cancelled, so it can't be reviewed, and any open video room for it is closed.",
    free: {
      label: "The session didn't take place",
      text: "No credits move (the session was free). The session becomes Cancelled, so it can't be reviewed, and any open video room for it is closed.",
    },
  },
  SPLIT: {
    label: "Split half and half",
    paid: "Half of the credits held for this session go back to the learner and half go to the teacher. The session becomes Completed, and both students can review it.",
    free: null,
  },
  TEACHER_PAID: {
    label: "Full payment to the teacher",
    paid: "All credits held for this session go to the teacher. The session becomes Completed, and both students can review it.",
    free: {
      label: "The session took place",
      text: "No credits move (the session was free). The session becomes Completed, and both students can review it.",
    },
  },
};

/** The outcome's name as an admin should read it for this session. */
export function outcomeLabel(outcome: DisputeOutcome, free: boolean): string {
  const text = OUTCOME_TEXT[outcome];
  return free && text.free ? text.free.label : text.label;
}

// ---- people -----------------------------------------------------------------

export const ROLE_LABEL: Record<ParticipantRole, string> = {
  TEACHER: "Teacher",
  LEARNER: "Learner",
};

export function universityLabel(university: DisputeUniversity | null): string {
  if (!university) return "No university";
  return university.shortName
    ? `${university.name} (${university.shortName})`
    : university.name;
}

export function participantFor(
  role: ParticipantRole,
  item: { teacher: DisputeParticipant; learner: DisputeParticipant },
): DisputeParticipant {
  return role === "TEACHER" ? item.teacher : item.learner;
}

// ---- credits ----------------------------------------------------------------

export const CREDIT_TYPE_LABEL: Record<CreditType, string> = {
  INITIAL_GRANT: "Starting credits",
  RESERVATION: "Reserved for the session",
  RELEASE: "Reservation released",
  REFUND: "Refund",
  SETTLEMENT: "Paid out of held credits",
  TRANSFER: "Payment received",
};

// Costs are quarters of a credit and halves of them eighths, so three
// decimals always show the exact amount.
const NUMBER = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 });

/** "1 credit", "2.5 credits", "0 credits". */
export function credits(amount: number): string {
  return `${NUMBER.format(amount)} ${amount === 1 ? "credit" : "credits"}`;
}

/** A change in a ledger row: "+1.5", "−0.25", or "—" for no change. */
export function signedAmount(amount: number): string {
  if (amount === 0) return "—";
  const text = NUMBER.format(Math.abs(amount));
  return amount > 0 ? `+${text}` : `−${text}`;
}

// ---- dates ------------------------------------------------------------------

function formatter(
  options: Intl.DateTimeFormatOptions,
  timeZone?: string,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone });
  } catch {
    // An unknown time zone name: fall back to this computer's time zone.
    return new Intl.DateTimeFormat("en-GB", options);
  }
}

/** A moment, in this computer's time zone: "11 Dec 2026, 14:05 GMT+6". */
export function dateTime(iso: string, timeZone?: string): string {
  // (dateStyle/timeStyle can't be combined with timeZoneName.)
  return formatter(
    {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    },
    timeZone,
  ).format(new Date(iso));
}

/** A session's time: "11 Dec 2026, 14:00–15:00 GMT+6". */
export function sessionTime(
  startsAt: string,
  endsAt: string,
  timeZone?: string,
): string {
  const day = formatter({ dateStyle: "medium" }, timeZone);
  const time = formatter({ timeStyle: "short" }, timeZone);
  const zone = formatter({ hour: "numeric", timeZoneName: "short" }, timeZone)
    .formatToParts(new Date(startsAt))
    .find((part) => part.type === "timeZoneName")?.value;
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const sameDay = day.format(start) === day.format(end);
  const range = sameDay
    ? `${day.format(start)}, ${time.format(start)}–${time.format(end)}`
    : `${day.format(start)}, ${time.format(start)} – ${day.format(end)}, ${time.format(end)}`;
  return zone ? `${range} ${zone}` : range;
}

// ---- notes (the server's own clean-up, so the counts match) -----------------

/**
 * The same clean-up the server does before checking a note
 * (MultiLineOrNull): one kind of line break, tabs as spaces, no spaces at
 * line ends, at most one empty line in a row, trimmed. Empty means no note.
 */
export function cleanNote(raw: string): string {
  return raw
    .replace(/\r\n?/gu, "\n")
    .replace(/\t/gu, " ")
    .replace(/[  ]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** Characters as the server counts them (code points, so an emoji is one). */
export function noteLength(cleaned: string): number {
  return [...cleaned].length;
}

/** Control characters other than a line break, which the server refuses. */
export function hasControlCharacters(cleaned: string): boolean {
  return !/^(?:[^\p{Cc}]|\n)*$/u.test(cleaned);
}
