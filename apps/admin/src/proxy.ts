import { type NextRequest, NextResponse } from "next/server";
import { API_ORIGIN } from "@/lib/config";
import { buildCsp, createNonce } from "@/lib/security/csp";

/**
 * Runs before every page: a fresh CSP nonce per request. Next.js reads the
 * policy from the request headers and puts the nonce on its scripts.
 */
export function proxy(request: NextRequest) {
  const csp = buildCsp({
    nonce: createNonce(),
    apiOrigin: API_ORIGIN,
    dev: process.env.NODE_ENV === "development",
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  // Dashboard pages are never stored by the browser or a proxy cache.
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the build's static files or the icon.
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
