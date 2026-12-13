import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  API,
  apiError,
  createFakeBackend,
  createHub,
  createLocks,
  createTab,
  type FakeBackend,
  json,
  NO_LOCKS,
} from "@/test/fake-backend";
import { AuthError } from "./auth-client";
import { SIGN_IN_FAILED, signInErrorMessage } from "./messages";

const MINUTE = 60_000;

let backend: FakeBackend;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-11T09:00:00.000Z"));
  backend = createFakeBackend();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

async function kindOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof AuthError ? error.kind : "not-an-AuthError";
  }
  return "no error";
}

function headersOf(init: RequestInit) {
  return new Headers(init.headers);
}

describe("sign in", () => {
  it("signs an administrator in with the cookie, the dashboard header and JSON", async () => {
    const tab = createTab(backend);
    const user = await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);

    expect(user).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      email: ADMIN_EMAIL,
      role: "ADMIN",
      displayName: "Ada A.",
      fullName: "Ada Admin",
    });
    expect(tab.getState()).toMatchObject({
      status: "signed-in",
      user: { email: ADMIN_EMAIL },
    });

    const [call] = backend.callsTo("/auth/web/login");
    expect(call.init.method).toBe("POST");
    expect(call.init.credentials).toBe("include");
    expect(call.init.cache).toBe("no-store");
    const headers = headersOf(call.init);
    expect(headers.get("X-SkillSphere-Web")).toBe("1");
    expect(headers.get("Content-Type")).toBe("application/json");
    // The browser sets Origin itself; the dashboard never fakes it.
    expect(headers.has("Origin")).toBe(false);
    expect(headers.has("Authorization")).toBe(false);
    expect(JSON.parse(call.init.body as string)).toEqual({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    });
  });

  it("refuses a wrong password without changing the state", async () => {
    const tab = createTab(backend);
    expect(await kindOf(tab.signIn(ADMIN_EMAIL, "wrong-password-123"))).toBe(
      "credentials",
    );
    expect(tab.getState()).toEqual({ status: "unknown" });
  });

  it.each([
    ["a student account", 403, "ROLE_NOT_ALLOWED"],
    ["a suspended account", 403, "ACCOUNT_SUSPENDED"],
    ["a deactivated account", 403, "ACCOUNT_DEACTIVATED"],
    ["an unverified account", 403, "EMAIL_NOT_VERIFIED"],
  ])(
    "refuses %s with the same error as a wrong password",
    async (_label, status, code) => {
      backend.refuseLoginWith(apiError(status, code));
      const tab = createTab(backend);
      const error = await tab
        .signIn(ADMIN_EMAIL, ADMIN_PASSWORD)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AuthError);
      expect((error as AuthError).kind).toBe("credentials");
      expect(signInErrorMessage((error as AuthError).kind)).toBe(
        SIGN_IN_FAILED,
      );
      expect(tab.getState().status).toBe("unknown");
    },
  );

  it.each([
    ["an unknown email", 401, "INVALID_CREDENTIALS", "credentials"],
    ["a validation error", 400, "VALIDATION", "invalid-request"],
    ["the rate limit", 429, "RATE_LIMITED", "rate-limited"],
    ["a server error", 500, "INTERNAL", "server"],
    ["a refused dashboard address", 403, "ORIGIN_NOT_ALLOWED", "origin"],
    ["a missing dashboard header", 403, "WEB_HEADER_REQUIRED", "origin"],
  ])("maps %s to its own error kind", async (_label, status, code, kind) => {
    backend.failNext("/auth/web/login", () => apiError(status, code));
    const tab = createTab(backend);
    expect(await kindOf(tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toBe(kind);
  });

  it("reports a network failure as such", async () => {
    backend.failNext("/auth/web/login", "network");
    const tab = createTab(backend);
    expect(await kindOf(tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toBe(
      "network",
    );
  });

  it("treats a login answer without a valid session as unexpected", async () => {
    backend.failNext("/auth/web/login", () => json(200, { user: {} }));
    const tab = createTab(backend);
    expect(await kindOf(tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD))).toBe(
      "unexpected",
    );
    expect(tab.getState().status).toBe("unknown");
  });
});

describe("restoring a session on page load", () => {
  it("gets an access token from the cookie and the administrator from /auth/me", async () => {
    backend.startSession();
    const tab = createTab(backend);
    await tab.restore();

    expect(tab.getState()).toMatchObject({
      status: "signed-in",
      user: { email: ADMIN_EMAIL, displayName: "Ada A." },
    });
    const [refresh] = backend.callsTo("/auth/web/refresh");
    expect(refresh.init.credentials).toBe("include");
    expect(refresh.init.body).toBeUndefined();
    expect(headersOf(refresh.init).get("X-SkillSphere-Web")).toBe("1");

    const [me] = backend.callsTo("/auth/me");
    expect(headersOf(me.init).get("Authorization")).toMatch(/^Bearer access-/);
    // Ordinary API calls never carry cookies.
    expect(me.init.credentials).toBe("omit");
    expect(headersOf(me.init).has("X-SkillSphere-Web")).toBe(false);
  });

  it("without a valid cookie ends signed out, with no 'expired' notice", async () => {
    const tab = createTab(backend);
    await tab.restore();
    expect(tab.getState()).toEqual({ status: "signed-out", reason: "none" });
  });

  it.each([
    ["network", "network" as const],
    ["server", () => apiError(503, "UNAVAILABLE")],
    ["rate-limited", () => apiError(429, "RATE_LIMITED")],
    ["origin", () => apiError(403, "ORIGIN_NOT_ALLOWED")],
  ])(
    "a temporary %s problem is not treated as an ended session",
    async (problem, override) => {
      backend.startSession();
      backend.failNext("/auth/web/refresh", override);
      const tab = createTab(backend);
      await tab.restore();
      expect(tab.getState()).toEqual({ status: "unavailable", problem });
      expect(backend.cookie).not.toBeNull();

      // Trying again once the problem is gone works.
      await tab.restore();
      expect(tab.getState().status).toBe("signed-in");
    },
  );

  it("signs out when /auth/me says the account is no longer an administrator", async () => {
    backend.startSession();
    backend.setUser({
      id: "u2",
      email: "student@northbridge.example",
      role: "STUDENT",
      profile: null,
    });
    const tab = createTab(backend);
    await tab.restore();
    expect(tab.getState().status).toBe("signed-out");
    expect(backend.callsTo("/auth/web/logout")).toHaveLength(1);
  });
});

describe("one refresh at a time", () => {
  it("many API calls with an expired token send exactly one refresh", async () => {
    backend.startSession();
    const tab = createTab(backend);
    await tab.restore();
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);

    // The access token (10 minutes) has run out; the timer didn't fire.
    vi.setSystemTime(Date.now() + 11 * MINUTE);
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => tab.apiFetch("/admin/anything")),
    );
    expect(responses.every((response) => response.ok)).toBe(true);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(2);
  });

  it("in a browser without Web Locks, one tab still sends only one refresh at a time", async () => {
    backend.startSession();
    const tab = createTab(backend, { locks: NO_LOCKS });
    await tab.restore();

    vi.setSystemTime(Date.now() + 11 * MINUTE);
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => tab.apiFetch("/admin/anything")),
    );
    expect(responses.every((response) => response.ok)).toBe(true);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(2);
    expect(tab.getState().status).toBe("signed-in");
  });

  it("two tabs refreshing at once send one refresh; the other tab uses the shared token", async () => {
    backend.startSession();
    const locks = createLocks();
    const hub = createHub();
    const tabA = createTab(backend, { locks, hub });
    const tabB = createTab(backend, { locks, hub });

    await Promise.all([tabA.restore(), tabB.restore()]);

    expect(tabA.getState().status).toBe("signed-in");
    expect(tabB.getState().status).toBe("signed-in");
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
  });

  it("if the shared token arrives late, the second tab refreshes with the new cookie (no re-use)", async () => {
    backend.startSession();
    const locks = createLocks();
    const hub = createHub(1_000); // messages arrive a second later
    const tabA = createTab(backend, { locks, hub });
    const tabB = createTab(backend, { locks, hub });

    await Promise.all([tabA.restore(), tabB.restore()]);

    expect(tabA.getState().status).toBe("signed-in");
    expect(tabB.getState().status).toBe("signed-in");
    const refreshes = backend.callsTo("/auth/web/refresh");
    expect(refreshes).toHaveLength(2);
    expect(backend.cookie).not.toBeNull();
  });

  it("without the cross-tab lock, two tabs would trip the re-use protection (why the lock exists)", async () => {
    backend.startSession();
    const tabA = createTab(backend); // each tab its own lock = no coordination
    const tabB = createTab(backend);

    await Promise.all([tabA.restore(), tabB.restore()]);

    const states = [tabA.getState().status, tabB.getState().status];
    expect(states).toContain("signed-out");
    expect(backend.cookie).toBeNull();
  });
});

describe("expiry and refresh during a session", () => {
  async function signedInTab(extra: Parameters<typeof createTab>[1] = {}) {
    const tab = createTab(backend, extra);
    await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    return tab;
  }

  it("refreshes about a minute before the access token expires", async () => {
    await signedInTab();
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(9 * MINUTE + 1_000);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
  });

  it("retries a refresh that failed for a temporary reason", async () => {
    const tab = await signedInTab();
    backend.failNext("/auth/web/refresh", "network");
    await vi.advanceTimersByTimeAsync(9 * MINUTE + 1_000);
    expect(tab.getState().status).toBe("signed-in");
    await vi.advanceTimersByTimeAsync(31_000);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(2);
    expect(tab.getState().status).toBe("signed-in");
  });

  it("refreshes before a call when the token expires within a minute", async () => {
    const tab = await signedInTab({ timers: false });
    vi.setSystemTime(Date.now() + 9 * MINUTE + 30_000); // 30 s left
    const response = await tab.apiFetch("/admin/anything");
    expect(response.status).toBe(200);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
  });

  it("repeats a call once when the API says the token expired (clock differences)", async () => {
    const tab = await signedInTab({ timers: false });
    backend.failNext("/admin/anything", () =>
      apiError(401, "ACCESS_TOKEN_EXPIRED"),
    );
    const response = await tab.apiFetch("/admin/anything");
    expect(response.status).toBe(200);
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
    expect(backend.callsTo("/admin/anything")).toHaveLength(2);
  });

  it("a session ended on the server (SESSION_REVOKED) signs out without a refresh", async () => {
    const tab = await signedInTab({ timers: false });
    backend.endSessionOnServer();
    expect(await kindOf(tab.apiFetch("/admin/anything"))).toBe("session-ended");
    expect(tab.getState()).toEqual({ status: "signed-out", reason: "expired" });
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(0);
  });

  it("refresh-token re-use signs out this tab and the other tabs", async () => {
    const hub = createHub();
    const locks = createLocks();
    const tabA = await signedInTab({ hub, locks, timers: false });
    const tabB = createTab(backend, { hub, locks, timers: false });
    await tabB.restore();
    backend.failNext("/auth/web/refresh", () =>
      apiError(401, "REFRESH_TOKEN_REUSED"),
    );
    vi.setSystemTime(Date.now() + 11 * MINUTE);

    expect(await kindOf(tabA.apiFetch("/admin/anything"))).toBe(
      "session-ended",
    );
    await Promise.resolve();
    expect(tabA.getState()).toEqual({
      status: "signed-out",
      reason: "expired",
    });
    expect(tabB.getState().status).toBe("signed-out");
  });

  it("losing the administrator role (403 ROLE_NOT_ALLOWED) ends the session", async () => {
    const tab = await signedInTab({ timers: false });
    backend.failNext("/admin/anything", () =>
      apiError(403, "ROLE_NOT_ALLOWED"),
    );
    expect(await kindOf(tab.apiFetch("/admin/anything"))).toBe("session-ended");
    expect(tab.getState().status).toBe("signed-out");
    expect(backend.callsTo("/auth/web/logout")).toHaveLength(1);
  });

  it("ends the session at the 8-hour end", async () => {
    const tab = await signedInTab();
    await vi.advanceTimersByTimeAsync(8 * 60 * MINUTE);
    expect(tab.getState()).toEqual({ status: "signed-out", reason: "expired" });
  });

  it("doesn't keep refreshing with the session's last, short token", async () => {
    backend.startSession(0.5 / 60); // 30 seconds left
    const tab = createTab(backend);
    await tab.restore();
    expect(tab.getState().status).toBe("signed-in");
    await tab.apiFetch("/admin/anything");
    await tab.apiFetch("/admin/anything");
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(tab.getState()).toEqual({ status: "signed-out", reason: "expired" });
    expect(backend.callsTo("/auth/web/refresh")).toHaveLength(1);
  });
});

describe("sign out", () => {
  it("ends the session on the server, clears memory and signs out other tabs", async () => {
    const hub = createHub();
    const locks = createLocks();
    const tabA = createTab(backend, { hub, locks, timers: false });
    const tabB = createTab(backend, { hub, locks, timers: false });
    await tabA.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    await tabB.restore();

    expect(await tabA.signOut()).toEqual({ serverConfirmed: true });
    await Promise.resolve();

    const [logout] = backend.callsTo("/auth/web/logout");
    expect(logout.init.credentials).toBe("include");
    expect(headersOf(logout.init).get("X-SkillSphere-Web")).toBe("1");
    expect(backend.cookie).toBeNull();
    expect(tabA.getState()).toEqual({
      status: "signed-out",
      reason: "signed-out",
    });
    expect(tabB.getState()).toEqual({
      status: "signed-out",
      reason: "signed-out",
    });
    // The old access token is gone from memory: a call needs a new sign-in.
    expect(await kindOf(tabA.apiFetch("/admin/anything"))).toBe(
      "session-ended",
    );
  });

  it("says so when the server couldn't be reached", async () => {
    const tab = createTab(backend, { timers: false });
    await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    backend.failNext("/auth/web/logout", "network");
    expect(await tab.signOut()).toEqual({ serverConfirmed: false });
    expect(tab.getState()).toEqual({
      status: "signed-out",
      reason: "signout-incomplete",
    });
  });

  it("a signed-out tab ignores a token shared by another tab", async () => {
    const hub = createHub();
    const locks = createLocks();
    const tabA = createTab(backend, { hub, locks, timers: false });
    const tabB = createTab(backend, { hub, locks, timers: false });
    await tabA.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    await tabA.signOut();
    await tabA.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    await Promise.resolve();
    expect(tabB.getState().status).toBe("signed-out");
  });
});

describe("tokens stay in memory", () => {
  it("never writes tokens to web storage, cookies or the URL", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const tab = createTab(backend, { timers: false });
    await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    await tab.apiFetch("/auth/me");

    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    expect(window.location.href).not.toMatch(/access-|refresh-cookie/);
  });

  it("never logs tokens or passwords", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        logged.push(...args);
      });
    }
    const tab = createTab(backend, { timers: false });
    await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    backend.failNext("/auth/web/refresh", "network");
    await tab.apiFetch("/auth/me");
    await tab.signOut();
    expect(JSON.stringify(logged)).not.toMatch(
      /access-|refresh-cookie|correct-horse/,
    );
  });

  it("errors carry no token, password or server message", async () => {
    const tab = createTab(backend);
    const error = (await tab
      .signIn(ADMIN_EMAIL, "wrong-password-123")
      .catch((caught: unknown) => caught)) as AuthError;
    expect(error.message).not.toMatch(/wrong-password|Server message/);
    expect(JSON.stringify(error)).not.toMatch(/wrong-password|Server message/);
  });

  it("sends the token only to the API itself", async () => {
    const tab = createTab(backend, { timers: false });
    await tab.signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    const before = backend.calls.length;
    for (const path of ["//evil.test/x", "https://evil.test/x", "auth/me"]) {
      expect(await kindOf(tab.apiFetch(path))).toBe("invalid-request");
    }
    expect(backend.calls.length).toBe(before);
    expect(API).toMatch(/^http:\/\/api\.test/);
  });
});
