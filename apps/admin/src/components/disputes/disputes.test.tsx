import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardLayout from "@/app/(dashboard)/layout";
import type { AuthClient } from "@/lib/auth/auth-client";
import { setAuthClientForTests } from "@/lib/auth/browser-auth";
import { OUTCOME_TEXT } from "@/lib/disputes/format";
import type { DisputeDetail, DisputeOutcome } from "@/lib/disputes/types";
import {
  apiError,
  createFakeBackend,
  createTab,
  type FakeBackend,
  json,
} from "@/test/fake-backend";
import {
  FREE_SESSION_ID,
  installDisputes,
  LEARNER_EMAIL,
  makeDispute,
  REASON,
  serverPreview,
  SESSION_ID,
  TEACHER_EMAIL,
  toListItem,
} from "@/test/fake-disputes";
import { DisputeDetailView } from "./dispute-detail";
import { DisputeList } from "./dispute-list";

const nav = vi.hoisted(() => ({
  router: {
    replace: vi.fn<(href: string) => void>(),
    push: vi.fn<(href: string) => void>(),
    prefetch: vi.fn<(href: string) => void>(),
  },
  pathname: "/disputes",
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    ...props
  }: React.ComponentProps<"a">) => (
    <a
      href={href}
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

// jsdom has no ResizeObserver (every browser does); the radio buttons use it.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

let backend: FakeBackend;
let client: AuthClient;
let api: ReturnType<typeof installDisputes>;

function uuid(n: number) {
  return `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function openDispute(n: number, extra: Partial<DisputeDetail> = {}) {
  return makeDispute({
    sessionId: uuid(n),
    skill: { id: `skill-${n}`, name: `Skill ${n}` },
    reportedAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
    ...extra,
  });
}

function listRequests() {
  return backend.calls
    .map((call) => call.route)
    .filter((route) => route.startsWith("/admin/disputes"));
}

beforeEach(() => {
  backend = createFakeBackend();
  client = createTab(backend, { timers: false });
  setAuthClientForTests(client);
  backend.startSession();
  api = installDisputes(backend);
  nav.pathname = "/disputes";
  nav.router.replace.mockClear();
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  setAuthClientForTests(null);
});

function renderList(initialState: "open" | "resolved" = "open") {
  return render(
    <DashboardLayout>
      <DisputeList initialState={initialState} />
    </DashboardLayout>,
  );
}

function renderDetail(sessionId = SESSION_ID) {
  nav.pathname = `/disputes/${sessionId}`;
  return render(
    <DashboardLayout>
      <DisputeDetailView sessionId={sessionId} />
    </DashboardLayout>,
  );
}

// ---- list ---------------------------------------------------------------------

describe("dispute list", () => {
  it("loads the open disputes in the browser after the session check, once", async () => {
    renderList();
    const list = await screen.findByRole("list", { name: "open disputes" });
    const row = within(list).getByRole("listitem");
    expect(
      within(row).getByRole("link", { name: "Conversational Spanish" }),
    ).toBeTruthy();
    expect(within(row).getByRole("link").getAttribute("href")).toBe(
      `/disputes/${SESSION_ID}`,
    );
    expect(within(row).getByText("Tanvir H.")).toBeTruthy();
    expect(within(row).getByText("Northbridge University (NBU)")).toBeTruthy();
    expect(within(row).getByText("No university")).toBeTruthy();
    expect(within(row).getByText(/Reported by the learner \(/)).toBeTruthy();
    expect(within(row).getByText("2 credits")).toBeTruthy();
    expect(within(row).getByText("Open")).toBeTruthy();
    expect(screen.getByText("1 open dispute")).toBeTruthy();

    // Session check first, then exactly one list request with the token.
    expect(backend.calls.map((call) => call.route)).toEqual([
      "/auth/web/refresh",
      "/auth/me",
      "/admin/disputes?state=open&page=1&pageSize=20",
    ]);
    const request = backend.calls[2].init;
    expect(new Headers(request.headers).get("Authorization")).toMatch(
      /^Bearer access-/,
    );
    expect(request.credentials).toBe("omit");

    // The list never has the reason or email addresses (decision J).
    expect(document.body.textContent).not.toContain(REASON);
    expect(document.body.textContent).not.toContain(TEACHER_EMAIL);
    expect(document.body.textContent).not.toContain(LEARNER_EMAIL);
  });

  it("marks free sessions", async () => {
    api.disputes.set(
      FREE_SESSION_ID,
      openDispute(9, { sessionId: FREE_SESSION_ID, creditCost: 0, heldNow: 0 }),
    );
    renderList();
    expect(await screen.findByText("Free session")).toBeTruthy();
  });

  it("lists open disputes oldest report first, as the server sends them", async () => {
    api.disputes.clear();
    for (const n of [3, 1, 2]) api.disputes.set(uuid(n), openDispute(n));
    renderList();
    const list = await screen.findByRole("list", { name: "open disputes" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Skill 1", "Skill 2", "Skill 3"]);
  });

  it("shows resolved disputes with their outcome and who decided", async () => {
    api.resolveElsewhere(SESSION_ID, "TEACHER_PAID");
    const user = userEvent.setup();
    renderList();
    await screen.findByText(/No open disputes/);

    await user.click(screen.getByRole("tab", { name: "Resolved" }));
    const list = await screen.findByRole("list", { name: "resolved disputes" });
    expect(within(list).getByText("Full payment to the teacher")).toBeTruthy();
    expect(within(list).getByText(/by Ada A\./)).toBeTruthy();
    expect(within(list).getByText("Resolved")).toBeTruthy();
    expect(listRequests()).toEqual([
      "/admin/disputes?state=open&page=1&pageSize=20",
      "/admin/disputes?state=resolved&page=1&pageSize=20",
    ]);
  });

  it("starts on the resolved tab when asked", async () => {
    renderList("resolved");
    expect(
      await screen.findByText("No disputes have been resolved yet."),
    ).toBeTruthy();
    expect(listRequests()).toEqual([
      "/admin/disputes?state=resolved&page=1&pageSize=20",
    ]);
  });

  it("pages through the list with the server's paging", async () => {
    api.disputes.clear();
    for (let n = 1; n <= 25; n += 1) api.disputes.set(uuid(n), openDispute(n));
    const user = userEvent.setup();
    renderList();

    await screen.findByText("Page 1 of 2");
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    expect(
      (screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("link", { name: "Skill 21" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(listRequests()).toEqual([
      "/admin/disputes?state=open&page=1&pageSize=20",
      "/admin/disputes?state=open&page=2&pageSize=20",
    ]);

    // Changing the tab starts again on page 1.
    await user.click(screen.getByRole("tab", { name: "Resolved" }));
    await screen.findByText("No disputes have been resolved yet.");
    expect(listRequests().at(-1)).toBe(
      "/admin/disputes?state=resolved&page=1&pageSize=20",
    );
  });

  it("offers the last page when the chosen page became empty", async () => {
    api.disputes.clear();
    for (let n = 1; n <= 21; n += 1) api.disputes.set(uuid(n), openDispute(n));
    const user = userEvent.setup();
    renderList();
    await screen.findByText("Page 1 of 2");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");

    api.resolveElsewhere(uuid(21), "SPLIT");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/This page is empty now/);
    await user.click(screen.getByRole("button", { name: "Go to page 1" }));
    expect(await screen.findByText("20 open disputes")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
  });

  it("ignores a slow answer for a tab that is no longer shown", async () => {
    let releaseOpen!: () => void;
    const openHeld = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    backend.failNext(
      "/admin/disputes?state=open&page=1&pageSize=20",
      async () => {
        await openHeld;
        return json(200, {
          items: [toListItem(openDispute(7))],
          page: 1,
          pageSize: 20,
          total: 1,
          totalPages: 1,
        });
      },
    );
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("tab", { name: "Resolved" });
    await vi.waitFor(() => expect(listRequests()).toHaveLength(1));

    await user.click(screen.getByRole("tab", { name: "Resolved" }));
    await screen.findByText("No disputes have been resolved yet.");

    await act(async () => releaseOpen());
    await act(async () => openHeld);
    expect(
      screen.getByText("No disputes have been resolved yet."),
    ).toBeTruthy();
    expect(screen.queryByText("Skill 7")).toBeNull();
    expect(screen.queryByText("Loading disputes…")).toBeNull();
  });

  it("shows an empty open list plainly", async () => {
    api.disputes.clear();
    renderList();
    expect(
      await screen.findByText(
        "No open disputes. Nothing is waiting for a decision.",
      ),
    ).toBeTruthy();
  });

  it("refresh asks the server once more and keeps the list on screen", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("link", { name: "Conversational Spanish" });

    api.disputes.set(uuid(1), openDispute(1));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      screen.getByRole("link", { name: "Conversational Spanish" }),
    ).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Skill 1" })).toBeTruthy();
    expect(listRequests()).toHaveLength(2);
  });

  it("a network failure shows an error with a retry", async () => {
    backend.failNext(
      "/admin/disputes?state=open&page=1&pageSize=20",
      "network",
    );
    const user = userEvent.setup();
    renderList();

    expect(await screen.findByText("Couldn't load the disputes")).toBeTruthy();
    expect(screen.getByText(/The server couldn't be reached/)).toBeTruthy();
    expect(nav.router.replace).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("link", { name: "Conversational Spanish" }),
    ).toBeTruthy();
  });

  it.each([
    [500, "SOMETHING", /The server had a problem/],
    [429, "RATE_LIMITED", /Too many requests/],
  ])(
    "a %s answer shows a plain message, never the server's",
    async (status, code, text) => {
      backend.failNext("/admin/disputes?state=open&page=1&pageSize=20", () =>
        apiError(status, code),
      );
      renderList();
      expect(await screen.findByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain("Server message");
    },
  );

  it("a server without the Phase 12 launch says the feature isn't available yet", async () => {
    api.setLaunched(false);
    renderList();
    expect(
      await screen.findByText("Not available on this server yet"),
    ).toBeTruthy();
    expect(screen.getByText(/when Phase 12 is launched/)).toBeTruthy();
  });

  it("an unexpected answer shape is an error, not wrong data", async () => {
    backend.failNext(
      "/admin/disputes?state=open&page=1&pageSize=20",
      () =>
        new Response(JSON.stringify({ items: [{ sessionId: 1 }] }), {
          status: 200,
        }),
    );
    renderList();
    expect(
      await screen.findByText(/an answer the dashboard didn't expect/),
    ).toBeTruthy();
  });

  it("an account that is no longer an admin is signed out", async () => {
    backend.failNext("/admin/disputes?state=open&page=1&pageSize=20", () =>
      apiError(403, "ROLE_NOT_ALLOWED"),
    );
    renderList();
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith(
        "/login?next=%2Fdisputes&reason=expired",
      ),
    );
    expect(backend.callsTo("/auth/web/logout")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Disputes" })).toBeNull();
  });

  it("a session ended by the server goes back to sign-in", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("link", { name: "Conversational Spanish" });
    backend.endSessionOnServer();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith(
        "/login?next=%2Fdisputes&reason=expired",
      ),
    );
  });
});

// ---- detail -------------------------------------------------------------------

describe("dispute detail", () => {
  it("shows everything the server returns for an open dispute", async () => {
    renderDetail();
    expect(
      await screen.findByRole("heading", { name: "Conversational Spanish" }),
    ).toBeTruthy();
    expect(backend.calls.map((call) => call.route)).toEqual([
      "/auth/web/refresh",
      "/auth/me",
      `/admin/disputes/${SESSION_ID}`,
    ]);

    expect(screen.getByText("Open dispute")).toBeTruthy();
    expect(screen.getByText("Session: Scheduled")).toBeTruthy();
    // Session time in the session's own time zone.
    expect(screen.getByText("10 Dec 2026, 14:00–15:00 GMT+6")).toBeTruthy();
    expect(screen.getByText("Asia/Dhaka")).toBeTruthy();

    // The reason, marked as administrators only.
    expect(screen.getByTestId("dispute-reason").textContent).toBe(REASON);
    expect(
      screen.getByText(/Reason: visible to administrators only/),
    ).toBeTruthy();

    // Students, with email (this page only) and balances.
    const teacher = screen.getByRole("region", { name: "Teacher: Tanvir H." });
    expect(within(teacher).getByText(TEACHER_EMAIL)).toBeTruthy();
    expect(within(teacher).getByText("12 credits")).toBeTruthy();
    const learner = screen.getByRole("region", { name: "Learner: Lina L." });
    expect(within(learner).getByText(LEARNER_EMAIL)).toBeTruthy();
    expect(within(learner).getByText("6 credits")).toBeTruthy();

    // Credit history of the session.
    const history = screen.getByRole("table", {
      name: "Credit history of this session",
    });
    const cells = within(history).getAllByRole("row")[1].querySelectorAll("td");
    expect([...cells].slice(1).map((cell) => cell.textContent)).toEqual([
      "Lina L. (learner)",
      "Reserved for the session",
      "−2",
      "+2",
    ]);

    // The decision form, as the dispute is open.
    expect(
      screen.getByRole("heading", { name: "Decide this dispute" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "All disputes" }).getAttribute("href"),
    ).toBe("/disputes");
  });

  it("shows a decision with the public and internal notes kept apart", async () => {
    api.disputes.set(
      SESSION_ID,
      makeDispute({
        state: "RESOLVED",
        status: "COMPLETED",
        heldNow: 0,
        resolution: {
          outcome: "SPLIT",
          resolvedAt: "2026-12-11T10:00:00.000Z",
          resolvedBy: { userId: "admin-2", displayName: "Bo B." },
          note: "Both were partly responsible.",
          privateNote: "Checked the call log.",
        },
      }),
    );
    renderDetail();
    await screen.findByRole("heading", { name: "Decision" });

    expect(screen.getByText("Split half and half")).toBeTruthy();
    expect(screen.getByText("Bo B.")).toBeTruthy();
    expect(screen.getByText(/Students see “SkillSphere team”/)).toBeTruthy();

    const publicNote = screen.getByRole("region", {
      name: "Note to both students",
    });
    expect(within(publicNote).getByTestId("public-note").textContent).toBe(
      "Both were partly responsible.",
    );
    expect(within(publicNote).queryByText("Checked the call log.")).toBeNull();

    const internal = screen.getByRole("region", {
      name: /Internal note: administrators only/,
    });
    expect(within(internal).getByTestId("private-note").textContent).toBe(
      "Checked the call log.",
    );
    expect(
      within(internal).queryByText("Both were partly responsible."),
    ).toBeNull();

    // No form for a decided dispute.
    expect(
      screen.queryByRole("heading", { name: "Decide this dispute" }),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "All disputes" }).getAttribute("href"),
    ).toBe("/disputes?state=resolved");
  });

  it("says when there is no internal note", async () => {
    api.resolveElsewhere(SESSION_ID, "TEACHER_PAID");
    renderDetail();
    expect(await screen.findByText("No internal note.")).toBeTruthy();
  });

  it("shows text from students as text, never as HTML", async () => {
    api.disputes.set(
      SESSION_ID,
      makeDispute({ reason: '<img src=x onerror="alert(1)">' }),
    );
    renderDetail();
    const reason = await screen.findByTestId("dispute-reason");
    expect(reason.textContent).toBe('<img src=x onerror="alert(1)">');
    expect(document.querySelector("img")).toBeNull();
  });

  it("an unknown dispute shows a plain message", async () => {
    renderDetail(uuid(404));
    expect(await screen.findByText(/This dispute doesn't exist/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Server message");
  });

  it("a malformed id is never sent to the server", async () => {
    renderDetail("../../auth/me");
    expect(await screen.findByText(/This dispute doesn't exist/)).toBeTruthy();
    expect(listRequests()).toEqual([]);
  });

  it("a failed reload keeps the dispute, marked as possibly out of date", async () => {
    const user = userEvent.setup();
    renderDetail();
    await screen.findByRole("heading", { name: "Conversational Spanish" });
    backend.failNext(`/admin/disputes/${SESSION_ID}`, "network");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Couldn't reload")).toBeTruthy();
    expect(screen.getByText(/may be out of date/)).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Conversational Spanish" }),
    ).toBeTruthy();
  });
});

// ---- resolution ---------------------------------------------------------------

async function fillAndReview(
  user: ReturnType<typeof userEvent.setup>,
  outcomeName: string,
  note = "The teacher did not join.",
) {
  await user.click(await screen.findByRole("radio", { name: outcomeName }));
  await user.type(
    screen.getByLabelText("Note to both students (required)"),
    note,
  );
  await user.click(screen.getByRole("button", { name: "Review decision…" }));
  return screen.findByRole("alertdialog");
}

/**
 * Decision F: the amounts shown are exactly the server's settlementPreview
 * for the chosen outcome, each labelled with the student's role and name.
 */
function expectServerAmounts(
  container: HTMLElement,
  held: string,
  learner: string,
  teacher: string,
) {
  const shown = (id: string) => within(container).getByTestId(id);
  expect(shown("amount-held").textContent).toBe(held);
  expect(shown("amount-learner").textContent).toBe(learner);
  expect(shown("amount-teacher").textContent).toBe(teacher);
  expect(shown("amount-learner").previousElementSibling?.textContent).toBe(
    "Back to the learner, Lina L.",
  );
  expect(shown("amount-teacher").previousElementSibling?.textContent).toBe(
    "To the teacher, Tanvir H.",
  );
}

/** The "exact amounts unavailable" state: nothing can be confirmed. */
async function expectNoConfirmation(user: ReturnType<typeof userEvent.setup>) {
  expect(
    await screen.findByText("Exact credit amounts aren't available"),
  ).toBeTruthy();
  const review = screen.getByRole("button", {
    name: "Review decision…",
  }) as HTMLButtonElement;
  expect(review.disabled).toBe(true);
  await user.click(screen.getAllByRole("radio")[0]);
  await user.type(
    screen.getByLabelText("Note to both students (required)"),
    "A note.",
  );
  fireEvent.submit(review.closest("form")!);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByTestId("amount-learner")).toBeNull();
  expect(api.resolveCalls).toHaveLength(0);
}

describe("resolving a dispute", () => {
  it.each<
    [DisputeOutcome, string, string, string, string[][], [string, string]]
  >([
    [
      "LEARNER_REFUNDED",
      "Full refund to the learner",
      OUTCOME_TEXT.LEARNER_REFUNDED.paid,
      "Cancelled",
      [["Lina L. (learner)", "Refund", "+2", "−2"]],
      ["2 credits", "0 credits"],
    ],
    [
      "SPLIT",
      "Split half and half",
      OUTCOME_TEXT.SPLIT.paid,
      "Completed",
      [
        ["Lina L. (learner)", "Refund", "+1", "−1"],
        ["Lina L. (learner)", "Paid out of held credits", "—", "−1"],
        ["Tanvir H. (teacher)", "Payment received", "+1", "—"],
      ],
      ["1 credit", "1 credit"],
    ],
    [
      "TEACHER_PAID",
      "Full payment to the teacher",
      OUTCOME_TEXT.TEACHER_PAID.paid,
      "Completed",
      [
        ["Lina L. (learner)", "Paid out of held credits", "—", "−2"],
        ["Tanvir H. (teacher)", "Payment received", "+2", "—"],
      ],
      ["0 credits", "2 credits"],
    ],
  ])(
    "%s: confirms with the server's amounts, sends only the decision, and shows the server's settlement",
    async (outcome, label, rule, status, rows, [learner, teacher]) => {
      const user = userEvent.setup();
      renderDetail();
      const dialog = await fillAndReview(user, label);

      expect(within(dialog).getByText(label)).toBeTruthy();
      // Decision F: the rule in words and the server's exact amounts.
      expect(within(dialog).getByText(rule)).toBeTruthy();
      expectServerAmounts(dialog, "2 credits", learner, teacher);
      expect(within(dialog).getByText(/This is final/)).toBeTruthy();
      expect(
        within(dialog).getByText("The teacher did not join."),
      ).toBeTruthy();
      expect(api.resolveCalls).toHaveLength(0);

      await user.click(
        within(dialog).getByRole("button", { name: "Confirm decision" }),
      );
      expect(await screen.findByText("Decision saved")).toBeTruthy();

      expect(api.resolveCalls).toEqual([
        {
          sessionId: SESSION_ID,
          body: {
            outcome,
            note: "The teacher did not join.",
            privateNote: null,
          },
        },
      ]);
      const post = backend.calls.find((call) =>
        call.route.endsWith("/resolve"),
      )!;
      expect(post.route).toBe(`/admin/disputes/${SESSION_ID}/resolve`);
      expect(post.init.method).toBe("POST");

      // The page now shows the server's answer: decision, status and the rows it wrote.
      expect(screen.getByText("Resolved")).toBeTruthy();
      expect(screen.getByText(`Session: ${status}`)).toBeTruthy();
      const moved = screen.getByRole("table", {
        name: "Credits moved by this decision",
      });
      const shown = within(moved)
        .getAllByRole("row")
        .slice(1)
        .map((row) =>
          [...row.querySelectorAll("td")]
            .slice(1)
            .map((cell) => cell.textContent),
        );
      expect(shown).toEqual(rows);
      expect(
        screen.getByText(/Still held for this session: 0 credits/),
      ).toBeTruthy();
      expect(
        screen.queryByRole("heading", { name: "Decide this dispute" }),
      ).toBeNull();
    },
  );

  it("sends the internal note only in the request, cleaned like the server does", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(
      await screen.findByRole("radio", { name: "Full payment to the teacher" }),
    );
    fireEvent.change(
      screen.getByLabelText("Note to both students (required)"),
      {
        target: { value: "  Took place.\t \r\n\r\n\r\n\r\nThanks.  " },
      },
    );
    fireEvent.change(
      screen.getByLabelText("Internal note (optional, administrators only)"),
      { target: { value: "Call log checked." } },
    );
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Included (administrators only)"),
    ).toBeTruthy();
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm decision" }),
    );
    await screen.findByText("Decision saved");
    expect(api.resolveCalls[0].body).toEqual({
      outcome: "TEACHER_PAID",
      note: "Took place.\n\nThanks.",
      privateNote: "Call log checked.",
    });
    expect(screen.getByTestId("private-note").textContent).toBe(
      "Call log checked.",
    );
  });

  it("requires an outcome and a note for both students", async () => {
    const user = userEvent.setup();
    renderDetail();
    await screen.findByRole("heading", { name: "Decide this dispute" });

    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    expect(screen.getByText("Choose an outcome.")).toBeTruthy();
    expect(screen.getByText("Write a note for both students.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // Spaces and empty lines only are no note (the server cleans them away).
    await user.click(
      screen.getByRole("radio", { name: "Split half and half" }),
    );
    fireEvent.change(
      screen.getByLabelText("Note to both students (required)"),
      {
        target: { value: "   \n\n  \t " },
      },
    );
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    expect(screen.getByText("Write a note for both students.")).toBeTruthy();
    expect(
      screen
        .getByLabelText("Note to both students (required)")
        .getAttribute("aria-invalid"),
    ).toBe("true");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.resolveCalls).toHaveLength(0);
  });

  it("checks both note lengths the way the server counts them", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(
      await screen.findByRole("radio", { name: "Split half and half" }),
    );
    const note = screen.getByLabelText("Note to both students (required)");
    const internal = screen.getByLabelText(
      "Internal note (optional, administrators only)",
    );

    fireEvent.change(note, { target: { value: "a".repeat(1001) } });
    fireEvent.change(internal, { target: { value: "b".repeat(2001) } });
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    expect(
      screen.getByText("This note is 1001 characters long; the limit is 1000."),
    ).toBeTruthy();
    expect(
      screen.getByText("This note is 2001 characters long; the limit is 2000."),
    ).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // At the limits it's accepted; an emoji counts as one character.
    fireEvent.change(note, { target: { value: "🙂".repeat(1000) } });
    fireEvent.change(internal, { target: { value: "b".repeat(2000) } });
    expect(screen.getByText(/1000 \/ 1000 characters/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("refuses control characters the server would refuse", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.click(
      await screen.findByRole("radio", { name: "Split half and half" }),
    );
    fireEvent.change(
      screen.getByLabelText("Note to both students (required)"),
      {
        target: { value: "Fine\u0007" },
      },
    );
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    expect(screen.getByText(/invisible control characters/)).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("going back from the confirmation sends nothing", async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillAndReview(user, "Split half and half");
    await user.click(within(dialog).getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.resolveCalls).toHaveLength(0);
    expect(screen.getByText("Open dispute")).toBeTruthy();
  });

  it("sends one request however often Confirm is pressed, and waits for the server", async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillAndReview(user, "Full refund to the learner");
    const release = api.holdResolves();

    const confirm = within(dialog).getByRole("button", {
      name: "Confirm decision",
    });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await vi.waitFor(() => expect(api.resolveCalls).toHaveLength(1));

    const saving = within(dialog).getByRole("button", {
      name: "Saving decision…",
    }) as HTMLButtonElement;
    expect(saving.disabled).toBe(true);
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Go back",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    // Not shown as resolved before the server answers.
    expect(screen.getByText("Open dispute")).toBeTruthy();
    expect(screen.queryByText("Decision saved")).toBeNull();

    await act(async () => release());
    expect(await screen.findByText("Decision saved")).toBeTruthy();
    expect(api.resolveCalls).toHaveLength(1);
  });

  it("two clicks in the same moment still send one request", async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillAndReview(user, "Full refund to the learner");
    const release = api.holdResolves();
    const confirm = within(dialog).getByRole("button", {
      name: "Confirm decision",
    });
    // Both clicks arrive before React has re-rendered the disabled button.
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await act(async () => release());
    expect(await screen.findByText("Decision saved")).toBeTruthy();
    expect(api.resolveCalls).toHaveLength(1);
  });

  it("when another administrator decided first, says so and shows that decision", async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillAndReview(user, "Full refund to the learner");
    api.resolveElsewhere(SESSION_ID, "TEACHER_PAID");

    await user.click(
      within(dialog).getByRole("button", { name: "Confirm decision" }),
    );
    expect(await screen.findByText("Already resolved")).toBeTruthy();
    expect(screen.getByText(/Your request changed nothing/)).toBeTruthy();
    expect(
      await screen.findByText("Decided by another administrator."),
    ).toBeTruthy();
    expect(screen.getByText("Full payment to the teacher")).toBeTruthy();
    expect(screen.queryByText("Decision saved")).toBeNull();
    // The 409, then one reload of the dispute.
    expect(
      backend.calls
        .map((call) => call.route)
        .filter((route) => route.startsWith(`/admin/disputes/${SESSION_ID}`)),
    ).toEqual([
      `/admin/disputes/${SESSION_ID}`,
      `/admin/disputes/${SESSION_ID}/resolve`,
      `/admin/disputes/${SESSION_ID}`,
    ]);
  });

  it.each([
    [
      "network",
      "network" as const,
      /isn't known whether the decision was saved/,
    ],
    [
      "a server error",
      () => apiError(500, "INTERNAL"),
      /isn't known whether the decision was saved/,
    ],
    [
      "a database refusal",
      () => apiError(409, "RESOLUTION_REFUSED"),
      /refused this decision and nothing was changed/,
    ],
    [
      "half and half on a free session",
      () => apiError(400, "OUTCOME_NOT_ALLOWED"),
      /Half and half isn't possible for a free session/,
    ],
    [
      "the admin's own session",
      () => apiError(403, "OWN_SESSION"),
      /another administrator must decide it/,
    ],
    [
      "a validation error",
      () => apiError(400, "VALIDATION"),
      /didn't accept the notes/,
    ],
  ])(
    "after %s nothing looks resolved, and the form stays",
    async (_name, failure, text) => {
      const user = userEvent.setup();
      renderDetail();
      const dialog = await fillAndReview(user, "Split half and half");
      backend.failNext(`/admin/disputes/${SESSION_ID}/resolve`, failure);
      await user.click(
        within(dialog).getByRole("button", { name: "Confirm decision" }),
      );

      expect(await screen.findByText("The decision wasn't saved")).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain("Server message");
      expect(screen.getByText("Open dispute")).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "Decision" })).toBeNull();
      expect(screen.queryByText("Decision saved")).toBeNull();
      // What was typed is kept, and the dispute can be reloaded to check.
      expect(
        (
          screen.getByLabelText(
            "Note to both students (required)",
          ) as HTMLTextAreaElement
        ).value,
      ).toBe("The teacher did not join.");
      await user.click(screen.getByRole("button", { name: "Reload dispute" }));
      await vi.waitFor(() =>
        expect(backend.callsTo(`/admin/disputes/${SESSION_ID}`).length).toBe(2),
      );
    },
  );

  it.each<[number, string, DisputeOutcome, string, string, string]>([
    [
      3,
      "3 credits",
      "LEARNER_REFUNDED",
      "Full refund to the learner",
      "3 credits",
      "0 credits",
    ],
    [
      3,
      "3 credits",
      "SPLIT",
      "Split half and half",
      "1.5 credits",
      "1.5 credits",
    ],
    [
      3,
      "3 credits",
      "TEACHER_PAID",
      "Full payment to the teacher",
      "0 credits",
      "3 credits",
    ],
    [
      0.25,
      "0.25 credits",
      "SPLIT",
      "Split half and half",
      "0.125 credits",
      "0.125 credits",
    ],
    [
      0.25,
      "0.25 credits",
      "LEARNER_REFUNDED",
      "Full refund to the learner",
      "0.25 credits",
      "0 credits",
    ],
    [
      0.75,
      "0.75 credits",
      "SPLIT",
      "Split half and half",
      "0.375 credits",
      "0.375 credits",
    ],
  ])(
    "%s held, %s: the form and dialog show the server's exact amounts, unrounded",
    async (held, heldText, outcome, label, learner, teacher) => {
      api.disputes.set(
        SESSION_ID,
        makeDispute({ creditCost: held, heldNow: held }),
      );
      const user = userEvent.setup();
      renderDetail();
      await user.click(await screen.findByRole("radio", { name: label }));
      const chosen = screen.getByRole("region", {
        name: "Credits for the chosen outcome",
      });
      expectServerAmounts(chosen, heldText, learner, teacher);
      const dialog = await fillAndReview(user, label);
      expectServerAmounts(dialog, heldText, learner, teacher);
      await user.click(
        within(dialog).getByRole("button", { name: "Confirm decision" }),
      );
      await screen.findByText("Decision saved");
      expect(api.resolveCalls[0].body).toEqual({
        outcome,
        note: "The teacher did not join.",
        privateNote: null,
      });
    },
  );

  it("shows each available outcome's amounts, and the chosen one's as the choice changes", async () => {
    const user = userEvent.setup();
    renderDetail();
    expect(
      (await screen.findByTestId("option-amounts-LEARNER_REFUNDED"))
        .textContent,
    ).toBe("Learner gets back 2 credits · Teacher receives 0 credits");
    expect(screen.getByTestId("option-amounts-SPLIT").textContent).toBe(
      "Learner gets back 1 credit · Teacher receives 1 credit",
    );
    expect(screen.getByTestId("option-amounts-TEACHER_PAID").textContent).toBe(
      "Learner gets back 0 credits · Teacher receives 2 credits",
    );
    expect(
      screen.getByText(/Credits held for this session now:/).textContent,
    ).toContain("2 credits");
    // Nothing chosen yet: no amounts for a choice.
    expect(
      screen.queryByRole("region", { name: "Credits for the chosen outcome" }),
    ).toBeNull();

    for (const [label, learner, teacher] of [
      ["Split half and half", "1 credit", "1 credit"],
      ["Full payment to the teacher", "0 credits", "2 credits"],
      ["Full refund to the learner", "2 credits", "0 credits"],
      ["Split half and half", "1 credit", "1 credit"],
    ]) {
      await user.click(screen.getByRole("radio", { name: label }));
      const chosen = screen.getByRole("region", {
        name: "Credits for the chosen outcome",
      });
      expect(chosen.textContent).toContain(label);
      expectServerAmounts(chosen, "2 credits", learner, teacher);
    }
    const dialog = await fillAndReview(user, "Split half and half");
    expect(within(dialog).getByText("Split half and half")).toBeTruthy();
    expectServerAmounts(dialog, "2 credits", "1 credit", "1 credit");
  });

  it("shows exactly what the server sends: a changed amount is shown changed, never recalculated", async () => {
    // Amounts no rule in the dashboard could produce from the held total.
    api.disputes.set(
      SESSION_ID,
      makeDispute({
        settlementPreview: {
          held: 2,
          LEARNER_REFUNDED: { toLearner: 1.875, toTeacher: 0.125 },
          SPLIT: { toLearner: 0.75, toTeacher: 1.25 },
          TEACHER_PAID: { toLearner: 0.375, toTeacher: 1.625 },
        },
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    expect(
      (await screen.findByTestId("option-amounts-SPLIT")).textContent,
    ).toBe("Learner gets back 0.75 credits · Teacher receives 1.25 credits");
    expect(
      screen.getByTestId("option-amounts-LEARNER_REFUNDED").textContent,
    ).toBe("Learner gets back 1.875 credits · Teacher receives 0.125 credits");
    expect(screen.getByTestId("option-amounts-TEACHER_PAID").textContent).toBe(
      "Learner gets back 0.375 credits · Teacher receives 1.625 credits",
    );
    const dialog = await fillAndReview(user, "Split half and half");
    expectServerAmounts(dialog, "2 credits", "0.75 credits", "1.25 credits");
    // Nothing the dashboard could have worked out itself appears.
    expect(dialog.textContent).not.toMatch(/\b1 credit\b/);

    await user.click(
      within(dialog).getByRole("button", { name: "Confirm decision" }),
    );
    await screen.findByText("Decision saved");
    // After saving: the rows the server wrote, which match what it previewed.
    const moved = screen.getByRole("table", {
      name: "Credits moved by this decision",
    });
    expect(
      within(moved)
        .getAllByRole("row")
        .slice(1)
        .map((row) =>
          [...row.querySelectorAll("td")].slice(1).map((c) => c.textContent),
        ),
    ).toEqual([
      ["Lina L. (learner)", "Refund", "+0.75", "−0.75"],
      ["Lina L. (learner)", "Paid out of held credits", "—", "−1.25"],
      ["Tanvir H. (teacher)", "Payment received", "+1.25", "—"],
    ]);
    // The form, its amounts and the preview are gone with the decision.
    expect(screen.queryByTestId("option-amounts-SPLIT")).toBeNull();
    expect(screen.queryByTestId("amount-learner")).toBeNull();
  });

  it("never fills in or adjusts an amount: each one is the server's own number", async () => {
    // Amounts that don't add up to the held total, so any amount worked out
    // from the held total or from the other student's amount would differ.
    api.disputes.set(
      SESSION_ID,
      makeDispute({
        settlementPreview: {
          held: 2,
          LEARNER_REFUNDED: { toLearner: 0.625, toTeacher: 0.25 },
          SPLIT: { toLearner: 0.5, toTeacher: 0.375 },
          TEACHER_PAID: { toLearner: 0.125, toTeacher: 0.875 },
        },
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    for (const [label, learner, teacher] of [
      ["Full refund to the learner", "0.625 credits", "0.25 credits"],
      ["Split half and half", "0.5 credits", "0.375 credits"],
      ["Full payment to the teacher", "0.125 credits", "0.875 credits"],
    ]) {
      await user.click(await screen.findByRole("radio", { name: label }));
      expectServerAmounts(
        screen.getByRole("region", { name: "Credits for the chosen outcome" }),
        "2 credits",
        learner,
        teacher,
      );
    }
    const dialog = await fillAndReview(user, "Full payment to the teacher");
    expectServerAmounts(dialog, "2 credits", "0.125 credits", "0.875 credits");
    expect(api.resolveCalls).toHaveLength(0);
  });

  it("a paid session holding nothing gets no preview from the server: nothing can be confirmed", async () => {
    api.disputes.set(SESSION_ID, makeDispute({ creditCost: 2, heldNow: 0 }));
    const user = userEvent.setup();
    renderDetail();
    await expectNoConfirmation(user);
    // No amount is shown or worked out for any outcome.
    expect(screen.queryByTestId("option-amounts-SPLIT")).toBeNull();
    expect(document.body.textContent).not.toMatch(/gets back|receives/);
  });

  it("no preview from the server: says so, offers a reload, and allows a decision once the server sends one", async () => {
    api.disputes.set(SESSION_ID, makeDispute({ settlementPreview: null }));
    const user = userEvent.setup();
    renderDetail();
    await expectNoConfirmation(user);

    // The server sends the preview again: after a reload it can be decided.
    api.disputes.set(SESSION_ID, makeDispute());
    await user.click(screen.getByRole("button", { name: "Reload dispute" }));
    expect(await screen.findByTestId("option-amounts-SPLIT")).toBeTruthy();
    expect(
      screen.queryByText("Exact credit amounts aren't available"),
    ).toBeNull();
    const dialog = await fillAndReview(user, "Split half and half");
    expectServerAmounts(dialog, "2 credits", "1 credit", "1 credit");
  });

  it("an older server that sends no preview field: treated as no exact amounts", async () => {
    const withoutField: Partial<DisputeDetail> = makeDispute();
    delete withoutField.settlementPreview;
    api.disputes.set(SESSION_ID, withoutField as DisputeDetail);
    const user = userEvent.setup();
    renderDetail();
    await expectNoConfirmation(user);
    expect(screen.queryByTestId("option-amounts-SPLIT")).toBeNull();
  });

  it.each([
    [
      "a negative amount",
      { ...serverPreview(2), SPLIT: { toLearner: -1, toTeacher: 3 } },
    ],
    [
      "an amount as text",
      { ...serverPreview(2), TEACHER_PAID: { toLearner: 0, toTeacher: "2" } },
    ],
    [
      "a missing amount",
      { ...serverPreview(2), LEARNER_REFUNDED: { toLearner: 2 } },
    ],
    ["a held total that isn't the one shown", serverPreview(3, 2)],
    [
      "no half and half for a paid session",
      { ...serverPreview(2), SPLIT: null },
    ],
    ["not an object", "2 credits"],
  ])(
    "a malformed preview (%s) is an error, never shown as amounts",
    async (_name, preview) => {
      api.disputes.set(SESSION_ID, {
        ...makeDispute(),
        settlementPreview: preview,
      } as unknown as DisputeDetail);
      renderDetail();
      expect(
        await screen.findByText("Couldn't load this dispute"),
      ).toBeTruthy();
      expect(screen.queryByRole("radio")).toBeNull();
      expect(document.body.textContent).not.toMatch(/gets back|receives/);
    },
  );

  it("a free session offers only 'took place' or 'didn't take place'", async () => {
    api.disputes.set(
      FREE_SESSION_ID,
      makeDispute({ sessionId: FREE_SESSION_ID, creditCost: 0, heldNow: 0 }),
    );
    const user = userEvent.setup();
    renderDetail(FREE_SESSION_ID);
    await screen.findByRole("heading", { name: "Decide this dispute" });

    expect(
      screen.getAllByRole("radio").map((radio) => radio.getAttribute("value")),
    ).toEqual(["LEARNER_REFUNDED", "TEACHER_PAID"]);
    expect(
      screen.getByRole("radio", { name: "The session didn't take place" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("radio", { name: "Split half and half" }),
    ).toBeNull();
    expect(screen.getByText("None: the session was free.")).toBeTruthy();
    // The server's amounts for a free session: nothing moves.
    expect(screen.queryByTestId("option-amounts-SPLIT")).toBeNull();
    expect(screen.getByTestId("option-amounts-TEACHER_PAID").textContent).toBe(
      "Learner gets back 0 credits · Teacher receives 0 credits",
    );

    const dialog = await fillAndReview(user, "The session took place");
    expect(
      within(dialog).getByText("No credits move: the session was free."),
    ).toBeTruthy();
    expectServerAmounts(dialog, "0 credits", "0 credits", "0 credits");
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm decision" }),
    );
    await screen.findByText("Decision saved");
    expect(screen.getByText("Session: Completed")).toBeTruthy();
    expect(screen.getAllByText("None: the session was free.")).toHaveLength(2);
  });

  it("after a decision, the list shows the dispute as resolved", async () => {
    const user = userEvent.setup();
    const detail = renderDetail();
    const dialog = await fillAndReview(user, "Full refund to the learner");
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm decision" }),
    );
    await screen.findByText("Decision saved");
    detail.unmount();

    nav.pathname = "/disputes";
    renderList();
    expect(
      await screen.findByText(
        "No open disputes. Nothing is waiting for a decision.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Resolved" }));
    expect(await screen.findByText("Full refund to the learner")).toBeTruthy();
  });
});

// ---- privacy ------------------------------------------------------------------

describe("privacy in the browser", () => {
  it("keeps tokens, the reason and notes out of storage, the address and the console", async () => {
    const logged = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "info"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
      vi.spyOn(console, "debug"),
    ];
    const user = userEvent.setup();
    renderDetail();
    await user.click(
      await screen.findByRole("radio", { name: "Split half and half" }),
    );
    await user.type(
      screen.getByLabelText("Note to both students (required)"),
      "Public words.",
    );
    await user.type(
      screen.getByLabelText("Internal note (optional, administrators only)"),
      "Secret words.",
    );
    await user.click(screen.getByRole("button", { name: "Review decision…" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Confirm decision",
      }),
    );
    await screen.findByText("Decision saved");

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    expect(window.location.href).not.toMatch(
      /Secret|Public|Teacher never|access-/,
    );
    for (const call of backend.calls) {
      expect(call.route).not.toMatch(/Secret|Public|Teacher never|@/);
    }
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });
});
