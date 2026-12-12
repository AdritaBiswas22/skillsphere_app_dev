"use client";

import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAuthState } from "@/lib/auth/browser-auth";
import { adminName } from "./dashboard-shell";

const timeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** The overview: who is signed in and until when. No metrics yet (nothing invented). */
export function OverviewContent() {
  const auth = useAuthState();
  if (auth.status !== "signed-in") return null;
  return (
    <div className="grid max-w-2xl gap-4">
      <h1 className="font-heading text-xl font-semibold">
        Welcome, {adminName(auth.user)}
      </h1>
      <Card>
        <CardHeader>
          <CardTitle>Your session</CardTitle>
          <CardDescription data-testid="session-end">
            Signed in as {auth.user.email}. For security, this sign-in ends at{" "}
            {timeFormat.format(new Date(auth.sessionExpiresAt))}; then you sign
            in again.
          </CardDescription>
        </CardHeader>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Dashboard</CardTitle>
          <CardDescription>
            Dispute management is available under Disputes: review reported
            problems and decide them. Overview figures aren’t available yet.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
