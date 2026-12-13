import { describe, expect, it } from "vitest";
import { checkHostedConfig, parseProxyTarget } from "./config";

describe("parseProxyTarget", () => {
  it("is off when empty (local development)", () => {
    expect(parseProxyTarget(undefined)).toBeNull();
    expect(parseProxyTarget("  ")).toBeNull();
  });

  it("accepts an https origin, and http only on this computer", () => {
    expect(parseProxyTarget(" https://api.example.edu/ ")).toBe(
      "https://api.example.edu",
    );
    expect(parseProxyTarget("http://localhost:3000")).toBe(
      "http://localhost:3000",
    );
    expect(parseProxyTarget("http://127.0.0.1:3000")).toBe(
      "http://127.0.0.1:3000",
    );
  });

  it.each([
    "api.example.edu",
    "http://api.example.edu",
    "http://localhost.evil.test",
    "ftp://api.example.edu",
    "file:///etc/passwd",
    "https://user:hunter2@api.example.edu",
    "https://api.example.edu/api/v1",
    "https://api.example.edu/?next=x",
    "https://api.example.edu/#x",
  ])("refuses %s without repeating it", (raw) => {
    expect(() => parseProxyTarget(raw)).toThrow(/^API_PROXY_TARGET /);
    expect(() => parseProxyTarget(raw)).not.toThrow(/hunter2|evil|passwd/);
  });
});

describe("checkHostedConfig", () => {
  const good = {
    VERCEL: "1",
    API_PROXY_TARGET: "https://api.example.edu",
    NEXT_PUBLIC_API_BASE_URL: "https://dashboard.example.edu/api/v1",
  };

  it("doesn't touch local builds", () => {
    expect(() => checkHostedConfig({})).not.toThrow();
    expect(() =>
      checkHostedConfig({ NEXT_PUBLIC_API_BASE_URL: "http://localhost:3000" }),
    ).not.toThrow();
  });

  it("accepts the dashboard's own address", () => {
    expect(() => checkHostedConfig(good)).not.toThrow();
  });

  it.each([
    ["no backend", { API_PROXY_TARGET: "" }],
    ["a local backend", { API_PROXY_TARGET: "http://localhost:3000" }],
    ["no public address", { NEXT_PUBLIC_API_BASE_URL: undefined }],
    [
      "a local address",
      { NEXT_PUBLIC_API_BASE_URL: "http://localhost:3000/api/v1" },
    ],
    [
      "a local https address",
      { NEXT_PUBLIC_API_BASE_URL: "https://localhost/api/v1" },
    ],
    [
      "no https",
      { NEXT_PUBLIC_API_BASE_URL: "http://dashboard.example.edu/api/v1" },
    ],
    [
      "a missing path",
      { NEXT_PUBLIC_API_BASE_URL: "https://dashboard.example.edu" },
    ],
    [
      "the backend itself",
      { NEXT_PUBLIC_API_BASE_URL: "https://api.example.edu/api/v1" },
    ],
  ])("stops a hosted build with %s", (_, change) => {
    expect(() => checkHostedConfig({ ...good, ...change })).toThrow(/^Set /);
  });
});
