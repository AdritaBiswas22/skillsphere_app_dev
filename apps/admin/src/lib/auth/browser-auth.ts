"use client";

import { useSyncExternalStore } from "react";
import { API_BASE_URL } from "@/lib/config";
import {
  type AuthClient,
  type AuthClientDeps,
  type AuthState,
  createAuthClient,
} from "./auth-client";

/** The real browser pieces: fetch, timers, navigator.locks and BroadcastChannel. */
export function browserDeps(): AuthClientDeps {
  return {
    apiBaseUrl: API_BASE_URL,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    withLock: (name, fn) =>
      typeof navigator !== "undefined" && navigator.locks
        ? navigator.locks.request(name, fn)
        : fn(),
    openChannel: (name) =>
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(name),
  };
}

let client: AuthClient | null = null;

/** The one sign-in state of this tab (created on first use, in the browser only). */
export function getAuthClient(): AuthClient {
  client ??= createAuthClient(browserDeps());
  return client;
}

/** For tests: use a client built with fake dependencies. */
export function setAuthClientForTests(next: AuthClient | null) {
  client = next;
}

const SERVER_STATE: AuthState = { status: "unknown" };

/** The current sign-in state; re-renders when it changes. */
export function useAuthState(): AuthState {
  return useSyncExternalStore(
    (listener) => getAuthClient().subscribe(listener),
    () => getAuthClient().getState(),
    () => SERVER_STATE,
  );
}
