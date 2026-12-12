"use client";

import { useEffect } from "react";

declare global {
  /**
   * Read by `get-nonce` (inside `react-style-singleton`, used by the Radix
   * dialogs' scroll lock) to put a nonce on the <style> element it inserts.
   */
  var __webpack_nonce__: string | undefined;
}

/** What createNonce() in src/lib/security/csp.ts makes: base64 only. */
const NONCE_FORMAT = /^[A-Za-z0-9+/]{16,}={0,2}$/;

/**
 * Copies this page's CSP nonce, which Next.js already put on its own
 * scripts, to where the dialog's style library looks for it, so the
 * scroll-lock <style> it adds is allowed by the existing CSP. Nothing about
 * the policy changes: the value is the document's own nonce, readable by any
 * script on the page already. Returns the nonce, or undefined if none.
 */
export function shareStyleNonce(doc: Document = document): string | undefined {
  const script = doc.querySelector<HTMLScriptElement>("script[nonce]");
  // Browsers hide the attribute once the page has loaded; the property keeps it.
  const nonce = script?.nonce || script?.getAttribute("nonce") || "";
  if (!NONCE_FORMAT.test(nonce)) return undefined;
  globalThis.__webpack_nonce__ = nonce;
  return nonce;
}

// As early as possible in the browser: when this module loads, before any
// dialog can open.
if (typeof document !== "undefined") shareStyleNonce();

/** Mounted once in the root layout; renders nothing. */
export function StyleNonce() {
  useEffect(() => {
    // Again after hydration, in case the module ran before the scripts existed.
    if (!globalThis.__webpack_nonce__) shareStyleNonce();
  }, []);
  return null;
}
