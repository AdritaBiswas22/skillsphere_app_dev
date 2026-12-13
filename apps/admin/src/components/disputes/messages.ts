import type { DisputeErrorKind } from "@/lib/disputes/api";

/** What to tell the administrator when loading fails. Never the server's own message. */
export function loadErrorMessage(kind: DisputeErrorKind): string {
  switch (kind) {
    case "not-launched":
      return "Dispute management isn't switched on for this server yet. It becomes available when Phase 12 is launched.";
    case "not-found":
      return "This dispute doesn't exist, or the link is wrong.";
    case "session-ended":
      return "Your sign-in has ended. Taking you to the sign-in page…";
    case "network":
      return "The server couldn't be reached. Check your connection and try again.";
    case "server":
      return "The server had a problem. Try again in a moment.";
    case "rate-limited":
      return "Too many requests in a short time. Wait a minute, then try again.";
    case "forbidden":
      return "This account can't open this page.";
    default:
      return "The server sent an answer the dashboard didn't expect. Try again; if it keeps happening, the dashboard may need an update.";
  }
}

/** What to tell the administrator when a decision isn't accepted. */
export function resolveErrorMessage(kind: DisputeErrorKind): string {
  switch (kind) {
    case "already-resolved":
      return "This dispute had already been resolved, by another administrator or by an earlier attempt whose answer didn't arrive. Your request changed nothing. The decision on record is shown below.";
    case "refused":
      return "The server refused this decision and nothing was changed. Reload the dispute and check it before trying again.";
    case "outcome-not-allowed":
      return "Half and half isn't possible for a free session. Choose whether the session took place.";
    case "own-session":
      return "You took part in this session, so another administrator must decide it.";
    case "invalid-input":
      return "The server didn't accept the notes. Check them and try again.";
    case "not-found":
      return "This dispute no longer exists. Go back to the list.";
    case "network":
    case "server":
      return "The answer didn't arrive, so it isn't known whether the decision was saved. Reload the dispute to check before trying again.";
    default:
      return loadErrorMessage(kind);
  }
}
