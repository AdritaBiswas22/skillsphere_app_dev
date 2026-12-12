/**
 * Settings for the same-origin API route (`src/app/api/v1`), used only when
 * the dashboard is hosted on another site than the backend (Vercel + Render).
 * `API_PROXY_TARGET` is the backend's origin. It is read on the server only:
 * no NEXT_PUBLIC_ prefix, so it never reaches the browser's code.
 *
 * Locally it stays empty: the browser talks to the backend directly, as before.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const API_PATH = "/api/v1";

const isLocal = (url: URL): boolean => LOCAL_HOSTS.has(url.hostname);

/** The backend origin, or null when forwarding is switched off. Messages never contain the value. */
export function parseProxyTarget(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("API_PROXY_TARGET is not a valid URL.");
  }
  // Administrators' passwords and cookies pass here: HTTPS, except on this computer.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url)))
    throw new Error("API_PROXY_TARGET must use https.");
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "API_PROXY_TARGET must be an origin only, such as https://api.example.edu.",
    );
  }
  return url.origin;
}

/**
 * Stops a hosted build (Vercel sets VERCEL=1) that would not work or would
 * point the browser at localhost. Local builds are not affected.
 */
export function checkHostedConfig(
  env: Readonly<Record<string, string | undefined>>,
): void {
  if (!env.VERCEL) return;
  const target = parseProxyTarget(env.API_PROXY_TARGET);
  if (!target || isLocal(new URL(target))) {
    throw new Error("Set API_PROXY_TARGET to the online backend's origin.");
  }
  const raw = (env.NEXT_PUBLIC_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const base = URL.canParse(raw) ? new URL(raw) : null;
  if (
    !base ||
    base.protocol !== "https:" ||
    isLocal(base) ||
    base.pathname !== API_PATH ||
    base.origin === target
  ) {
    throw new Error(
      `Set NEXT_PUBLIC_API_BASE_URL to this dashboard's own https address followed by ${API_PATH}.`,
    );
  }
}
