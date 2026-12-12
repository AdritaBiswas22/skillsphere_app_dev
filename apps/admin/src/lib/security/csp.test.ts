import { describe, expect, it } from "vitest";
import { buildCsp, createNonce } from "./csp";

const API_ORIGIN = "https://api.example.edu";

function directives(csp: string) {
  return Object.fromEntries(
    csp.split("; ").map((part) => {
      const [name, ...values] = part.split(" ");
      return [name, values];
    }),
  );
}

describe("Content Security Policy", () => {
  it("in production allows scripts and styles only with the nonce", () => {
    const csp = buildCsp({
      nonce: "abc123",
      apiOrigin: API_ORIGIN,
      dev: false,
    });
    const d = directives(csp);
    expect(d["script-src"]).toEqual([
      "'self'",
      "'nonce-abc123'",
      "'strict-dynamic'",
    ]);
    expect(d["style-src"]).toEqual(["'self'", "'nonce-abc123'"]);
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  });

  it("connects only to itself and the API", () => {
    const d = directives(
      buildCsp({ nonce: "n", apiOrigin: API_ORIGIN, dev: false }),
    );
    expect(d["connect-src"]).toEqual(["'self'", API_ORIGIN]);
  });

  it("forbids framing, plugins, <base> and foreign form targets", () => {
    const d = directives(
      buildCsp({ nonce: "n", apiOrigin: API_ORIGIN, dev: false }),
    );
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'none'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
    expect(d["default-src"]).toEqual(["'self'"]);
  });

  it("relaxes only eval and inline styles, and only in development", () => {
    const d = directives(
      buildCsp({ nonce: "n", apiOrigin: API_ORIGIN, dev: true }),
    );
    expect(d["script-src"]).toContain("'unsafe-eval'");
    expect(d["style-src"]).toContain("'unsafe-inline'");
    expect(d["script-src"]).not.toContain("'unsafe-inline'");
  });

  it("makes a new 128-bit nonce each time", () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
  });
});
