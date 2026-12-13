import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAuthClientForTests } from "@/lib/auth/browser-auth";
import { SIGN_IN_FAILED } from "@/lib/auth/messages";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  apiError,
  createFakeBackend,
  createTab,
  type FakeBackend,
} from "@/test/fake-backend";
import { LoginForm } from "./login-form";

const nav = vi.hoisted(() => ({
  router: {
    replace: vi.fn<(href: string) => void>(),
    push: vi.fn<(href: string) => void>(),
    prefetch: vi.fn<(href: string) => void>(),
  },
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => "/login",
}));

let backend: FakeBackend;

beforeEach(() => {
  backend = createFakeBackend();
  setAuthClientForTests(createTab(backend, { timers: false }));
  nav.search = "";
  nav.router.replace.mockClear();
});

afterEach(() => {
  cleanup();
  setAuthClientForTests(null);
});

async function signIn(email: string, password: string) {
  const user = userEvent.setup();
  render(<LoginForm />);
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("admin sign-in form", () => {
  it("signs in and opens the dashboard", async () => {
    await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(nav.router.replace).toHaveBeenCalledWith("/");
    expect(backend.callsTo("/auth/web/login")).toHaveLength(1);
  });

  it("returns to the requested dashboard page", async () => {
    nav.search = "next=%2Fdisputes";
    await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(nav.router.replace).toHaveBeenCalledWith("/disputes");
  });

  it("never redirects to another site", async () => {
    nav.search = "next=https%3A%2F%2Fevil.test";
    await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect(nav.router.replace).toHaveBeenCalledWith("/");
    expect(nav.router.replace).not.toHaveBeenCalledWith(
      expect.stringContaining("evil"),
    );
  });

  it("shows one general message for a wrong password", async () => {
    await signIn(ADMIN_EMAIL, "wrong-password-123");
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      SIGN_IN_FAILED,
    );
    expect(nav.router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["a student", "ROLE_NOT_ALLOWED"],
    ["a suspended account", "ACCOUNT_SUSPENDED"],
    ["an unverified account", "EMAIL_NOT_VERIFIED"],
  ])(
    "shows the same message for %s (never says which)",
    async (_label, code) => {
      backend.refuseLoginWith(apiError(403, code));
      await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(SIGN_IN_FAILED);
      expect(document.body.textContent).not.toMatch(
        /student|suspend|verif|Server message/i,
      );
    },
  );

  it("explains a network failure without calling it a wrong password", async () => {
    backend.failNext("/auth/web/login", "network");
    await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/can’t be reached/);
  });

  it("explains the rate limit", async () => {
    backend.failNext("/auth/web/login", () => apiError(429, "RATE_LIMITED"));
    await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Too many sign-in attempts/,
    );
  });

  it("checks the fields before sending anything", async () => {
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter your email address.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe(
      "true",
    );

    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it("sends only one request when the button is pressed repeatedly", async () => {
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText("Email"), ADMIN_EMAIL);
    await user.type(screen.getByLabelText("Password"), ADMIN_PASSWORD);
    const button = screen.getByRole("button", { name: "Sign in" });
    fireEvent.click(button);
    // Right after the first press the button is disabled and says so.
    expect(button).toHaveProperty("disabled", true);
    expect(button.textContent).toMatch(/Signing in/);
    fireEvent.click(button);
    // Even a form submitted again directly (e.g. Enter) is ignored.
    const form = button.closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await vi.waitFor(() =>
      expect(nav.router.replace).toHaveBeenCalledWith("/"),
    );
    expect(backend.callsTo("/auth/web/login")).toHaveLength(1);
  });

  it("shows and hides the password", async () => {
    const user = userEvent.setup();
    render(<LoginForm />);
    const password = screen.getByLabelText("Password");
    expect(password.getAttribute("type")).toBe("password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password.getAttribute("type")).toBe("text");
    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password.getAttribute("type")).toBe("password");
  });

  it("offers no registration, student or social sign-in links", () => {
    render(<LoginForm />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(
      /register|sign up|google|student/i,
    );
  });

  it("says when the session has ended", () => {
    nav.search = "reason=expired";
    render(<LoginForm />);
    expect(screen.getByRole("note").textContent).toMatch(
      /Your session has ended/,
    );
  });

  it("ignores an unknown reason in the URL", () => {
    nav.search = "reason=%3Cimg%20src%3Dx%3E";
    render(<LoginForm />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  it("can retry an incomplete sign-out", async () => {
    nav.search = "reason=signout-incomplete";
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.click(
      screen.getByRole("button", { name: "Try signing out again" }),
    );
    expect(backend.callsTo("/auth/web/logout")).toHaveLength(1);
    expect(nav.router.replace).toHaveBeenCalledWith("/login?reason=signed-out");
  });
});
