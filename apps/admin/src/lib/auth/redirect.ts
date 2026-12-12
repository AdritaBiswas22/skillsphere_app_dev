/**
 * Where the login page may send an administrator afterwards. Only these exact
 * dashboard paths, and a dispute page whose last part is a session id
 * (UUID), are accepted, so a crafted link such as
 * `/login?next=https://evil.test` or `?next=//evil.test` can never redirect
 * to another site (open redirect). Anything else goes to the overview.
 */
export const DASHBOARD_PATHS = ["/", "/disputes"] as const;

const DISPUTE_PAGE =
  /^\/disputes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function safeNextPath(raw: string | null | undefined): string {
  const path = raw ?? "";
  if ((DASHBOARD_PATHS as readonly string[]).includes(path)) return path;
  return DISPUTE_PAGE.test(path) ? path : "/";
}

/** Why the login page is shown; controls the notice above the form. */
export const LOGIN_REASONS = [
  "expired",
  "signed-out",
  "signout-incomplete",
] as const;

export type LoginReason = (typeof LOGIN_REASONS)[number];

export function parseLoginReason(
  raw: string | null | undefined,
): LoginReason | null {
  return (LOGIN_REASONS as readonly string[]).includes(raw ?? "")
    ? (raw as LoginReason)
    : null;
}

/** The login URL for a protected page. The token never goes in a URL; only a path and a reason. */
export function loginHref(
  next: string | null,
  reason: LoginReason | null,
): string {
  const params = new URLSearchParams();
  const path = safeNextPath(next);
  if (path !== "/") params.set("next", path);
  if (reason) params.set("reason", reason);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}
