/**
 * The dashboard's Content Security Policy (decision N5). Scripts run only
 * with this request's nonce (Next.js adds it to its own scripts); the page
 * may only talk to itself and the SkillSphere API; no frames, plugins or
 * <base> tricks. In development React needs eval for debugging, and the dev
 * server injects styles, so two relaxations apply there only.
 */
export function buildCsp(options: {
  nonce: string;
  apiOrigin: string;
  dev: boolean;
}): string {
  const { nonce, apiOrigin, dev } = options;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", dev ? "'unsafe-inline'" : `'nonce-${nonce}'`],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", apiOrigin],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "frame-src": ["'none'"],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/** 128 random bits, base64: unguessable and new for every page request. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
