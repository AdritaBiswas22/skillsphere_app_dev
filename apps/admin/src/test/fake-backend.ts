/**
 * Test helper: a fake SkillSphere API that follows the real contract of
 * /auth/web/login, /auth/web/refresh, /auth/web/logout and /auth/me
 * (docs/phase-12/ADMIN_WEB_AUTH.md), plus a fake browser cookie jar, a fake
 * cross-tab lock and a fake BroadcastChannel. No network, no database.
 */
import { vi } from "vitest";
import {
  type AuthClientDeps,
  type ChannelLike,
  createAuthClient,
} from "@/lib/auth/auth-client";

export const API = "http://api.test/api/v1";
export const ADMIN_EMAIL = "ada.admin@northbridge.example";
export const ADMIN_PASSWORD = "correct-horse-battery-1";
const HOUR = 3_600_000;

export const ADMIN_USER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: ADMIN_EMAIL,
  role: "ADMIN",
  status: "ACTIVE",
  emailVerifiedAt: "2026-12-01T10:00:00.000Z",
  createdAt: "2026-12-01T10:00:00.000Z",
  university: null,
  profile: { fullName: "Ada Admin", displayName: "Ada A.", avatarUrl: null },
};

type Override = "network" | (() => Response | Promise<Response>);

/** Answers a signed-in request, or null for the default answer. */
export type RouteHandler = (
  route: string,
  init: RequestInit,
) => Response | null | Promise<Response | null>;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function apiError(status: number, code: string): Response {
  return json(status, {
    statusCode: status,
    error: "Error",
    code,
    message: "Server message that the dashboard must not show.",
    path: "/x",
    timestamp: "2026-12-11T00:00:00.000Z",
  });
}

export interface RecordedCall {
  route: string;
  init: RequestInit;
}

export function createFakeBackend() {
  /** The browser's cookie for the API (shared by every tab). */
  let cookie: string | null = null;
  const usedCookies = new Set<string>();
  const accessTokens = new Map<string, number>();
  let sessionEndsAt = 0;
  let revoked = false;
  let counter = 0;
  let user: Record<string, unknown> = ADMIN_USER;
  /** Answer of login for the admin's email (e.g. a suspended account). */
  let loginRefusal: Response | null = null;
  const overrides = new Map<string, Override[]>();
  const calls: RecordedCall[] = [];
  /** Answers other signed-in routes (e.g. the fake dispute API). */
  let handler: RouteHandler | null = null;

  function issueAccess() {
    counter += 1;
    const token = `access-${counter}`;
    const seconds = Math.max(
      1,
      Math.min(600, Math.floor((sessionEndsAt - Date.now()) / 1000)),
    );
    accessTokens.set(token, Date.now() + seconds * 1000);
    return { token, seconds };
  }

  function sessionBody() {
    const { token, seconds } = issueAccess();
    return {
      tokenType: "Bearer",
      accessToken: token,
      accessTokenExpiresIn: seconds,
      sessionExpiresAt: new Date(sessionEndsAt).toISOString(),
    };
  }

  function newCookie() {
    counter += 1;
    cookie = `refresh-cookie-${counter}-abcdefghijklmnop`;
  }

  const fetch = vi.fn<typeof globalThis.fetch>(
    async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (!url.startsWith(API)) throw new Error(`Unexpected URL ${url}`);
      const route = url.slice(API.length);
      calls.push({ route, init });
      const override = overrides.get(route)?.shift();
      if (override === "network") throw new TypeError("Failed to fetch");
      if (override) return override();

      // A browser sends the cookie only with credentials: "include". It is
      // read when the request leaves, and answered a little later, so two
      // requests at once carry the same cookie (as in a real browser).
      const sentCookie = init.credentials === "include" ? cookie : null;
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();

      switch (route) {
        case "/auth/web/login": {
          const body = JSON.parse(init.body as string) as {
            email: string;
            password: string;
          };
          if (body.email !== ADMIN_EMAIL || body.password !== ADMIN_PASSWORD) {
            return apiError(401, "INVALID_CREDENTIALS");
          }
          if (loginRefusal) return loginRefusal;
          sessionEndsAt = Date.now() + 8 * HOUR;
          revoked = false;
          newCookie();
          return json(200, { ...sessionBody(), user });
        }
        case "/auth/web/refresh": {
          if (!sentCookie) return apiError(401, "INVALID_REFRESH_TOKEN");
          if (usedCookies.has(sentCookie)) {
            revoked = true;
            cookie = null;
            return apiError(401, "REFRESH_TOKEN_REUSED");
          }
          if (revoked || Date.now() >= sessionEndsAt) {
            cookie = null;
            return apiError(401, "INVALID_REFRESH_TOKEN");
          }
          usedCookies.add(sentCookie);
          newCookie();
          return json(200, sessionBody());
        }
        case "/auth/web/logout": {
          if (sentCookie) revoked = true;
          cookie = null;
          return new Response(null, { status: 204 });
        }
        default: {
          const auth = new Headers(init.headers).get("Authorization") ?? "";
          const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
          const expiresAt = accessTokens.get(token);
          if (expiresAt === undefined) {
            return apiError(401, "INVALID_ACCESS_TOKEN");
          }
          if (Date.now() >= expiresAt) {
            return apiError(401, "ACCESS_TOKEN_EXPIRED");
          }
          if (revoked) return apiError(401, "SESSION_REVOKED");
          if (route === "/auth/me") return json(200, user);
          const handled = (await handler?.(route, init)) ?? null;
          if (handled) return handled;
          return json(200, { ok: true });
        }
      }
    },
  );

  return {
    fetch,
    calls,
    callsTo: (route: string) => calls.filter((call) => call.route === route),
    /** Answer the next request to `route` with this instead. */
    failNext(route: string, override: Override) {
      overrides.set(route, [...(overrides.get(route) ?? []), override]);
    },
    get cookie() {
      return cookie;
    },
    /** Pretend the browser already holds a valid session cookie (e.g. after a reload). */
    startSession(hoursLeft = 8) {
      sessionEndsAt = Date.now() + hoursLeft * HOUR;
      revoked = false;
      newCookie();
    },
    endSessionOnServer() {
      revoked = true;
    },
    setUser(next: Record<string, unknown>) {
      user = next;
    },
    refuseLoginWith(response: Response | null) {
      loginRefusal = response;
    },
    /** Answer signed-in requests to other routes (after the token checks). */
    setHandler(next: RouteHandler | null) {
      handler = next;
    },
  };
}

export type FakeBackend = ReturnType<typeof createFakeBackend>;

/** Locks shared by all tabs, like navigator.locks: per name, one holder at a time, in order. */
export function createLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const withLock = <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const tail = tails.get(name) ?? Promise.resolve();
    const run = tail.then(fn, fn);
    tails.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  };
  return { withLock };
}

/** A browser without Web Locks: the "lock" just runs the function. */
export const NO_LOCKS = {
  withLock: <T>(_name: string, fn: () => Promise<T>): Promise<T> => fn(),
};

/** Like BroadcastChannel: delivers to the other tabs only, later, as a copy. */
export function createHub(deliveryDelayMs: number | null = null) {
  const members = new Set<(data: unknown) => void>();
  const open = (): ChannelLike => {
    const listeners: ((event: MessageEvent) => void)[] = [];
    const deliver = (data: unknown) => {
      for (const listener of listeners) {
        listener({ data } as MessageEvent);
      }
    };
    members.add(deliver);
    return {
      postMessage(message) {
        const data = structuredClone(message);
        for (const member of members) {
          if (member === deliver) continue;
          if (deliveryDelayMs === null) queueMicrotask(() => member(data));
          else setTimeout(() => member(data), deliveryDelayMs);
        }
      },
      addEventListener(_type, listener) {
        listeners.push(listener);
      },
      close() {
        members.delete(deliver);
      },
    };
  };
  return { open };
}

/** One browser tab's auth client against the fake backend. */
export function createTab(
  backend: FakeBackend,
  shared: {
    locks?: { withLock: AuthClientDeps["withLock"] };
    hub?: ReturnType<typeof createHub>;
    timers?: boolean;
  } = {},
) {
  const deps: AuthClientDeps = {
    apiBaseUrl: API,
    fetch: backend.fetch,
    now: () => Date.now(),
    setTimeout:
      shared.timers === false ? () => 0 : (fn, ms) => setTimeout(fn, ms),
    clearTimeout:
      shared.timers === false
        ? () => undefined
        : (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    withLock: (shared.locks ?? createLocks()).withLock,
    openChannel: shared.hub ? () => shared.hub!.open() : () => null,
  };
  return createAuthClient(deps);
}
