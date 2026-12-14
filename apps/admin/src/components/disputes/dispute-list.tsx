"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DisputeApiError,
  type DisputeErrorKind,
  fetchDisputes,
} from "@/lib/disputes/api";
import {
  credits,
  dateTime,
  outcomeLabel,
  participantFor,
  ROLE_LABEL,
  sessionTime,
  universityLabel,
} from "@/lib/disputes/format";
import type {
  DisputeListItem,
  DisputePage,
  DisputeParticipant,
  DisputeState,
} from "@/lib/disputes/types";
import { loadErrorMessage } from "./messages";

export const PAGE_SIZE = 20;

interface Loaded {
  /** Which request this answers: state, page and reload count. */
  key: string;
  state: DisputeState;
  page: number;
  data?: DisputePage;
  error?: DisputeErrorKind;
}

/**
 * The dispute list. Loaded in the browser with the in-memory token; one
 * request per tab, page or refresh, and an answer that arrives after the
 * administrator moved on is ignored.
 */
export function DisputeList({
  initialState = "open",
}: {
  initialState?: DisputeState;
}) {
  const [state, setState] = useState<DisputeState>(initialState);
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const key = `${state}:${page}:${reloads}`;
  const loading = loaded?.key !== key;

  // Disputes list
  // Runs when the page opens, and after each click on a tab
  useEffect(() => {
    const controller = new AbortController();
    // Load the list from the server
    void fetchDisputes(state, page, PAGE_SIZE, controller.signal).then(
      (data) => {
        // Show the list
        if (!controller.signal.aborted) setLoaded({ key, state, page, data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          key,
          state,
          page,
          // Or remember the error
          error: error instanceof DisputeApiError ? error.kind : "unexpected",
        });
      },
    );
    return () => controller.abort();
    // Run again if the tab or the page number changes
  }, [key, state, page]);

  // While the same view refreshes, keep showing what was there.
  const shown = loaded?.state === state && loaded.page === page ? loaded : null;

  function changeState(next: string) {
    if (next !== "open" && next !== "resolved") return;
    setState(next);
    setPage(1);
  }

  const body = (
    <ListBody
      state={state}
      shown={shown}
      loading={loading}
      onRetry={() => setReloads((count) => count + 1)}
      onPage={setPage}
    />
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="font-heading text-xl font-semibold">Disputes</h1>
          <p className="max-w-prose text-sm text-muted-foreground">
            Open disputes are listed with the oldest report first. Their credits
            stay held until an administrator decides.
          </p>
        </div>
        {/* Refresh button, Open tab, Resolved tab and dispute link */}
        <Button
          variant="outline"
          // Refresh: load again
          onClick={() => setReloads((count) => count + 1)}
          disabled={loading}
        >
          <RefreshCw
            aria-hidden="true"
            className={loading ? "animate-spin" : undefined}
          />
          Refresh
        </Button>
      </div>

      {/* On click on a tab: change the list */}
      <Tabs value={state} onValueChange={changeState}>
        <TabsList aria-label="Which disputes">
          <TabsTrigger value="open">Open</TabsTrigger>
          <TabsTrigger value="resolved">Resolved</TabsTrigger>
        </TabsList>
        <TabsContent value="open">{body}</TabsContent>
        <TabsContent value="resolved">{body}</TabsContent>
      </Tabs>
    </div>
  );
}

function ListBody({
  state,
  shown,
  loading,
  onRetry,
  onPage,
}: {
  state: DisputeState;
  shown: Loaded | null;
  loading: boolean;
  onRetry: () => void;
  onPage: (page: number) => void;
}) {
  if (!shown) {
    return (
      <div className="grid gap-2" aria-busy="true">
        <output className="sr-only">Loading disputes…</output>
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} className="h-24 w-full" />
        ))}
      </div>
    );
  }

  if (shown.error) {
    const notLaunched = shown.error === "not-launched";
    return (
      <Alert variant={notLaunched ? "default" : "destructive"}>
        <AlertTitle>
          {notLaunched
            ? "Not available on this server yet"
            : "Couldn't load the disputes"}
        </AlertTitle>
        <AlertDescription className="grid gap-3">
          <p>{loadErrorMessage(shown.error)}</p>
          {shown.error !== "session-ended" && (
            <div>
              <Button variant="outline" onClick={onRetry} disabled={loading}>
                Try again
              </Button>
            </div>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  const data = shown.data!;
  const status = loading
    ? "Refreshing…"
    : data.total === 0
      ? ""
      : `${data.total} ${state} ${data.total === 1 ? "dispute" : "disputes"}`;

  return (
    <div className="grid gap-3" aria-busy={loading}>
      <output className="text-sm text-muted-foreground" aria-live="polite">
        {status}
      </output>

      {data.items.length === 0 ? (
        <EmptyList state={state} data={data} onPage={onPage} />
      ) : (
        <ul className="grid gap-2" aria-label={`${state} disputes`}>
          {data.items.map((item) => (
            <DisputeRow key={item.sessionId} item={item} />
          ))}
        </ul>
      )}

      {data.totalPages > 1 && (
        <nav
          aria-label="Pages"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <Button
            variant="outline"
            onClick={() => onPage(data.page - 1)}
            disabled={loading || data.page <= 1}
          >
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {data.page} of {data.totalPages}
          </span>
          <Button
            variant="outline"
            onClick={() => onPage(data.page + 1)}
            disabled={loading || data.page >= data.totalPages}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

function EmptyList({
  state,
  data,
  onPage,
}: {
  state: DisputeState;
  data: DisputePage;
  onPage: (page: number) => void;
}) {
  // The list got shorter since this page was chosen (e.g. after decisions).
  if (data.total > 0 && data.page > data.totalPages) {
    return (
      <Card>
        <CardContent className="grid gap-3">
          <p className="text-sm">
            This page is empty now, because the list has become shorter.
          </p>
          <div>
            <Button variant="outline" onClick={() => onPage(data.totalPages)}>
              Go to page {data.totalPages}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">
          {state === "open"
            ? "No open disputes. Nothing is waiting for a decision."
            : "No disputes have been resolved yet."}
        </p>
      </CardContent>
    </Card>
  );
}

function Person({
  title,
  person,
}: {
  title: string;
  person: DisputeParticipant;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{title}</dt>
      <dd className="truncate font-medium">{person.displayName}</dd>
      <dd className="truncate text-xs text-muted-foreground">
        {universityLabel(person.university)}
      </dd>
    </div>
  );
}

function DisputeRow({ item }: { item: DisputeListItem }) {
  const free = item.creditCost === 0;
  const reporter = participantFor(item.reportedBy, item);
  return (
    <li>
      <Card size="sm" className="transition-colors hover:bg-muted/40">
        <CardContent className="grid gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_minmax(0,1.2fr)] md:items-start">
          <div className="grid min-w-0 gap-1">
            <Link
              // A click on the name opens the detail page
              href={`/disputes/${item.sessionId}`}
              className="truncate font-medium underline-offset-4 hover:underline focus-visible:underline"
            >
              {item.skill.name}
            </Link>
            <span className="text-xs text-muted-foreground">
              {sessionTime(item.startsAt, item.endsAt)}
            </span>
            <span>
              {free ? (
                <Badge variant="secondary">Free session</Badge>
              ) : (
                <Badge variant="outline">{credits(item.creditCost)}</Badge>
              )}
            </span>
          </div>

          <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm">
            <Person title="Teacher" person={item.teacher} />
            <Person title="Learner" person={item.learner} />
          </dl>

          <dl className="grid min-w-0 gap-1 text-sm">
            <div>
              <dt className="sr-only">Reported</dt>
              <dd>
                Reported by the {ROLE_LABEL[item.reportedBy].toLowerCase()} (
                {reporter.displayName})
              </dd>
              <dd className="text-xs text-muted-foreground">
                {dateTime(item.reportedAt)}
              </dd>
            </div>
            <div>
              <dt className="sr-only">State</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                {item.state === "OPEN" ? (
                  <Badge>Open</Badge>
                ) : (
                  <>
                    <Badge variant="secondary">Resolved</Badge>
                    {item.outcome && (
                      <span className="text-xs">
                        {outcomeLabel(item.outcome, free)}
                      </span>
                    )}
                  </>
                )}
              </dd>
              {item.resolvedAt && (
                <dd className="text-xs text-muted-foreground">
                  {dateTime(item.resolvedAt)}
                  {item.resolvedBy &&
                    ` by ${item.resolvedBy.displayName ?? "an administrator without a profile name"}`}
                </dd>
              )}
            </div>
          </dl>
        </CardContent>
      </Card>
    </li>
  );
}
