/**
 * The admin dashboard's sign-in state (decision N, corrections N1-N3).
 *
 * - The refresh token lives only in the API's HttpOnly cookie. This code
 *   never sees it: it only asks the browser to send cookies
 *   (`credentials: "include"`) to the three /auth/web routes.
 * - The access token lives only in this object's memory: never in
 *   localStorage, sessionStorage, cookies, URLs or logs. A page reload loses
 *   it; the cookie then gets a new one.
 * - One refresh at a time: within a tab (one shared promise) and across tabs
 *   (`navigator.locks`). The backend treats a refresh token used twice as
 *   theft and ends the session, so two tabs must never refresh at once.
 * - Tabs share a new access token and sign-outs over a BroadcastChannel
 *   (same origin only, nothing stored).
 */

export const WEB_HEADER = "X-SkillSphere-Web";
export const REFRESH_LOCK = "skillsphere-admin-refresh";
export const AUTH_CHANNEL = "skillsphere-admin-auth";
/** Refresh this long before the access token expires. */
export const REFRESH_MARGIN_MS = 60_000;
/** After a temporary refresh failure, try again this much later. */
export const RETRY_DELAY_MS = 30_000;

export interface AdminUser {
  id: string;
  email: string;
  role: string;
  displayName: string | null;
  fullName: string | null;
}

/**
 * none: never signed in (or no valid cookie on page load). expired: the
 * session ended by itself or was ended by the API. signed-out: the
 * administrator signed out (here or in another tab). signout-incomplete:
 * signed out here, but the API couldn't be reached to end the session.
 */
export type SignedOutReason =
  "none" | "expired" | "signed-out" | "signout-incomplete";

/** A temporary problem: the session may still be valid. */
export type TemporaryProblem = "network" | "server" | "rate-limited";

export type AuthState =
  | { status: "unknown" }
  | { status: "checking" }
  | { status: "signed-in"; user: AdminUser; sessionExpiresAt: number }
  | { status: "signed-out"; reason: SignedOutReason }
  | { status: "unavailable"; problem: TemporaryProblem | "origin" };

export type AuthErrorKind =
  /** Wrong email or password, or the account can't use the dashboard (never says which). */
  | "credentials"
  /** The refresh cookie is missing, used, expired or no longer an admin's. */
  | "session-ended"
  /** The API refused this dashboard's address or header (a configuration problem). */
  | "origin"
  | TemporaryProblem
  | "invalid-request"
  | "unexpected";

/** An error from this module. Holds no server message, token or password. */
export class AuthError extends Error {
  constructor(
    readonly kind: AuthErrorKind,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(`Admin sign-in request failed (${kind}).`);
    this.name = "AuthError";
  }
}

export interface AuthClientDeps {
  apiBaseUrl: string;
  fetch: typeof fetch;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** Runs `fn` while holding a lock shared by all tabs (navigator.locks), or just runs it. */
  withLock: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  /** A same-origin message channel between tabs, or null if unavailable. */
  openChannel: (name: string) => ChannelLike | null;
}

export interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent) => void,
  ): void;
  close(): void;
}

type ChannelMessage =
  | {
      type: "session";
      accessToken: string;
      accessTokenExpiresAt: number;
      sessionExpiresAt: number;
    }
  | { type: "signed-out" };

interface SessionBody {
  accessToken: string;
  accessTokenExpiresIn: number;
  sessionExpiresAt: string;
}

const SESSION_ENDED_CODES = new Set([
  "INVALID_REFRESH_TOKEN",
  "REFRESH_TOKEN_REUSED",
  "ROLE_NOT_ALLOWED",
]);
const ORIGIN_CODES = new Set(["ORIGIN_NOT_ALLOWED", "WEB_HEADER_REQUIRED"]);
/** What the API answers to a wrong password or an account that can't sign in here. */
const CREDENTIAL_CODES = new Set([
  "INVALID_CREDENTIALS",
  "ROLE_NOT_ALLOWED",
  "EMAIL_NOT_VERIFIED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_DEACTIVATED",
]);

async function readCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "code" in body) {
      const { code } = body as { code: unknown };
      return typeof code === "string" ? code : undefined;
    }
  } catch {
    // Not JSON: no code.
  }
  return undefined;
}

function isSessionBody(value: unknown): value is SessionBody {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return (
    typeof body.accessToken === "string" &&
    body.accessToken.length > 0 &&
    typeof body.accessTokenExpiresIn === "number" &&
    body.accessTokenExpiresIn > 0 &&
    typeof body.sessionExpiresAt === "string" &&
    !Number.isNaN(Date.parse(body.sessionExpiresAt))
  );
}

/** Only the fields the dashboard shows; the rest of the API's user is dropped. */
export function toAdminUser(value: unknown): AdminUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  if (typeof user.id !== "string" || typeof user.email !== "string") {
    return null;
  }
  const profile =
    user.profile && typeof user.profile === "object"
      ? (user.profile as Record<string, unknown>)
      : null;
  const text = (field: unknown) =>
    typeof field === "string" && field.trim() ? field : null;
  return {
    id: user.id,
    email: user.email,
    role: typeof user.role === "string" ? user.role : "",
    displayName: text(profile?.displayName),
    fullName: text(profile?.fullName),
  };
}

function temporaryKind(status: number): AuthErrorKind {
  if (status === 429) return "rate-limited";
  if (status >= 500) return "server";
  return "unexpected";
}

export function createAuthClient(deps: AuthClientDeps) {
  // ---- memory only ---------------------------------------------------------
  let accessToken: string | null = null;
  let accessTokenExpiresAt = 0;
  let sessionExpiresAt = 0;
  let user: AdminUser | null = null;
  let state: AuthState = { status: "unknown" };
  let refreshInFlight: Promise<void> | null = null;
  let refreshTimer: unknown = null;
  let sessionTimer: unknown = null;
  const listeners = new Set<() => void>();
  const channel = deps.openChannel(AUTH_CHANNEL);

  const webUrl = (route: "login" | "refresh" | "logout") =>
    `${deps.apiBaseUrl}/auth/web/${route}`;

  function setState(next: AuthState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function clearTimers() {
    if (refreshTimer !== null) deps.clearTimeout(refreshTimer);
    if (sessionTimer !== null) deps.clearTimeout(sessionTimer);
    refreshTimer = null;
    sessionTimer = null;
  }

  /** The session's last access token: it runs (almost) until the 8-hour end, and no refresh can extend it. */
  function isLastToken() {
    return sessionExpiresAt - accessTokenExpiresAt < REFRESH_MARGIN_MS;
  }

  function hasFreshToken() {
    const now = deps.now();
    const margin = isLastToken() ? 5_000 : REFRESH_MARGIN_MS;
    return (
      accessToken !== null &&
      accessTokenExpiresAt - now > margin &&
      sessionExpiresAt > now
    );
  }

  /** Forget everything in memory. `broadcast`: tell the other tabs too. */
  function endSession(reason: SignedOutReason, broadcast: boolean) {
    accessToken = null;
    accessTokenExpiresAt = 0;
    sessionExpiresAt = 0;
    user = null;
    clearTimers();
    if (broadcast) post({ type: "signed-out" });
    setState({ status: "signed-out", reason });
  }

  function post(message: ChannelMessage) {
    try {
      channel?.postMessage(message);
    } catch {
      // A closed channel only means other tabs aren't told.
    }
  }

  function scheduleTimers() {
    clearTimers();
    const now = deps.now();
    const refreshIn = Math.max(
      5_000,
      accessTokenExpiresAt - now - REFRESH_MARGIN_MS,
    );
    // The last token can't be renewed; the session timer below ends it.
    if (!isLastToken() && now + refreshIn < sessionExpiresAt) {
      refreshTimer = deps.setTimeout(() => {
        refreshTimer = null;
        refreshAccessToken(accessToken).catch((error: unknown) => {
          if (
            error instanceof AuthError &&
            (error.kind === "network" ||
              error.kind === "server" ||
              error.kind === "rate-limited")
          ) {
            refreshTimer = deps.setTimeout(() => {
              refreshTimer = null;
              void refreshAccessToken(accessToken).catch(() => undefined);
            }, RETRY_DELAY_MS);
          }
        });
      }, refreshIn);
    }
    sessionTimer = deps.setTimeout(
      () => {
        sessionTimer = null;
        endSession("expired", false);
      },
      Math.max(0, sessionExpiresAt - now),
    );
  }

  function adopt(token: string, tokenExpiresAt: number, endsAt: number) {
    accessToken = token;
    accessTokenExpiresAt = Math.min(tokenExpiresAt, endsAt);
    sessionExpiresAt = endsAt;
    scheduleTimers();
  }

  function adoptBody(body: SessionBody) {
    const now = deps.now();
    adopt(
      body.accessToken,
      now + body.accessTokenExpiresIn * 1000,
      Date.parse(body.sessionExpiresAt),
    );
    post({
      type: "session",
      accessToken: body.accessToken,
      accessTokenExpiresAt,
      sessionExpiresAt,
    });
  }

  channel?.addEventListener("message", (event) => {
    const message = event.data as Partial<ChannelMessage> | null;
    if (!message || typeof message !== "object") return;
    if (message.type === "signed-out") {
      if (state.status !== "signed-out") endSession("signed-out", false);
      return;
    }
    if (
      message.type === "session" &&
      // A signed-out tab stays signed out until someone signs in there.
      state.status !== "signed-out" &&
      typeof message.accessToken === "string" &&
      typeof message.accessTokenExpiresAt === "number" &&
      typeof message.sessionExpiresAt === "number" &&
      message.accessTokenExpiresAt > accessTokenExpiresAt
    ) {
      adopt(
        message.accessToken,
        message.accessTokenExpiresAt,
        message.sessionExpiresAt,
      );
      // A tab stuck on a temporary problem can now restore with this token.
      if (state.status === "unavailable") setState({ status: "unknown" });
    }
  });

  /** POST to one of the three /auth/web routes, with the cookie and the dashboard header. */
  async function webAuthFetch(
    route: "login" | "refresh" | "logout",
    body?: unknown,
  ): Promise<Response> {
    const headers: Record<string, string> = { [WEB_HEADER]: "1" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      return await deps.fetch(webUrl(route), {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new AuthError("network");
    }
  }

  /**
   * Get a new access token from the refresh cookie. `staleToken` is the token
   * the caller wants replaced: if another tab already replaced it while this
   * tab waited for the lock, nothing is sent (the cookie is used only once).
   */
  function refreshAccessToken(staleToken: string | null): Promise<void> {
    refreshInFlight ??= deps
      .withLock(REFRESH_LOCK, async () => {
        if (accessToken !== staleToken && hasFreshToken()) return;
        const response = await webAuthFetch("refresh");
        if (response.ok) {
          const body: unknown = await response.json().catch(() => null);
          if (!isSessionBody(body)) throw new AuthError("unexpected", 200);
          adoptBody(body);
          return;
        }
        const code = await readCode(response);
        if (
          response.status === 401 ||
          (response.status === 403 && code && SESSION_ENDED_CODES.has(code))
        ) {
          endSession(state.status === "signed-in" ? "expired" : "none", true);
          throw new AuthError("session-ended", response.status, code);
        }
        if (response.status === 403 && code && ORIGIN_CODES.has(code)) {
          throw new AuthError("origin", 403, code);
        }
        throw new AuthError(
          temporaryKind(response.status),
          response.status,
          code,
        );
      })
      .finally(() => {
        refreshInFlight = null;
      });
    return refreshInFlight;
  }

  async function validAccessToken(): Promise<string> {
    if (!hasFreshToken()) await refreshAccessToken(accessToken);
    if (!accessToken) throw new AuthError("session-ended");
    return accessToken;
  }

  /** Raw call to an API path with the access token; no retry. Never sends cookies. */
  async function sendWithToken(
    url: string,
    init: RequestInit,
    token: string,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    try {
      return await deps.fetch(url, {
        ...init,
        headers,
        credentials: "omit",
        cache: "no-store",
      });
    } catch {
      throw new AuthError("network");
    }
  }

  function apiUrl(path: string): string {
    if (!path.startsWith("/") || path.startsWith("//")) {
      throw new AuthError("invalid-request");
    }
    const url = new URL(`${deps.apiBaseUrl}${path}`);
    // The token only ever goes to the API itself.
    if (url.origin !== new URL(deps.apiBaseUrl).origin) {
      throw new AuthError("invalid-request");
    }
    return url.toString();
  }

  /**
   * Call the API as the signed-in administrator, e.g. `apiFetch("/auth/me")`.
   * Refreshes first when the token is about to expire, and once more after
   * `401 ACCESS_TOKEN_EXPIRED`. A session the API has ended signs out here.
   */
  async function apiFetch(
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const url = apiUrl(path);
    let token = await validAccessToken();
    let response = await sendWithToken(url, init, token);
    if (response.status === 401) {
      const code = await readCode(response.clone());
      if (code !== "SESSION_REVOKED") {
        await refreshAccessToken(token);
        token = await validAccessToken();
        response = await sendWithToken(url, init, token);
      }
    }
    if (response.status === 401) {
      endSession("expired", true);
      throw new AuthError("session-ended", 401);
    }
    if (
      response.status === 403 &&
      (await readCode(response.clone())) === "ROLE_NOT_ALLOWED"
    ) {
      // No longer an administrator: end the web session on the server too.
      await webAuthFetch("logout").catch(() => undefined);
      endSession("expired", true);
      throw new AuthError("session-ended", 403, "ROLE_NOT_ALLOWED");
    }
    return response;
  }

  async function loadUser(): Promise<AdminUser> {
    const response = await apiFetch("/auth/me");
    if (!response.ok) {
      throw new AuthError(temporaryKind(response.status), response.status);
    }
    const loaded = toAdminUser(await response.json().catch(() => null));
    if (!loaded) throw new AuthError("unexpected", response.status);
    if (loaded.role !== "ADMIN") {
      await webAuthFetch("logout").catch(() => undefined);
      endSession("expired", true);
      throw new AuthError("session-ended");
    }
    return loaded;
  }

  function signedIn(admin: AdminUser) {
    user = admin;
    setState({ status: "signed-in", user: admin, sessionExpiresAt });
  }

  return {
    getState: (): AuthState => state,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Sign in with email and password. Errors never say which check failed. */
    async signIn(email: string, password: string): Promise<AdminUser> {
      const response = await webAuthFetch("login", { email, password });
      if (response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const admin =
          body && typeof body === "object"
            ? toAdminUser((body as { user?: unknown }).user)
            : null;
        if (!isSessionBody(body) || !admin) {
          throw new AuthError("unexpected", response.status);
        }
        adoptBody(body);
        signedIn(admin);
        return admin;
      }
      const code = await readCode(response);
      if (response.status === 403 && code && ORIGIN_CODES.has(code)) {
        throw new AuthError("origin", 403, code);
      }
      if (
        response.status === 401 ||
        (response.status === 403 && code && CREDENTIAL_CODES.has(code))
      ) {
        throw new AuthError("credentials", response.status);
      }
      if (response.status === 400) {
        throw new AuthError("invalid-request", 400);
      }
      throw new AuthError(temporaryKind(response.status), response.status);
    },

    /**
     * On page load: get an access token from the cookie (or the token another
     * tab shared) and the administrator's details. Ends in "signed-in",
     * "signed-out" or, for a temporary problem, "unavailable".
     */
    async restore(): Promise<void> {
      if (state.status === "checking") return;
      if (state.status === "signed-in" && hasFreshToken()) return;
      setState({ status: "checking" });
      try {
        signedIn(user && hasFreshToken() ? user : await loadUser());
      } catch (error) {
        if (error instanceof AuthError && error.kind === "session-ended") {
          if (state.status !== "signed-out") endSession("none", false);
          return;
        }
        const problem =
          error instanceof AuthError &&
          (error.kind === "network" ||
            error.kind === "server" ||
            error.kind === "rate-limited" ||
            error.kind === "origin")
            ? error.kind
            : "server";
        setState({ status: "unavailable", problem });
      }
    },

    apiFetch,

    /**
     * End the session on the server and in every tab. `serverConfirmed` is
     * false when the API couldn't be reached: the cookie's session may then
     * still be active.
     */
    async signOut(): Promise<{ serverConfirmed: boolean }> {
      let serverConfirmed = false;
      try {
        serverConfirmed = await deps.withLock(REFRESH_LOCK, async () => {
          const response = await webAuthFetch("logout");
          return response.status === 204;
        });
      } catch {
        serverConfirmed = false;
      }
      endSession(serverConfirmed ? "signed-out" : "signout-incomplete", true);
      return { serverConfirmed };
    },
  };
}

export type AuthClient = ReturnType<typeof createAuthClient>;
