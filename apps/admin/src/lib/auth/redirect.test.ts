import { describe, expect, it } from "vitest";
import { loginHref, parseLoginReason, safeNextPath } from "./redirect";

describe("safeNextPath (no open redirect)", () => {
  it.each([
    "/",
    "/disputes",
    "/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11",
    "/disputes/0B9F3A52-4C1E-4A8E-9D55-2F7C1E0A6B11",
  ])("keeps the dashboard path %s", (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    null,
    "",
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/disputes/../../evil",
    "/disputes?x=1",
    "javascript:alert(1)",
    "/login",
    " /disputes",
    "/disputes/not-a-session",
    "/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11/resolve",
    "/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11?x=1",
    "/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11\n",
    "//disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11",
    "https://evil.test/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11",
  ])("sends %j to the overview instead", (raw) => {
    expect(safeNextPath(raw)).toBe("/");
  });
});

describe("loginHref", () => {
  it("builds the login URL with only a path and a reason", () => {
    expect(loginHref("/disputes", "expired")).toBe(
      "/login?next=%2Fdisputes&reason=expired",
    );
    expect(loginHref("/", null)).toBe("/login");
    expect(
      loginHref("/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11", "expired"),
    ).toBe(
      "/login?next=%2Fdisputes%2F0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11&reason=expired",
    );
    expect(loginHref("https://evil.test", "signed-out")).toBe(
      "/login?reason=signed-out",
    );
  });

  it("accepts only known reasons", () => {
    expect(parseLoginReason("expired")).toBe("expired");
    expect(parseLoginReason("<script>")).toBeNull();
    expect(parseLoginReason(null)).toBeNull();
  });
});
