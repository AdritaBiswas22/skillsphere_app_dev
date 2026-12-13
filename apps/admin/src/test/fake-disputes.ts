/**
 * Test helper: a fake admin dispute API that follows the backend's contract
 * (apps/backend/src/modules/admin/disputes): list order and paging, the
 * detail with reason and emails, and resolution with the server's own
 * settlement rows, 409 on a second decision, 400 OUTCOME_NOT_ALLOWED for half
 * and half on a free session, and a plain 404 when not launched. Fake data
 * only: no real student, dispute or database.
 *
 * Like the real server, it sends a settlement preview for an open dispute and
 * pays out exactly that preview when the decision is saved. The split below
 * is the FAKE SERVER's (as the backend's splitHeld()); the dashboard itself
 * never works out an amount.
 */
import type {
  DisputeCreditRow,
  DisputeDetail,
  DisputeListItem,
  DisputeOutcome,
  DisputeSettlementPreview,
} from "@/lib/disputes/types";
import { ADMIN_USER, apiError, type FakeBackend, json } from "./fake-backend";

export const SESSION_ID = "0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11";
export const FREE_SESSION_ID = "1c0e4b63-5d2f-4b9f-8e66-3a8d2f1b7c22";

export const REASON = "Teacher never joined the call; I waited 20 minutes.";
export const TEACHER_EMAIL = "tanvir.teacher@northbridge.example";
export const LEARNER_EMAIL = "lina.learner@northbridge.example";

let idCounter = 0;
function rowId() {
  idCounter += 1;
  return `00000000-0000-4000-8000-${String(idCounter).padStart(12, "0")}`;
}

const TEACHER_SHARE: Record<DisputeOutcome, number> = {
  LEARNER_REFUNDED: 0,
  SPLIT: 0.5,
  TEACHER_PAID: 1,
};

/** The fake server's split (the backend's splitHeld()). */
function serverSplit(held: number, outcome: DisputeOutcome) {
  const toTeacher = held * TEACHER_SHARE[outcome];
  return { toLearner: held - toTeacher, toTeacher };
}

/** The preview the backend sends for an open dispute holding `held` credits. */
export function serverPreview(
  held: number,
  creditCost = held,
): DisputeSettlementPreview {
  return {
    held,
    LEARNER_REFUNDED: serverSplit(held, "LEARNER_REFUNDED"),
    SPLIT: creditCost === 0 ? null : serverSplit(held, "SPLIT"),
    TEACHER_PAID: serverSplit(held, "TEACHER_PAID"),
  };
}

/**
 * An open dispute; `overrides` change any field. Like the backend, it has a
 * settlement preview only while open and holding exactly its cost (unless
 * `overrides.settlementPreview` says otherwise).
 */
export function makeDispute(
  overrides: Partial<DisputeDetail> = {},
): DisputeDetail {
  const creditCost = overrides.creditCost ?? 2;
  const heldNow = overrides.heldNow ?? creditCost;
  const open = (overrides.state ?? "OPEN") === "OPEN";
  const credits: DisputeCreditRow[] =
    creditCost === 0
      ? []
      : [
          {
            id: rowId(),
            type: "RESERVATION",
            participant: "LEARNER",
            availableChange: -creditCost,
            heldChange: creditCost,
            createdAt: "2026-12-08T09:00:00.000Z",
          },
        ];
  return {
    sessionId: SESSION_ID,
    status: "SCHEDULED",
    skill: { id: "skill-1", name: "Conversational Spanish" },
    startsAt: "2026-12-10T08:00:00.000Z",
    endsAt: "2026-12-10T09:00:00.000Z",
    timezone: "Asia/Dhaka",
    creditCost,
    heldNow,
    reportedBy: "LEARNER",
    reportedAt: "2026-12-10T09:30:00.000Z",
    reason: REASON,
    teacher: {
      userId: "teacher-1",
      displayName: "Tanvir H.",
      university: { name: "Northbridge University", shortName: "NBU" },
      email: TEACHER_EMAIL,
      balance: { available: 12, held: 0 },
    },
    learner: {
      userId: "learner-1",
      displayName: "Lina L.",
      university: null,
      email: LEARNER_EMAIL,
      balance: { available: 6, held: creditCost },
    },
    timeline: {
      bookedAt: "2026-12-08T09:00:00.000Z",
      learnerConfirmedAt: null,
      teacherConfirmedAt: "2026-12-10T09:05:00.000Z",
      updatedAt: "2026-12-10T09:30:00.000Z",
    },
    credits,
    state: "OPEN",
    resolution: null,
    settlementPreview:
      open && heldNow === creditCost
        ? serverPreview(heldNow, creditCost)
        : null,
    ...overrides,
  };
}

/** The list item the backend builds from a dispute (no reason, emails or notes). */
export function toListItem(detail: DisputeDetail): DisputeListItem {
  const person = (p: DisputeDetail["teacher"]) => ({
    userId: p.userId,
    displayName: p.displayName,
    university: p.university,
  });
  return {
    sessionId: detail.sessionId,
    skill: detail.skill,
    startsAt: detail.startsAt,
    endsAt: detail.endsAt,
    creditCost: detail.creditCost,
    reportedBy: detail.reportedBy,
    reportedAt: detail.reportedAt,
    teacher: person(detail.teacher),
    learner: person(detail.learner),
    state: detail.state,
    outcome: detail.resolution?.outcome ?? null,
    resolvedAt: detail.resolution?.resolvedAt ?? null,
    resolvedBy: detail.resolution?.resolvedBy ?? null,
  };
}

/**
 * What the backend does in its resolution transaction (fake, for tests): it
 * pays out exactly the preview it sent (CreditsService.payout()).
 */
function settle(
  detail: DisputeDetail,
  body: { outcome: DisputeOutcome; note: string; privateNote: string | null },
): DisputeDetail {
  const held = detail.heldNow;
  const paid =
    detail.settlementPreview?.[body.outcome] ?? serverSplit(held, body.outcome);
  const earned = paid.toTeacher;
  const refund = paid.toLearner;
  const now = "2026-12-11T10:00:00.000Z";
  const rows: DisputeCreditRow[] = [];
  if (refund > 0) {
    rows.push({
      id: rowId(),
      type: "REFUND",
      participant: "LEARNER",
      availableChange: refund,
      heldChange: -refund,
      createdAt: now,
    });
  }
  if (earned > 0) {
    rows.push(
      {
        id: rowId(),
        type: "SETTLEMENT",
        participant: "LEARNER",
        availableChange: 0,
        heldChange: -earned,
        createdAt: now,
      },
      {
        id: rowId(),
        type: "TRANSFER",
        participant: "TEACHER",
        availableChange: earned,
        heldChange: 0,
        createdAt: now,
      },
    );
  }
  return {
    ...detail,
    status: body.outcome === "LEARNER_REFUNDED" ? "CANCELLED" : "COMPLETED",
    heldNow: 0,
    teacher: {
      ...detail.teacher,
      balance: {
        ...detail.teacher.balance,
        available: detail.teacher.balance.available + earned,
      },
    },
    learner: {
      ...detail.learner,
      balance: {
        available: detail.learner.balance.available + refund,
        held: detail.learner.balance.held - held,
      },
    },
    credits: [...detail.credits, ...rows],
    state: "RESOLVED",
    settlementPreview: null,
    resolution: {
      outcome: body.outcome,
      resolvedAt: now,
      resolvedBy: {
        userId: ADMIN_USER.id,
        displayName: ADMIN_USER.profile.displayName,
      },
      note: body.note,
      privateNote: body.privateNote,
    },
  };
}

export interface ResolveCall {
  sessionId: string;
  body: unknown;
}

/** Install the fake dispute API on a fake backend. */
export function installDisputes(
  backend: FakeBackend,
  initial: DisputeDetail[] = [makeDispute()],
) {
  const disputes = new Map(initial.map((d) => [d.sessionId, d]));
  const resolveCalls: ResolveCall[] = [];
  let launched = true;
  /** Hold resolve answers until released (to test a pending request). */
  let gate: Promise<void> | null = null;

  backend.setHandler(async (route, init) => {
    if (!route.startsWith("/admin/disputes")) return null;
    if (!launched) {
      // The controller isn't registered: Nest's plain 404, without a code.
      return json(404, {
        statusCode: 404,
        error: "Not Found",
        message: `Cannot GET /api/v1${route}`,
        path: `/api/v1${route}`,
        timestamp: "2026-12-11T00:00:00.000Z",
      });
    }
    const url = new URL(`http://x${route}`);
    const parts = url.pathname.split("/").filter(Boolean); // admin, disputes, id?, resolve?
    if (parts.length === 2) {
      const state = url.searchParams.get("state") ?? "open";
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const all = [...disputes.values()].filter(
        (d) => d.state === (state === "resolved" ? "RESOLVED" : "OPEN"),
      );
      all.sort((a, b) =>
        state === "resolved"
          ? b.resolution!.resolvedAt.localeCompare(a.resolution!.resolvedAt) ||
            b.sessionId.localeCompare(a.sessionId)
          : a.reportedAt.localeCompare(b.reportedAt) ||
            a.sessionId.localeCompare(b.sessionId),
      );
      const items = all
        .slice((page - 1) * pageSize, page * pageSize)
        .map(toListItem);
      return json(200, {
        items,
        page,
        pageSize,
        total: all.length,
        totalPages: Math.ceil(all.length / pageSize),
      });
    }
    const id = parts[2];
    const detail = disputes.get(id);
    if (!detail) return apiError(404, "DISPUTE_NOT_FOUND");
    if (parts.length === 3) return json(200, detail);
    if (parts[3] === "resolve" && init.method === "POST") {
      const body = JSON.parse(init.body as string) as {
        outcome: DisputeOutcome;
        note: string;
        privateNote: string | null;
      };
      resolveCalls.push({ sessionId: id, body });
      if (gate) await gate;
      const current = disputes.get(id)!;
      if (current.state === "RESOLVED") {
        return apiError(409, "DISPUTE_ALREADY_RESOLVED");
      }
      if (current.creditCost === 0 && body.outcome === "SPLIT") {
        return apiError(400, "OUTCOME_NOT_ALLOWED");
      }
      const after = settle(current, body);
      disputes.set(id, after);
      return json(200, after);
    }
    return null;
  });

  return {
    disputes,
    resolveCalls,
    setLaunched(next: boolean) {
      launched = next;
    },
    /** Make resolve requests wait; returns a function that lets them finish. */
    holdResolves(): () => void {
      let release!: () => void;
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        gate = null;
        release();
      };
    },
    /** Another administrator decides first (directly on the fake server). */
    resolveElsewhere(id: string, outcome: DisputeOutcome) {
      disputes.set(
        id,
        settle(disputes.get(id)!, {
          outcome,
          note: "Decided by another administrator.",
          privateNote: null,
        }),
      );
    },
  };
}
