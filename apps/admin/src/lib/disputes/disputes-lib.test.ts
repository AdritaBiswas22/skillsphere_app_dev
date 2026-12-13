import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setAuthClientForTests } from "@/lib/auth/browser-auth";
import {
  apiError,
  createFakeBackend,
  createTab,
  type FakeBackend,
  json,
} from "@/test/fake-backend";
import {
  installDisputes,
  makeDispute,
  serverPreview,
  SESSION_ID,
  toListItem,
} from "@/test/fake-disputes";
import {
  DisputeApiError,
  errorFor,
  fetchDispute,
  fetchDisputes,
  resolveDispute,
} from "./api";
import {
  cleanNote,
  credits,
  dateTime,
  hasControlCharacters,
  noteLength,
  outcomeLabel,
  sessionTime,
  signedAmount,
} from "./format";
import { isSessionId, parseDisputeDetail, parseDisputePage } from "./types";

describe("response checks", () => {
  const page = {
    items: [toListItem(makeDispute())],
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
  };

  it("accept the backend's list and detail", () => {
    expect(parseDisputePage(page).items[0].sessionId).toBe(SESSION_ID);
    expect(parseDisputeDetail(makeDispute()).heldNow).toBe(2);
  });

  it.each([
    ["a missing field", { ...page, total: undefined }],
    [
      "an unknown outcome",
      { ...page, items: [{ ...page.items[0], outcome: "HALF" }] },
    ],
    [
      "an unknown state",
      { ...page, items: [{ ...page.items[0], state: "CLOSED" }] },
    ],
    [
      "a bad date",
      { ...page, items: [{ ...page.items[0], startsAt: "soon" }] },
    ],
    [
      "a text number",
      { ...page, items: [{ ...page.items[0], creditCost: "2" }] },
    ],
    ["not an object", "<html>"],
  ])("refuse a list with %s", (_name, body) => {
    expect(() => parseDisputePage(body)).toThrow(
      "The server sent an unexpected response.",
    );
  });

  it("refuse a detail whose state and decision disagree", () => {
    expect(() =>
      parseDisputeDetail({ ...makeDispute(), state: "RESOLVED" }),
    ).toThrow("The server sent an unexpected response.");
    expect(() =>
      parseDisputeDetail(
        makeDispute({
          resolution: {
            outcome: "SPLIT",
            resolvedAt: "2026-12-11T10:00:00.000Z",
            resolvedBy: { userId: "a", displayName: null },
            note: "n",
            privateNote: null,
          },
        }),
      ),
    ).toThrow("The server sent an unexpected response.");
  });

  describe("settlement preview (decision F)", () => {
    const resolved = {
      ...makeDispute({ settlementPreview: null }),
      state: "RESOLVED",
      heldNow: 0,
      resolution: {
        outcome: "SPLIT",
        resolvedAt: "2026-12-11T10:00:00.000Z",
        resolvedBy: { userId: "a", displayName: null },
        note: "n",
        privateNote: null,
      },
    };
    const bad =
      (preview: unknown, base: object = makeDispute()) =>
      () =>
        parseDisputeDetail({ ...base, settlementPreview: preview });

    it("keeps the server's amounts exactly as sent", () => {
      const preview = {
        held: 2,
        LEARNER_REFUNDED: { toLearner: 1.875, toTeacher: 0.125 },
        SPLIT: { toLearner: 0.75, toTeacher: 1.25 },
        TEACHER_PAID: { toLearner: 0, toTeacher: 2 },
      };
      expect(bad(preview)().settlementPreview).toEqual(preview);
      expect(
        parseDisputeDetail(makeDispute({ creditCost: 0.25 })).settlementPreview,
      ).toEqual({
        held: 0.25,
        LEARNER_REFUNDED: { toLearner: 0.25, toTeacher: 0 },
        SPLIT: { toLearner: 0.125, toTeacher: 0.125 },
        TEACHER_PAID: { toLearner: 0, toTeacher: 0.25 },
      });
    });

    it("a free session has no half and half", () => {
      expect(
        parseDisputeDetail(makeDispute({ creditCost: 0 })).settlementPreview,
      ).toEqual({
        held: 0,
        LEARNER_REFUNDED: { toLearner: 0, toTeacher: 0 },
        SPLIT: null,
        TEACHER_PAID: { toLearner: 0, toTeacher: 0 },
      });
    });

    it("null, or no field at all (an older server), means no exact amounts", () => {
      expect(bad(null)().settlementPreview).toBeNull();
      expect(bad(undefined)().settlementPreview).toBeNull();
      expect(parseDisputeDetail(resolved).settlementPreview).toBeNull();
    });

    it.each([
      ["not an object", "2 credits"],
      ["a list", [1, 1]],
      ["no held total", { ...serverPreview(2), held: undefined }],
      [
        "a negative amount",
        { ...serverPreview(2), SPLIT: { toLearner: -0.5, toTeacher: 2.5 } },
      ],
      [
        "an amount as text",
        { ...serverPreview(2), SPLIT: { toLearner: "1", toTeacher: 1 } },
      ],
      [
        "a missing amount",
        { ...serverPreview(2), TEACHER_PAID: { toTeacher: 2 } },
      ],
      [
        "an infinite amount",
        {
          ...serverPreview(2),
          LEARNER_REFUNDED: { toLearner: Infinity, toTeacher: 0 },
        },
      ],
      ["a missing outcome", { ...serverPreview(2), TEACHER_PAID: undefined }],
      ["a held total other than heldNow", serverPreview(3, 2)],
      [
        "no half and half for a paid session",
        { ...serverPreview(2), SPLIT: null },
      ],
    ])("refuse a preview with %s", (_name, preview) => {
      expect(bad(preview)).toThrow("The server sent an unexpected response.");
    });

    it("refuse half and half for a free session, and a preview once decided", () => {
      expect(bad(serverPreview(0, 1), makeDispute({ creditCost: 0 }))).toThrow(
        "The server sent an unexpected response.",
      );
      expect(bad(serverPreview(0, 0), resolved)).toThrow(
        "The server sent an unexpected response.",
      );
      // Held total equal to heldNow but not to the session's cost.
      expect(
        bad(serverPreview(1), makeDispute({ creditCost: 2, heldNow: 1 })),
      ).toThrow("The server sent an unexpected response.");
    });
  });

  it("know a session id", () => {
    expect(isSessionId(SESSION_ID)).toBe(true);
    expect(isSessionId(`${SESSION_ID}/resolve`)).toBe(false);
    expect(isSessionId("../auth/me")).toBe(false);
    expect(isSessionId("")).toBe(false);
  });
});

describe("error kinds (never the server's message)", () => {
  const plain404 = () =>
    json(404, {
      statusCode: 404,
      error: "Not Found",
      message: "Cannot GET /api/v1/admin/disputes",
    });

  it.each([
    ["404 without a code", plain404(), "not-launched"],
    ["404 DISPUTE_NOT_FOUND", apiError(404, "DISPUTE_NOT_FOUND"), "not-found"],
    ["400 INVALID_ID", apiError(400, "INVALID_ID"), "not-found"],
    [
      "409 DISPUTE_ALREADY_RESOLVED",
      apiError(409, "DISPUTE_ALREADY_RESOLVED"),
      "already-resolved",
    ],
    ["409 RESOLUTION_REFUSED", apiError(409, "RESOLUTION_REFUSED"), "refused"],
    ["409 other", apiError(409, "OTHER"), "unexpected"],
    [
      "400 OUTCOME_NOT_ALLOWED",
      apiError(400, "OUTCOME_NOT_ALLOWED"),
      "outcome-not-allowed",
    ],
    [
      "400 validation",
      json(400, { statusCode: 400, message: ["note must not be empty"] }),
      "invalid-input",
    ],
    ["403 OWN_SESSION", apiError(403, "OWN_SESSION"), "own-session"],
    ["403 other", apiError(403, "OTHER"), "forbidden"],
    ["429", apiError(429, "RATE_LIMITED"), "rate-limited"],
    ["500", apiError(500, "INTERNAL"), "server"],
    [
      "502 HTML",
      new Response("<html>Bad gateway</html>", { status: 502 }),
      "server",
    ],
  ])("%s", async (_name, response, kind) => {
    const error = await errorFor(response);
    expect(error.kind).toBe(kind);
    expect(error.message).not.toMatch(/Server message|Cannot GET|note must/);
  });
});

describe("API calls", () => {
  let backend: FakeBackend;

  beforeEach(() => {
    backend = createFakeBackend();
    backend.startSession();
    setAuthClientForTests(createTab(backend, { timers: false }));
  });

  afterEach(() => setAuthClientForTests(null));

  it("send the list query and the token, never cookies", async () => {
    installDisputes(backend);
    const result = await fetchDisputes("resolved", 3, 50);
    expect(result.items).toEqual([]);
    const call = backend.calls.at(-1)!;
    expect(call.route).toBe(
      "/admin/disputes?state=resolved&page=3&pageSize=50",
    );
    expect(call.init.credentials).toBe("omit");
    expect(call.init.cache).toBe("no-store");
  });

  it("send only a valid session id, and the decision as JSON", async () => {
    installDisputes(backend);
    await expect(fetchDispute("x/../../auth/me")).rejects.toMatchObject({
      kind: "not-found",
    });
    await expect(
      resolveDispute("nope", {
        outcome: "SPLIT",
        note: "n",
        privateNote: null,
      }),
    ).rejects.toBeInstanceOf(DisputeApiError);
    expect(backend.calls.filter((c) => c.route.startsWith("/admin"))).toEqual(
      [],
    );

    await resolveDispute(SESSION_ID, {
      outcome: "SPLIT",
      note: "n",
      privateNote: null,
    });
    const post = backend.calls.at(-1)!;
    expect(post.init.method).toBe("POST");
    expect(new Headers(post.init.headers).get("Content-Type")).toBe(
      "application/json",
    );
    expect(JSON.parse(post.init.body as string)).toEqual({
      outcome: "SPLIT",
      note: "n",
      privateNote: null,
    });
  });

  it("turn a lost connection into a network error", async () => {
    backend.failNext(`/admin/disputes/${SESSION_ID}`, "network");
    await expect(fetchDispute(SESSION_ID)).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("turn a broken answer into an unexpected error", async () => {
    backend.failNext(
      `/admin/disputes/${SESSION_ID}`,
      () => new Response("not json", { status: 200 }),
    );
    await expect(fetchDispute(SESSION_ID)).rejects.toMatchObject({
      kind: "unexpected",
    });
  });
});

describe("formatting", () => {
  it("shows credit amounts exactly", () => {
    expect(credits(1)).toBe("1 credit");
    expect(credits(0)).toBe("0 credits");
    expect(credits(2.5)).toBe("2.5 credits");
    expect(credits(0.125)).toBe("0.125 credits");
    expect(credits(1234)).toBe("1,234 credits");
    expect(signedAmount(1.25)).toBe("+1.25");
    expect(signedAmount(-0.375)).toBe("−0.375");
    expect(signedAmount(0)).toBe("—");
  });

  it("names outcomes plainly for free sessions (decision D)", () => {
    expect(outcomeLabel("LEARNER_REFUNDED", false)).toBe(
      "Full refund to the learner",
    );
    expect(outcomeLabel("LEARNER_REFUNDED", true)).toBe(
      "The session didn't take place",
    );
    expect(outcomeLabel("TEACHER_PAID", true)).toBe("The session took place");
  });

  it("shows times in the given time zone", () => {
    expect(
      sessionTime(
        "2026-12-10T08:00:00.000Z",
        "2026-12-10T09:30:00.000Z",
        "Asia/Dhaka",
      ),
    ).toBe("10 Dec 2026, 14:00–15:30 GMT+6");
    expect(
      sessionTime(
        "2026-12-10T17:00:00.000Z",
        "2026-12-10T18:30:00.000Z",
        "Asia/Dhaka",
      ),
    ).toBe("10 Dec 2026, 23:00 – 11 Dec 2026, 00:30 GMT+6");
    expect(dateTime("2026-12-10T08:05:00.000Z", "UTC")).toBe(
      "10 Dec 2026, 08:05 UTC",
    );
  });

  it("falls back to this computer's time zone for an unknown one", () => {
    expect(() =>
      sessionTime(
        "2026-12-10T08:00:00.000Z",
        "2026-12-10T09:00:00.000Z",
        "Not/AZone",
      ),
    ).not.toThrow();
  });
});

describe("notes are checked like the server checks them", () => {
  it("cleans like the server's MultiLineOrNull", () => {
    expect(cleanNote("  a\t b \r\nc \n\n\n\nd  ")).toBe("a  b\nc\n\nd");
    expect(cleanNote(" \n\t\r\n ")).toBe("");
  });

  it("counts characters as code points", () => {
    expect(noteLength("🙂🙂")).toBe(2);
    expect(noteLength("abc")).toBe(3);
  });

  it("finds control characters other than line breaks", () => {
    expect(hasControlCharacters("one\ntwo")).toBe(false);
    expect(hasControlCharacters("bell\u0007")).toBe(true);
    expect(hasControlCharacters("nul\u0000")).toBe(true);
  });
});

describe("no credit arithmetic in the dashboard (decision F)", () => {
  const source = (path: string) =>
    readFileSync(new URL(path, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
  const AMOUNT = String.raw`(?:held|heldNow|toLearner|toTeacher|creditCost|available)`;
  // Prettier always puts spaces around arithmetic operators, so an operator
  // with a space on both sides next to an amount is arithmetic on it.
  const arithmetic = new RegExp(
    String.raw`\b${AMOUNT}\b\s+[-+*/%]=?\s+|\s[-+*/%]\s+(?:[\w!?]+\.)*${AMOUNT}\b`,
  );

  it.each([
    "../../components/disputes/resolve-form.tsx",
    "../../components/disputes/dispute-detail.tsx",
    "./types.ts",
    "./format.ts",
  ])("%s adds, subtracts, multiplies or divides no amount", (path) => {
    const text = source(path);
    expect(text).not.toMatch(arithmetic);
    // Math.abs only formats a ledger row's sign (format.ts).
    expect(text).not.toMatch(/\bMath\.(?!abs\b)|\.reduce\(/);
  });

  it("the check itself finds such arithmetic", () => {
    for (const sample of [
      "const half = dispute.heldNow / 2;",
      "amounts.toLearner + amounts.toTeacher",
      "held * share",
      "1 - preview.SPLIT.toTeacher",
    ]) {
      expect(sample).toMatch(arithmetic);
    }
    expect("preview.held !== detail.heldNow").not.toMatch(arithmetic);
    expect('data-testid="amount-held"').not.toMatch(arithmetic);
  });
});
