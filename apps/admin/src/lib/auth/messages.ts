import type { AuthErrorKind, TemporaryProblem } from "./auth-client";
import type { LoginReason } from "./redirect";

/**
 * What the administrator reads. Deliberately the same text for a wrong
 * password, an unknown email, a student account and a suspended, deactivated
 * or unverified account, so the page never tells which one it was.
 */
export const SIGN_IN_FAILED =
  "The email or password is incorrect, or this account can’t use the admin dashboard.";

export function signInErrorMessage(kind: AuthErrorKind): string {
  switch (kind) {
    case "credentials":
    case "invalid-request":
      return SIGN_IN_FAILED;
    case "rate-limited":
      return "Too many sign-in attempts. Please wait a minute and try again.";
    case "network":
      return "The SkillSphere server can’t be reached. Check your connection and try again.";
    case "origin":
      return "This dashboard address isn’t allowed to sign in. Please contact the SkillSphere team.";
    default:
      return "Something went wrong on the server. Please try again.";
  }
}

export function problemMessage(problem: TemporaryProblem | "origin"): string {
  switch (problem) {
    case "network":
      return "The SkillSphere server can’t be reached right now. Your session may still be valid.";
    case "rate-limited":
      return "Too many requests. Please wait a minute, then try again.";
    case "origin":
      return "This dashboard address isn’t allowed to use the API. Please contact the SkillSphere team.";
    default:
      return "The server had a problem. Please try again in a moment.";
  }
}

export function loginReasonMessage(reason: LoginReason): {
  text: string;
  tone: "info" | "warning";
} {
  switch (reason) {
    case "expired":
      return {
        text: "Your session has ended. Please sign in again.",
        tone: "info",
      };
    case "signed-out":
      return { text: "You have signed out.", tone: "info" };
    case "signout-incomplete":
      return {
        text: "You are signed out in this browser, but the server couldn’t be reached to end the session. Try again when you are online.",
        tone: "warning",
      };
  }
}
