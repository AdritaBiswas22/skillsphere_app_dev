/**
 * Forwards the dashboard's API calls to the backend, so the browser sees one
 * site. That keeps the refresh cookie's rules (HttpOnly, Secure,
 * SameSite=Strict, no Domain) exactly as the backend sets them.
 *
 * It is not a general proxy: the backend origin is fixed by the server's
 * configuration, only the routes below are forwarded, and only the listed
 * headers pass. Every decision (Origin, CSRF header, password, role) stays with
 * the backend. Nothing here is logged, stored or retried.
 */

const REFRESH_COOKIE = "__Secure-skillsphere_admin_refresh";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

interface Route {
  method: "GET" | "POST";
  path: RegExp;
  /** Only the three web sign-in routes receive and set the refresh cookie. */
  cookie?: true;
}

/** Everything the dashboard calls. The patterns allow no "%", "..", "//" or other extras. */
const ROUTES: readonly Route[] = [
  {
    method: "POST",
    path: /^\/api\/v1\/auth\/web\/(?:login|refresh|logout)$/,
    cookie: true,
  },
  { method: "GET", path: /^\/api\/v1\/auth\/me$/ },
  { method: "GET", path: /^\/api\/v1\/admin\/disputes$/ },
  {
    method: "GET",
    path: new RegExp(`^/api/v1/admin/disputes/${UUID}$`, "i"),
  },
  {
    method: "POST",
    path: new RegExp(`^/api/v1/admin/disputes/${UUID}/resolve$`, "i"),
  },
];

/** Sent on unchanged. `Origin` and `Sec-Fetch-Site` come from the browser; the backend checks them. */
const REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "origin",
  "sec-fetch-site",
  "user-agent",
  "x-skillsphere-web",
];

/** Sent back besides `Set-Cookie`. CORS headers aren't needed on one origin. */
const RESPONSE_HEADERS = /^(?:www-authenticate|retry-after.*|x-ratelimit-.*)$/;

/** The same limit as the backend's JSON reader. */
export const MAX_BODY_BYTES = 100 * 1024;
/** Long enough for a sleeping free server to wake up; below the route's maxDuration. */
export const BACKEND_TIMEOUT_MS = 55_000;

export interface ForwardOptions {
  /** The backend origin from `parseProxyTarget`; null = forwarding is off. */
  target: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export async function forwardToBackend(
  request: Request,
  options: ForwardOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const route = ROUTES.find(
    ({ method, path }) => method === request.method && path.test(url.pathname),
  );
  if (!options.target || !route) {
    return problem(404, "ROUTE_NOT_FOUND", "Not found.");
  }
  if (new URL(options.target).host === (request.headers.get("host") ?? "")) {
    // Configured to call itself: stop instead of looping.
    return problem(502, "BACKEND_UNAVAILABLE", "The server can't be reached.");
  }

  const body = await readBody(request);
  if (body === "too-large") {
    return problem(413, "BODY_TOO_LARGE", "The request is too large.");
  }

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (route.cookie) {
    const cookie = refreshCookies(request.headers.get("cookie"));
    if (cookie) headers.set("cookie", cookie);
  }

  try {
    const answer = await (options.fetch ?? fetch)(
      `${options.target}${url.pathname}${url.search}`,
      {
        method: request.method,
        headers,
        body,
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs ?? BACKEND_TIMEOUT_MS),
      },
    );
    return await toResponse(answer, route);
  } catch (error) {
    // The error itself may name addresses, so it is neither sent nor logged.
    return error instanceof DOMException && error.name === "TimeoutError"
      ? problem(504, "BACKEND_TIMEOUT", "The server took too long to answer.")
      : problem(502, "BACKEND_UNAVAILABLE", "The server can't be reached.");
  }
}

async function toResponse(answer: Response, route: Route): Promise<Response> {
  const body = await answer.arrayBuffer();
  const type = answer.headers.get("content-type") ?? "";
  const redirect = answer.status >= 300 && answer.status < 400;
  // The API answers with JSON or nothing. A hosting error page or a redirect
  // is never passed on, so it can't run as a page of the dashboard.
  if (redirect || (body.byteLength > 0 && !/^application\/json\b/i.test(type)))
    return problem(502, "BACKEND_UNAVAILABLE", "The server can't be reached.");

  const headers = new Headers({ "Cache-Control": "no-store" });
  answer.headers.forEach((value, name) => {
    if (RESPONSE_HEADERS.test(name)) headers.set(name, value);
  });
  if (route.cookie) {
    for (const cookie of answer.headers.getSetCookie()) {
      // Unchanged, with exactly the attributes the backend chose.
      if (cookie.startsWith(`${REFRESH_COOKIE}=`)) {
        headers.append("Set-Cookie", cookie);
      }
    }
  }
  if (body.byteLength > 0) headers.set("Content-Type", type);
  return new Response(body.byteLength > 0 ? body : null, {
    status: answer.status,
    headers,
  });
}

/** Every copy of the refresh cookie (the backend refuses duplicates) and no other cookie. */
function refreshCookies(header: string | null): string {
  return (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${REFRESH_COOKIE}=`))
    .join("; ");
}

async function readBody(
  request: Request,
): Promise<ArrayBuffer | undefined | "too-large"> {
  if (!request.body) return undefined;
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return "too-large";
  }
  // Counted while reading, because Content-Length can be missing.
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return "too-large";
    }
    chunks.push(value);
  }
  return size > 0 ? new Blob(chunks).arrayBuffer() : undefined;
}

/** An error in the same shape as the API's own. */
function problem(status: number, code: string, message: string): Response {
  return Response.json(
    { statusCode: status, message, code },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
