"use client";

/**
 * The admin dispute endpoints, called from the browser with the in-memory
 * access token (never from a server component). Errors carry only a kind,
 * never the server's message or any dispute data.
 */

import { AuthError } from "@/lib/auth/auth-client";
import { getAuthClient } from "@/lib/auth/browser-auth";
import {
  type DisputeDetail,
  type DisputePage,
  type DisputeState,
  InvalidResponseError,
  isSessionId,
  parseDisputeDetail,
  parseDisputePage,
  type ResolveRequest,
} from "./types";

export type DisputeErrorKind =
  /** 404 without a code: the dispute endpoints aren't switched on (Phase 12 not launched). */
  | "not-launched"
  /** No such dispute (or not a valid id). */
  | "not-found"
  /** 409: decided already, by another administrator or an earlier request (decision K). */
  | "already-resolved"
  /** 409: the database refused the decision; nothing changed. */
  | "refused"
  /** 400: half/half on a free session (decision D). */
  | "outcome-not-allowed"
  /** 403: the administrator is one of the two students. */
  | "own-session"
  /** 400: the request didn't pass the server's checks. */
  | "invalid-input"
  /** Any other 403. */
  | "forbidden"
  /** The sign-in ended; the dashboard is already going to the sign-in page. */
  | "session-ended"
  | "network"
  | "server"
  | "rate-limited"
  | "unexpected";

export class DisputeApiError extends Error {
  constructor(
    readonly kind: DisputeErrorKind,
    readonly status?: number,
  ) {
    super(`Dispute request failed (${kind}).`);
    this.name = "DisputeApiError";
  }
}

async function readCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "code" in body) {
      const { code } = body as { code: unknown };
      return typeof code === "string" ? code : null;
    }
  } catch {
    // Not JSON: no code.
  }
  return null;
}

/** Turn a non-2xx response into an error kind. Never uses the server's message. */
export async function errorFor(response: Response): Promise<DisputeApiError> {
  const { status } = response;
  const code = await readCode(response);
  let kind: DisputeErrorKind = "unexpected";
  if (status === 404) kind = code === null ? "not-launched" : "not-found";
  else if (status === 409) {
    kind =
      code === "DISPUTE_ALREADY_RESOLVED"
        ? "already-resolved"
        : code === "RESOLUTION_REFUSED"
          ? "refused"
          : "unexpected";
  } else if (status === 400) {
    kind =
      code === "OUTCOME_NOT_ALLOWED"
        ? "outcome-not-allowed"
        : code === "INVALID_ID"
          ? "not-found"
          : "invalid-input";
  } else if (status === 403) {
    kind = code === "OWN_SESSION" ? "own-session" : "forbidden";
  } else if (status === 429) kind = "rate-limited";
  else if (status >= 500) kind = "server";
  return new DisputeApiError(kind, status);
}

async function call(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await getAuthClient().apiFetch(path, init);
  } catch (error) {
    if (error instanceof AuthError) {
      const kind: DisputeErrorKind =
        error.kind === "session-ended" ||
        error.kind === "network" ||
        error.kind === "server" ||
        error.kind === "rate-limited"
          ? error.kind
          : "unexpected";
      throw new DisputeApiError(kind, error.status);
    }
    throw new DisputeApiError("network");
  }
  if (!response.ok) throw await errorFor(response);
  try {
    return await response.json();
  } catch {
    throw new DisputeApiError("unexpected", response.status);
  }
}

function checked<T>(parse: (value: unknown) => T, value: unknown): T {
  try {
    return parse(value);
  } catch (error) {
    if (error instanceof InvalidResponseError) {
      throw new DisputeApiError("unexpected");
    }
    throw error;
  }
}

/** GET /admin/disputes: open ones oldest report first, resolved ones newest decision first. */
export async function fetchDisputes(
  state: DisputeState,
  page: number,
  pageSize: number,
  signal?: AbortSignal,
): Promise<DisputePage> {
  const query = new URLSearchParams({
    state,
    page: String(page),
    pageSize: String(pageSize),
  });
  const body = await call(`/admin/disputes?${query.toString()}`, { signal });
  return checked(parseDisputePage, body);
}

/** GET /admin/disputes/:sessionId (with the reason and emails: this page only). */
export async function fetchDispute(
  sessionId: string,
  signal?: AbortSignal,
): Promise<DisputeDetail> {
  if (!isSessionId(sessionId)) throw new DisputeApiError("not-found");
  const body = await call(`/admin/disputes/${sessionId}`, { signal });
  return checked(parseDisputeDetail, body);
}

/**
 * POST /admin/disputes/:sessionId/resolve. The server moves the credits and
 * returns the dispute as it is afterwards; nothing is worked out here.
 */
export async function resolveDispute(
  sessionId: string,
  request: ResolveRequest,
): Promise<DisputeDetail> {
  if (!isSessionId(sessionId)) throw new DisputeApiError("not-found");
  const body = await call(`/admin/disputes/${sessionId}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return checked(parseDisputeDetail, body);
}
