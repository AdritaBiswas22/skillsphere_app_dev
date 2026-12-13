import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardLayout from "@/app/(dashboard)/layout";
import type { AuthClient } from "@/lib/auth/auth-client";
import { setAuthClientForTests } from "@/lib/auth/browser-auth";
import {
  ADMIN_EMAIL,
  ADMIN_USER,
  createFakeBackend,
  createTab,
  type FakeBackend,
} from "@/test/fake-backend";
import { DisputeList } from "@/components/disputes/dispute-list";
import { installDisputes } from "@/test/fake-disputes";
import { OverviewContent } from "./overview-content";

const nav = vi.hoisted(() => ({
  router: {
    replace: vi.fn<(href: string) => void>(),
    push: vi.fn<(href: string) => void>(),
    prefetch: vi.fn<(href: string) => void>(),
  },
  pathname: "/",
}));

// A plain link that doesn't make jsdom load another document.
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

let backend: FakeBackend;
let client: AuthClient;

beforeEach(() => {
  backend = createFakeBackend();
  client = createTab(backend, { timers: false });
  setAuthClientForTests(client);
  nav.pathname = "/";
  nav.router.replace.mockClear();
});

afterEach(() => {
  cleanup();
  setAuthClientForTests(null);
});

function renderDashboard(page = <OverviewContent />) {
  return render(<DashboardLayout>{page}</DashboardLayout>);
}

describe("protected dashboard", () => {
  it("checks the session first, then shows the administrator", async () => {
    backend.startSession();
    renderDashboard();
    expect(screen.getByText("Checking your session…")).toBeTruthy();

    expect(
      await screen.findByRole("heading", { name: "Welcome, Ada A." }),
    ).toBeTruthy();
    expect(screen.getByTestId("admin-name").textContent).toBe("Ada A.");
    expect(screen.getByTestId("admin-email").textContent).toBe(ADMIN_EMAIL);
    expect(screen.getByTestId("session-end").textContent).toMatch(
      /this sign-in ends at/,
    );
    expect(nav.router.replace).not.toHaveBeenCalled();
  });

  it("sends a visitor without a session to the sign-in page, remembering the page", async () => {
    nav.pathname = "/disputes";
    renderDashboard(<DisputeList />);
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith(
        "/login?next=%2Fdisputes",
      ),
    );
    expect(screen.queryByRole("heading", { name: "Disputes" })).toBeNull();
    expect(screen.getByText("Redirecting to sign-in…")).toBeTruthy();
  });

  it("an ended session sends the administrator to sign in again", async () => {
    backend.startSession();
    nav.pathname = "/disputes";
    renderDashboard(<DisputeList />);
    await screen.findByRole("heading", { name: "Disputes" });

    backend.endSessionOnServer();
    await act(async () => {
      await client.apiFetch("/admin/anything").catch(() => undefined);
    });
    expect(nav.router.replace).toHaveBeenCalledWith(
      "/login?next=%2Fdisputes&reason=expired",
    );
    expect(screen.queryByRole("heading", { name: "Disputes" })).toBeNull();
  });

  it("a temporary network failure offers a retry instead of signing out", async () => {
    backend.startSession();
    backend.failNext("/auth/web/refresh", "network");
    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByText("Can’t check your session")).toBeTruthy();
    expect(nav.router.replace).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Welcome, Ada A." }),
    ).toBeTruthy();
  });

  it("shows the email when the profile has no name", async () => {
    backend.startSession();
    backend.setUser({ ...ADMIN_USER, profile: null });
    renderDashboard();
    await screen.findByTestId("admin-name");
    expect(screen.getByTestId("admin-name").textContent).toBe(ADMIN_EMAIL);
  });

  it("shows names as plain text, never as HTML", async () => {
    backend.startSession();
    backend.setUser({
      ...ADMIN_USER,
      profile: {
        fullName: "x",
        displayName: '<img src=x onerror="alert(1)">',
        avatarUrl: null,
      },
    });
    renderDashboard();
    const name = await screen.findByTestId("admin-name");
    expect(name.textContent).toBe('<img src=x onerror="alert(1)">');
    expect(document.querySelector("img")).toBeNull();
  });

  it("the Disputes page loads its data only after the session check", async () => {
    backend.startSession();
    installDisputes(backend, []);
    nav.pathname = "/disputes";
    renderDashboard(<DisputeList />);
    expect(
      await screen.findByText(
        "No open disputes. Nothing is waiting for a decision.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Placeholder")).toBeNull();
    expect(backend.calls.map((call) => call.route)).toEqual([
      "/auth/web/refresh",
      "/auth/me",
      "/admin/disputes?state=open&page=1&pageSize=20",
    ]);
  });
});

describe("navigation and sign-out", () => {
  beforeEach(() => backend.startSession());

  it("marks the current page", async () => {
    nav.pathname = "/disputes";
    renderDashboard(<DisputeList />);
    const current = await screen.findByRole("link", { current: "page" });
    expect(current.textContent).toBe("Disputes");
    expect(
      screen.getByRole("link", { name: "Overview" }).getAttribute("href"),
    ).toBe("/");
  });

  it("keeps Disputes marked on a dispute's own page", async () => {
    nav.pathname = "/disputes/0b9f3a52-4c1e-4a8e-9d55-2f7c1e0a6b11";
    renderDashboard();
    const disputes = await screen.findByRole("link", { name: "Disputes" });
    expect(disputes.getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("link", { current: "page" })).toBeNull();
  });

  it("opens and closes the phone menu", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const toggle = await screen.findByRole("button", { name: "Open menu" });
    const menu = document.getElementById("dashboard-nav")!;
    expect(toggle.className).toMatch(/md:hidden/);
    expect(menu.className).toMatch(/\bhidden\b/);

    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(menu.className).not.toMatch(/(^|\s)hidden(\s|$)/);

    await user.keyboard("{Escape}");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await user.click(toggle);
    await user.click(screen.getByRole("link", { name: "Disputes" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("signs out on the server and goes to the sign-in page", async () => {
    const user = userEvent.setup();
    renderDashboard();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith(
        "/login?reason=signed-out",
      ),
    );
    expect(backend.callsTo("/auth/web/logout")).toHaveLength(1);
    expect(client.getState()).toEqual({
      status: "signed-out",
      reason: "signed-out",
    });
    expect(screen.queryByTestId("admin-name")).toBeNull();
  });

  it("says when sign-out couldn't reach the server", async () => {
    backend.failNext("/auth/web/logout", "network");
    const user = userEvent.setup();
    renderDashboard();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith(
        "/login?reason=signout-incomplete",
      ),
    );
  });
});
