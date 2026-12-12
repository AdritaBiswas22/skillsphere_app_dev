/**
 * The admin dispute API, exactly as the backend returns it
 * (apps/backend/src/modules/admin/disputes/dto/disputes.dto.ts).
 * Every response is checked here before the screens use it, so a changed or
 * broken response shows an error instead of wrong data.
 */

export const DISPUTE_STATES = ["open", "resolved"] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];

/** Decision A: the only three outcomes. */
export const DISPUTE_OUTCOMES = [
  "LEARNER_REFUNDED",
  "SPLIT",
  "TEACHER_PAID",
] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export type ParticipantRole = "TEACHER" | "LEARNER";

export const CREDIT_TYPES = [
  "INITIAL_GRANT",
  "RESERVATION",
  "RELEASE",
  "REFUND",
  "SETTLEMENT",
  "TRANSFER",
] as const;
export type CreditType = (typeof CREDIT_TYPES)[number];

/** Backend limits (ResolveDisputeDto), in characters (code points). */
export const PAGE_SIZE_MAX = 50;
export const NOTE_MAX = 1000;
export const PRIVATE_NOTE_MAX = 2000;

export interface DisputeSkill {
  id: string;
  name: string;
}

export interface DisputeUniversity {
  name: string;
  shortName: string | null;
}

export interface DisputeParticipant {
  userId: string;
  displayName: string;
  university: DisputeUniversity | null;
}

export interface DisputeDecider {
  userId: string;
  displayName: string | null;
}

export interface DisputeListItem {
  sessionId: string;
  skill: DisputeSkill;
  startsAt: string;
  endsAt: string;
  /** 0 for a free session (booked before the launch). */
  creditCost: number;
  reportedBy: ParticipantRole;
  reportedAt: string;
  teacher: DisputeParticipant;
  learner: DisputeParticipant;
  state: "OPEN" | "RESOLVED";
  outcome: DisputeOutcome | null;
  resolvedAt: string | null;
  resolvedBy: DisputeDecider | null;
}

export interface DisputePage {
  items: DisputeListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DisputeBalance {
  available: number;
  held: number;
}

export interface DisputeParticipantDetail extends DisputeParticipant {
  /** Only on the detail page (decision J). */
  email: string;
  balance: DisputeBalance;
}

export interface DisputeCreditRow {
  id: string;
  type: CreditType;
  participant: ParticipantRole;
  availableChange: number;
  heldChange: number;
  createdAt: string;
}

export interface DisputeTimeline {
  bookedAt: string;
  learnerConfirmedAt: string | null;
  teacherConfirmedAt: string | null;
  updatedAt: string;
}

export interface DisputeResolution {
  outcome: DisputeOutcome;
  resolvedAt: string;
  resolvedBy: DisputeDecider;
  /** Shown to both students. */
  note: string;
  /** Administrators only (decision E). */
  privateNote: string | null;
}

/** What one decision would pay out of the held credits, as the server says. */
export interface DisputeSettlementAmounts {
  /** Back to the learner's available credits (the REFUND row). */
  toLearner: number;
  /** To the teacher's available credits (the TRANSFER row). */
  toTeacher: number;
}

/**
 * Decision F: the server's own payout for each decision, worked out with the
 * same code that settles (DisputeSettlementPreviewDto). Shown as it is; the
 * dashboard never works out or changes an amount.
 */
export interface DisputeSettlementPreview {
  /** The held credits the amounts start from (equals heldNow). */
  held: number;
  LEARNER_REFUNDED: DisputeSettlementAmounts;
  /** null where not allowed: a free session (decision D). */
  SPLIT: DisputeSettlementAmounts | null;
  TEACHER_PAID: DisputeSettlementAmounts;
}

export interface DisputeDetail {
  sessionId: string;
  status: string;
  skill: DisputeSkill;
  startsAt: string;
  endsAt: string;
  timezone: string;
  creditCost: number;
  /** Credits held for this session now. */
  heldNow: number;
  reportedBy: ParticipantRole;
  reportedAt: string;
  /** Administrators only, on this page only. */
  reason: string | null;
  teacher: DisputeParticipantDetail;
  learner: DisputeParticipantDetail;
  timeline: DisputeTimeline;
  credits: DisputeCreditRow[];
  state: "OPEN" | "RESOLVED";
  resolution: DisputeResolution | null;
  /**
   * The server's amounts for each decision; null once decided, or when the
   * server can't give exact amounts (then no decision can be confirmed here).
   */
  settlementPreview: DisputeSettlementPreview | null;
}

export interface ResolveRequest {
  outcome: DisputeOutcome;
  note: string;
  privateNote: string | null;
}

// ---- response checks --------------------------------------------------------

/** A response that doesn't match the contract. Holds no response data. */
export class InvalidResponseError extends Error {
  constructor() {
    super("The server sent an unexpected response.");
    this.name = "InvalidResponseError";
  }
}

type Obj = Record<string, unknown>;

function fail(): never {
  throw new InvalidResponseError();
}

function obj(value: unknown): Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : fail();
}

function str(value: unknown): string {
  return typeof value === "string" ? value : fail();
}

function strOrNull(value: unknown): string | null {
  return value === null ? null : str(value);
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail();
}

/** A credit amount the server pays out: a finite number, never below 0. */
function amount(value: unknown): number {
  const n = num(value);
  return n >= 0 ? n : fail();
}

function date(value: unknown): string {
  const text = str(value);
  return Number.isNaN(Date.parse(text)) ? fail() : text;
}

function dateOrNull(value: unknown): string | null {
  return value === null ? null : date(value);
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T {
  return (allowed as readonly unknown[]).includes(value)
    ? (value as T)
    : fail();
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : fail();
}

const ROLES = ["TEACHER", "LEARNER"] as const;
const ITEM_STATES = ["OPEN", "RESOLVED"] as const;

function skill(value: unknown): DisputeSkill {
  const o = obj(value);
  return { id: str(o.id), name: str(o.name) };
}

function university(value: unknown): DisputeUniversity | null {
  if (value === null) return null;
  const o = obj(value);
  return { name: str(o.name), shortName: strOrNull(o.shortName) };
}

function participant(value: unknown): DisputeParticipant {
  const o = obj(value);
  return {
    userId: str(o.userId),
    displayName: str(o.displayName),
    university: university(o.university),
  };
}

function decider(value: unknown): DisputeDecider {
  const o = obj(value);
  return { userId: str(o.userId), displayName: strOrNull(o.displayName) };
}

function listItem(value: unknown): DisputeListItem {
  const o = obj(value);
  return {
    sessionId: str(o.sessionId),
    skill: skill(o.skill),
    startsAt: date(o.startsAt),
    endsAt: date(o.endsAt),
    creditCost: num(o.creditCost),
    reportedBy: oneOf(ROLES, o.reportedBy),
    reportedAt: date(o.reportedAt),
    teacher: participant(o.teacher),
    learner: participant(o.learner),
    state: oneOf(ITEM_STATES, o.state),
    outcome: o.outcome === null ? null : oneOf(DISPUTE_OUTCOMES, o.outcome),
    resolvedAt: dateOrNull(o.resolvedAt),
    resolvedBy: o.resolvedBy === null ? null : decider(o.resolvedBy),
  };
}

export function parseDisputePage(value: unknown): DisputePage {
  const o = obj(value);
  return {
    items: arr(o.items).map(listItem),
    page: num(o.page),
    pageSize: num(o.pageSize),
    total: num(o.total),
    totalPages: num(o.totalPages),
  };
}

function participantDetail(value: unknown): DisputeParticipantDetail {
  const o = obj(value);
  const balance = obj(o.balance);
  return {
    ...participant(o),
    email: str(o.email),
    balance: { available: num(balance.available), held: num(balance.held) },
  };
}

function creditRow(value: unknown): DisputeCreditRow {
  const o = obj(value);
  return {
    id: str(o.id),
    type: oneOf(CREDIT_TYPES, o.type),
    participant: oneOf(ROLES, o.participant),
    availableChange: num(o.availableChange),
    heldChange: num(o.heldChange),
    createdAt: date(o.createdAt),
  };
}

function resolution(value: unknown): DisputeResolution | null {
  if (value === null) return null;
  const o = obj(value);
  return {
    outcome: oneOf(DISPUTE_OUTCOMES, o.outcome),
    resolvedAt: date(o.resolvedAt),
    resolvedBy: decider(o.resolvedBy),
    note: str(o.note),
    privateNote: strOrNull(o.privateNote),
  };
}

function settlementAmounts(value: unknown): DisputeSettlementAmounts {
  const o = obj(value);
  return { toLearner: amount(o.toLearner), toTeacher: amount(o.toTeacher) };
}

/**
 * The preview exactly as sent. A server from before the preview existed
 * sends no field at all: that is treated like null (no exact amounts, so no
 * decision can be confirmed here). Anything else malformed is refused.
 */
function settlementPreview(value: unknown): DisputeSettlementPreview | null {
  if (value === null || value === undefined) return null;
  const o = obj(value);
  return {
    held: amount(o.held),
    LEARNER_REFUNDED: settlementAmounts(o.LEARNER_REFUNDED),
    SPLIT: o.SPLIT === null ? null : settlementAmounts(o.SPLIT),
    TEACHER_PAID: settlementAmounts(o.TEACHER_PAID),
  };
}

export function parseDisputeDetail(value: unknown): DisputeDetail {
  const o = obj(value);
  const timeline = obj(o.timeline);
  const detail: DisputeDetail = {
    sessionId: str(o.sessionId),
    status: str(o.status),
    skill: skill(o.skill),
    startsAt: date(o.startsAt),
    endsAt: date(o.endsAt),
    timezone: str(o.timezone),
    creditCost: num(o.creditCost),
    heldNow: num(o.heldNow),
    reportedBy: oneOf(ROLES, o.reportedBy),
    reportedAt: date(o.reportedAt),
    reason: strOrNull(o.reason),
    teacher: participantDetail(o.teacher),
    learner: participantDetail(o.learner),
    timeline: {
      bookedAt: date(timeline.bookedAt),
      learnerConfirmedAt: dateOrNull(timeline.learnerConfirmedAt),
      teacherConfirmedAt: dateOrNull(timeline.teacherConfirmedAt),
      updatedAt: date(timeline.updatedAt),
    },
    credits: arr(o.credits).map(creditRow),
    state: oneOf(ITEM_STATES, o.state),
    resolution: resolution(o.resolution),
    settlementPreview: settlementPreview(o.settlementPreview),
  };
  // A resolved dispute always has its decision, an open one never.
  if ((detail.state === "RESOLVED") !== (detail.resolution !== null)) fail();
  // The server's own guarantees for a preview (comparisons only, no
  // arithmetic): none once decided; it starts from the held credits shown
  // and the session's cost; half and half exactly when the session was paid.
  const preview = detail.settlementPreview;
  if (
    preview &&
    (detail.state !== "OPEN" ||
      preview.held !== detail.heldNow ||
      preview.held !== detail.creditCost ||
      (preview.SPLIT === null) !== (detail.creditCost === 0))
  ) {
    fail();
  }
  return detail;
}

/** A session id as the backend accepts it (a UUID); anything else is never sent. */
export function isSessionId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}
