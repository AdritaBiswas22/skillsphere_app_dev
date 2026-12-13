import { describe, expect, it } from "vitest";
import { DEFAULT_API_BASE_URL, parseApiBaseUrl } from "./config";

describe("parseApiBaseUrl", () => {
  it("uses the local backend by default", () => {
    expect(parseApiBaseUrl(undefined)).toBe(DEFAULT_API_BASE_URL);
    expect(parseApiBaseUrl("  ")).toBe(DEFAULT_API_BASE_URL);
  });

  it("drops a trailing slash", () => {
    expect(parseApiBaseUrl("https://api.example.edu/api/v1/")).toBe(
      "https://api.example.edu/api/v1",
    );
  });

  it.each([
    "not a url",
    "ftp://api.example.edu/api/v1",
    "javascript:alert(1)",
    "https://user:pass@api.example.edu/api/v1",
    "https://api.example.edu/api/v1?x=1",
    "https://api.example.edu/api/v1#x",
  ])("refuses %s", (raw) => {
    expect(() => parseApiBaseUrl(raw)).toThrow(/NEXT_PUBLIC_API_BASE_URL/);
  });
});
