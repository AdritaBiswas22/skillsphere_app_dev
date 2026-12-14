"use client";

import Link from "next/link";
import { ArrowLeftIcon, EyeIcon, LockIcon, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DisputeApiError,
  type DisputeErrorKind,
  fetchDispute,
} from "@/lib/disputes/api";
import {
  CREDIT_TYPE_LABEL,
  credits,
  dateTime,
  outcomeLabel,
  participantFor,
  ROLE_LABEL,
  sessionTime,
  signedAmount,
  universityLabel,
} from "@/lib/disputes/format";
import type {
  DisputeCreditRow,
  DisputeDetail,
  DisputeParticipantDetail,
} from "@/lib/disputes/types";
import { loadErrorMessage, resolveErrorMessage } from "./messages";
import { ResolveForm } from "./resolve-form";

/** Ledger rows only a decision creates on a disputed session (via credits.settle). */
const SETTLEMENT_TYPES = new Set(["REFUND", "SETTLEMENT", "TRANSFER"]);

const STATUS_LABEL: Record<string, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

interface Loaded {
  key: number;
  data?: DisputeDetail;
  error?: DisputeErrorKind;
}

type Notice = { tone: "saved" | "already"; text: string };

/**
 * One dispute, with the reason and emails (administrators, this page only).
 * Loaded in the browser with the in-memory token.
 */
export function DisputeDetailView({ sessionId }: { sessionId: string }) {
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const loading = loaded?.key !== reloads;

  // Dispute page: load one dispute
  useEffect(() => {
    const controller = new AbortController();
    // Load this dispute from the server
    void fetchDispute(sessionId, controller.signal).then(
      (data) => {
        // Show it
        if (!controller.signal.aborted) setLoaded({ key: reloads, data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const kind =
          error instanceof DisputeApiError ? error.kind : "unexpected";
        // A failed reload keeps what was shown, marked as possibly out of date.
        setLoaded((previous) => ({
          key: reloads,
          data: previous?.data,
          error: kind,
        }));
      },
    );
    return () => controller.abort();
    // “Reload” runs it again
  }, [sessionId, reloads]);

  function reload() {
    setReloads((count) => count + 1);
  }

  const backHref =
    loaded?.data?.state === "RESOLVED"
      ? "/disputes?state=resolved"
      : "/disputes";

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button asChild variant="ghost" size="sm">
        <Link href={backHref}>
          <ArrowLeftIcon aria-hidden="true" />
          All disputes
        </Link>
      </Button>
      <Button variant="outline" onClick={reload} disabled={loading}>
        <RefreshCw
          aria-hidden="true"
          className={loading ? "animate-spin" : undefined}
        />
        Reload
      </Button>
    </div>
  );

  if (!loaded?.data && (!loaded || loading)) {
    return (
      <div className="grid gap-4" aria-busy="true">
        {header}
        <output className="sr-only">Loading the dispute…</output>
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
        <Skeleton className="h-48" />
      </div>
    );
  }

  if (!loaded.data) {
    const error = loaded.error ?? "unexpected";
    return (
      <div className="grid gap-4">
        {header}
        <Alert variant={error === "not-launched" ? "default" : "destructive"}>
          <AlertTitle>Couldn&apos;t load this dispute</AlertTitle>
          <AlertDescription>
            <p>{loadErrorMessage(error)}</p>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const dispute = loaded.data;
  return (
    <div className="grid gap-4" aria-busy={loading}>
      {header}
      {loading && <output className="sr-only">Reloading…</output>}
      {loaded.error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t reload</AlertTitle>
          <AlertDescription>
            <p>
              {loadErrorMessage(loaded.error)} The details below may be out of
              date.
            </p>
          </AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert variant={notice.tone === "saved" ? "default" : "destructive"}>
          <AlertTitle>
            {notice.tone === "saved" ? "Decision saved" : "Already resolved"}
          </AlertTitle>
          <AlertDescription>
            <p>{notice.text}</p>
          </AlertDescription>
        </Alert>
      )}

      {/* Dispute page: the cards */}
      {/* The title with the status */}
      <DisputeSummary dispute={dispute} />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* The card with the session */}
        <SessionCard dispute={dispute} />
        {/* The card with the report and the reason */}
        <ReportCard dispute={dispute} />
      </div>

      {/* The card with both students */}
      <ParticipantsCard dispute={dispute} />

      {/* Saved decision */}
      {/* Already decided? Show the decision. Else show the form */}
      {dispute.resolution ? (
        <DecisionCard dispute={dispute} />
      ) : (
        <ResolveForm
          key={`${dispute.sessionId}:${loaded.key}`}
          dispute={dispute}
          onReload={reload}
          onResolved={(after) => {
            // Use the answer of the server
            setLoaded({ key: reloads, data: after });
            // Show the message “Decision saved”
            setNotice({
              tone: "saved",
              text: "The server recorded the decision and moved the credits shown below. Both students will be notified.",
            });
          }}
          onAlreadyResolved={() => {
            setNotice({
              tone: "already",
              text: resolveErrorMessage("already-resolved"),
            });
            reload();
          }}
        />
      )}

      <CreditHistoryCard dispute={dispute} />
    </div>
  );
}

function DisputeSummary({ dispute }: { dispute: DisputeDetail }) {
  return (
    <div className="grid gap-2">
      <h1 className="font-heading text-xl font-semibold break-words">
        {dispute.skill.name}
      </h1>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {dispute.state === "OPEN" ? (
          <Badge>Open dispute</Badge>
        ) : (
          <Badge variant="secondary">Resolved</Badge>
        )}
        <Badge variant="outline">
          Session: {STATUS_LABEL[dispute.status] ?? dispute.status}
        </Badge>
        {dispute.creditCost === 0 ? (
          <Badge variant="secondary">Free session</Badge>
        ) : (
          <Badge variant="outline">{credits(dispute.creditCost)}</Badge>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function SessionCard({ dispute }: { dispute: DisputeDetail }) {
  const { timeline } = dispute;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Session</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label="Time (session's time zone)">
            {sessionTime(dispute.startsAt, dispute.endsAt, dispute.timezone)}
          </Field>
          <Field label="Session time zone">{dispute.timezone}</Field>
          <Field label="Price">
            {dispute.creditCost === 0
              ? "Free (booked before the credit launch)"
              : credits(dispute.creditCost)}
          </Field>
          <Field label="Held for this session now">
            {credits(dispute.heldNow)}
          </Field>
          <Field label="Booked">{dateTime(timeline.bookedAt)}</Field>
          <Field label="Last change">{dateTime(timeline.updatedAt)}</Field>
          <Field label="Teacher confirmed it took place">
            {timeline.teacherConfirmedAt
              ? dateTime(timeline.teacherConfirmedAt)
              : "No"}
          </Field>
          <Field label="Learner confirmed it took place">
            {timeline.learnerConfirmedAt
              ? dateTime(timeline.learnerConfirmedAt)
              : "No"}
          </Field>
        </dl>
      </CardContent>
    </Card>
  );
}

function ReportCard({ dispute }: { dispute: DisputeDetail }) {
  const reporter = participantFor(dispute.reportedBy, dispute);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Report</h2>
        </CardTitle>
        <CardDescription>
          Reported by the {ROLE_LABEL[dispute.reportedBy].toLowerCase()},{" "}
          {reporter.displayName}, on {dateTime(dispute.reportedAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <LockIcon aria-hidden="true" className="size-3.5" />
          Reason: visible to administrators only, on this page
        </div>
        {dispute.reason ? (
          <p
            data-testid="dispute-reason"
            className="rounded-md border p-3 break-words whitespace-pre-wrap"
          >
            {dispute.reason}
          </p>
        ) : (
          <p className="text-muted-foreground">No reason was given.</p>
        )}
      </CardContent>
    </Card>
  );
}

function ParticipantBlock({
  title,
  person,
}: {
  title: string;
  person: DisputeParticipantDetail;
}) {
  return (
    <section
      aria-label={`${title}: ${person.displayName}`}
      className="grid gap-2 rounded-lg border p-3"
    >
      <div>
        <p className="text-xs text-muted-foreground">{title}</p>
        <p className="font-medium break-words">{person.displayName}</p>
      </div>
      <dl className="grid gap-2 text-sm">
        <Field label="University">{universityLabel(person.university)}</Field>
        <Field label="Email (administrators only)">{person.email}</Field>
        <Field label="Credits available now">
          {credits(person.balance.available)}
        </Field>
        <Field label="Credits held now (all sessions)">
          {credits(person.balance.held)}
        </Field>
      </dl>
    </section>
  );
}

function ParticipantsCard({ dispute }: { dispute: DisputeDetail }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Students</h2>
        </CardTitle>
        <CardDescription>
          Email addresses are shown only here, to contact the students about
          this dispute if needed.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-2">
        <ParticipantBlock title="Teacher" person={dispute.teacher} />
        <ParticipantBlock title="Learner" person={dispute.learner} />
      </CardContent>
    </Card>
  );
}

function CreditRows({
  rows,
  dispute,
  caption,
}: {
  rows: DisputeCreditRow[];
  dispute: DisputeDetail;
  caption: string;
}) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Student</TableHead>
            <TableHead>Movement</TableHead>
            <TableHead className="text-right">Available</TableHead>
            <TableHead className="text-right">Held</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{dateTime(row.createdAt)}</TableCell>
              <TableCell>
                {participantFor(row.participant, dispute).displayName}{" "}
                <span className="text-muted-foreground">
                  ({ROLE_LABEL[row.participant].toLowerCase()})
                </span>
              </TableCell>
              <TableCell>{CREDIT_TYPE_LABEL[row.type]}</TableCell>
              <TableCell className="text-right tabular-nums">
                {signedAmount(row.availableChange)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {signedAmount(row.heldChange)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function CreditHistoryCard({ dispute }: { dispute: DisputeDetail }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Credit history of this session</h2>
        </CardTitle>
        <CardDescription>
          Every credit movement recorded for this session, oldest first.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {dispute.credits.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {dispute.creditCost === 0
              ? "None: the session was free."
              : "No credit movements are recorded for this session."}
          </p>
        ) : (
          <CreditRows
            rows={dispute.credits}
            dispute={dispute}
            caption="Credit history of this session"
          />
        )}
      </CardContent>
    </Card>
  );
}

function DecisionCard({ dispute }: { dispute: DisputeDetail }) {
  const resolution = dispute.resolution!;
  const free = dispute.creditCost === 0;
  const moved = dispute.credits.filter((row) => SETTLEMENT_TYPES.has(row.type));
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Decision</h2>
        </CardTitle>
        <CardDescription>
          Final. Recorded {dateTime(resolution.resolvedAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid gap-3 sm:grid-cols-3">
          <Field label="Outcome">
            <span className="font-medium">
              {outcomeLabel(resolution.outcome, free)}
            </span>
          </Field>
          <Field label="Session is now">
            {STATUS_LABEL[dispute.status] ?? dispute.status}
          </Field>
          <Field label="Decided by (administrators only)">
            {resolution.resolvedBy.displayName ??
              "An administrator without a profile name"}
            <span className="block text-xs text-muted-foreground">
              Students see &ldquo;SkillSphere team&rdquo;.
            </span>
          </Field>
        </dl>

        <section
          aria-labelledby="public-note-heading"
          className="grid gap-2 rounded-lg border p-3"
        >
          <h3
            id="public-note-heading"
            className="flex items-center gap-2 text-sm font-medium"
          >
            <EyeIcon aria-hidden="true" className="size-4" />
            Note to both students
          </h3>
          <p
            data-testid="public-note"
            className="break-words whitespace-pre-wrap"
          >
            {resolution.note}
          </p>
        </section>

        <section
          aria-labelledby="private-note-heading"
          className="grid gap-2 rounded-lg border border-dashed border-amber-500/60 bg-amber-500/5 p-3"
        >
          <h3
            id="private-note-heading"
            className="flex items-center gap-2 text-sm font-medium"
          >
            <LockIcon aria-hidden="true" className="size-4" />
            Internal note: administrators only, never shown to students
          </h3>
          {resolution.privateNote ? (
            <p
              data-testid="private-note"
              className="break-words whitespace-pre-wrap"
            >
              {resolution.privateNote}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No internal note.</p>
          )}
        </section>

        <section aria-labelledby="settlement-heading" className="grid gap-2">
          <h3 id="settlement-heading" className="text-sm font-medium">
            Credits moved by this decision
          </h3>
          {moved.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {free
                ? "None: the session was free."
                : "No credit movements are recorded for this decision."}
            </p>
          ) : (
            <CreditRows
              rows={moved}
              dispute={dispute}
              caption="Credits moved by this decision"
            />
          )}
          <p className="text-xs text-muted-foreground">
            Still held for this session: {credits(dispute.heldNow)}. Balances
            now: {dispute.teacher.displayName} (teacher){" "}
            {credits(dispute.teacher.balance.available)} available;{" "}
            {dispute.learner.displayName} (learner){" "}
            {credits(dispute.learner.balance.available)} available.
          </p>
        </section>
      </CardContent>
    </Card>
  );
}
