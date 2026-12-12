/**
 * Where the SkillSphere API lives. `NEXT_PUBLIC_API_BASE_URL` is read when the
 * app is built (Next.js inlines NEXT_PUBLIC_ values), so set it before
 * `npm run build`. Default: the local backend.
 */
export const DEFAULT_API_BASE_URL = "http://localhost:3000/api/v1";

/** Checks and normalises an API base URL: http(s), no query, hash or credentials, no trailing slash. */
export function parseApiBaseUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim() || DEFAULT_API_BASE_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("NEXT_PUBLIC_API_BASE_URL is not a valid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("NEXT_PUBLIC_API_BASE_URL must use http or https.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      "NEXT_PUBLIC_API_BASE_URL must not contain credentials, a query or a hash.",
    );
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

export const API_BASE_URL = parseApiBaseUrl(
  process.env.NEXT_PUBLIC_API_BASE_URL,
);

/** The API's origin (scheme, host, port), e.g. for the CSP `connect-src`. */
export const API_ORIGIN = new URL(API_BASE_URL).origin;
