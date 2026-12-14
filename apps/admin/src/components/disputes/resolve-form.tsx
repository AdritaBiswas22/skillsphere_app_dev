"use client";

import { EyeIcon, LockIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import {
  DisputeApiError,
  type DisputeErrorKind,
  resolveDispute,
} from "@/lib/disputes/api";
import {
  cleanNote,
  credits,
  hasControlCharacters,
  noteLength,
  OUTCOME_TEXT,
  outcomeLabel,
} from "@/lib/disputes/format";
import {
  DISPUTE_OUTCOMES,
  type DisputeDetail,
  type DisputeOutcome,
  type DisputeSettlementAmounts,
  NOTE_MAX,
  PRIVATE_NOTE_MAX,
} from "@/lib/disputes/types";
import { resolveErrorMessage } from "./messages";

interface FieldErrors {
  outcome?: string;
  note?: string;
  privateNote?: string;
}

function checkNote(
  cleaned: string,
  max: number,
  required: boolean,
): string | undefined {
  if (required && cleaned === "") return "Write a note for both students.";
  const length = noteLength(cleaned);
  if (length > max) {
    return `This note is ${length} characters long; the limit is ${max}.`;
  }
  if (hasControlCharacters(cleaned)) {
    return "This note contains invisible control characters that can't be saved. Retype the affected text.";
  }
  return undefined;
}

/**
 * The server's amounts for one decision (decision F), or null when the server
 * sent none. A lookup only: no amount is ever worked out in the dashboard.
 */
function serverAmounts(
  dispute: DisputeDetail,
  outcome: DisputeOutcome | null,
): DisputeSettlementAmounts | null {
  return outcome ? (dispute.settlementPreview?.[outcome] ?? null) : null;
}

/**
 * Who gets what for one decision, exactly as the server sent it
 * (settlementPreview): the held total and both students' amounts, each
 * labelled with the student's role and name.
 */
function ServerAmounts({
  dispute,
  amounts,
}: {
  dispute: DisputeDetail;
  amounts: DisputeSettlementAmounts;
}) {
  return (
    <>
      <div>
        <dt className="text-muted-foreground">
          Credits held for this session now
        </dt>
        <dd className="font-medium" data-testid="amount-held">
          {credits(dispute.settlementPreview!.held)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          Back to the learner, {dispute.learner.displayName}
        </dt>
        <dd className="font-medium" data-testid="amount-learner">
          {credits(amounts.toLearner)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          To the teacher, {dispute.teacher.displayName}
        </dt>
        <dd className="font-medium" data-testid="amount-teacher">
          {credits(amounts.toTeacher)}
        </dd>
      </div>
    </>
  );
}

/**
 * The decision form (decisions A–F, K). Nothing changes until the server
 * confirms: the credits are moved by the server, and the screen shows the
 * result it returns.
 */
export function ResolveForm({
  dispute,
  onResolved,
  onAlreadyResolved,
  onReload,
}: {
  dispute: DisputeDetail;
  onResolved: (after: DisputeDetail) => void;
  onAlreadyResolved: () => void;
  onReload: () => void;
}) {
  const ids = useId();
  const free = dispute.creditCost === 0;
  const preview = dispute.settlementPreview;
  // With the server's preview, exactly the outcomes it gives amounts for
  // (no half and half for a free session). Without one, the outcomes are
  // still listed, but none can be confirmed.
  const outcomes = DISPUTE_OUTCOMES.filter((outcome) =>
    preview
      ? preview[outcome] !== null
      : !free || OUTCOME_TEXT[outcome].free !== null,
  );

  const [outcome, setOutcome] = useState<DisputeOutcome | null>(null);
  const [note, setNote] = useState("");
  const [privateNote, setPrivateNote] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<DisputeErrorKind | null>(null);
  const sending = useRef(false);

  const cleanedNote = cleanNote(note);
  const cleanedPrivate = cleanNote(privateNote);
  const chosen = serverAmounts(dispute, outcome);

  // Review decision button
  function review(event: React.FormEvent<HTMLFormElement>) {
    // Do not load the page again
    event.preventDefault();
    if (sending.current || !preview) return;
    // Check: is an outcome chosen? Is the note written?
    const found: FieldErrors = {
      outcome: outcome ? undefined : "Choose an outcome.",
      note: checkNote(cleanedNote, NOTE_MAX, true),
      privateNote: checkNote(cleanedPrivate, PRIVATE_NOTE_MAX, false),
    };
    // Show the mistakes under the fields
    setErrors(found);
    if (!found.outcome && !found.note && !found.privateNote) {
      setFailure(null);
      // All good: open the confirm window
      setConfirming(true);
    }
  }

  async function confirm() {
    // Never without the server's exact amounts for this decision.
    // Confirm decision button: what it does
    // Stop a double click
    if (sending.current || !outcome || !serverAmounts(dispute, outcome)) {
      return;
    }
    sending.current = true;
    // Switch the button off
    setPending(true);
    setFailure(null);
    try {
      // Send the decision to the server
      const after = await resolveDispute(dispute.sessionId, {
        outcome,
        note: cleanedNote,
        privateNote: cleanedPrivate === "" ? null : cleanedPrivate,
      });
      setConfirming(false);
      // Show the saved decision on the page
      onResolved(after);
    } catch (error) {
      const kind = error instanceof DisputeApiError ? error.kind : "unexpected";
      setConfirming(false);
      // Another admin was faster: load the new state
      if (kind === "already-resolved") onAlreadyResolved();
      else setFailure(kind);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const noteHelp = `${ids}-note-help`;
  const noteError = `${ids}-note-error`;
  const privateHelp = `${ids}-private-help`;
  const privateError = `${ids}-private-error`;
  const outcomeError = `${ids}-outcome-error`;
  const outcomeLegend = `${ids}-outcome-legend`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Decide this dispute</h2>
        </CardTitle>
        <CardDescription>
          The server moves the credits and records the decision in one step. A
          decision is final: it can&apos;t be changed or undone from the
          dashboard.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={review} className="grid gap-5">
          {failure && (
            <Alert variant="destructive">
              <AlertTitle>The decision wasn&apos;t saved</AlertTitle>
              <AlertDescription className="grid gap-3">
                <p>{resolveErrorMessage(failure)}</p>
                <div>
                  <Button type="button" variant="outline" onClick={onReload}>
                    Reload dispute
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {!preview && (
            <Alert variant="destructive">
              <AlertTitle>
                Exact credit amounts aren&apos;t available
              </AlertTitle>
              <AlertDescription className="grid gap-3">
                <p>
                  The server didn&apos;t send the exact credits each student
                  would get, so a decision can&apos;t be confirmed until the
                  dispute is reloaded with them. If this keeps happening, the
                  credits held for this session may not match its cost: check
                  the credit history below.
                </p>
                <div>
                  <Button type="button" variant="outline" onClick={onReload}>
                    Reload dispute
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <fieldset className="grid gap-3" disabled={pending}>
            <legend id={outcomeLegend} className="mb-2 font-medium">
              Outcome
            </legend>
            {free && (
              <p className="text-sm text-muted-foreground">
                This session was free, so no credits move. Choose whether it
                took place.
              </p>
            )}
            {preview && (
              <p className="text-sm">
                Credits held for this session now:{" "}
                <span className="font-medium">{credits(preview.held)}</span>{" "}
                <span className="text-muted-foreground">
                  (the amounts below are the server&apos;s, exactly as it will
                  pay them out)
                </span>
              </p>
            )}
            {/* Outcome buttons */}
            {/* The three round buttons */}
            <RadioGroup
              aria-labelledby={outcomeLegend}
              aria-describedby={errors.outcome ? outcomeError : undefined}
              aria-invalid={errors.outcome ? true : undefined}
              value={outcome ?? ""}
              // On click: remember this outcome
              onValueChange={(value) => setOutcome(value as DisputeOutcome)}
            >
              {/* One line for every possible outcome */}
              {outcomes.map((value) => {
                const text = OUTCOME_TEXT[value];
                const itemId = `${ids}-outcome-${value}`;
                // The exact credits from the server
                const amounts = serverAmounts(dispute, value);
                return (
                  <div
                    key={value}
                    className="flex gap-3 rounded-lg border p-3 has-data-checked:border-primary"
                  >
                    <RadioGroupItem
                      id={itemId}
                      value={value}
                      aria-describedby={`${itemId}-text`}
                      className="mt-0.5"
                    />
                    <div className="grid gap-1">
                      <Label htmlFor={itemId}>
                        {outcomeLabel(value, free)}
                      </Label>
                      <p
                        id={`${itemId}-text`}
                        className="text-sm text-muted-foreground"
                      >
                        {free && text.free ? text.free.text : text.paid}
                      </p>
                      {amounts && (
                        <p
                          className="text-sm"
                          data-testid={`option-amounts-${value}`}
                        >
                          Learner gets back {credits(amounts.toLearner)} ·
                          Teacher receives {credits(amounts.toTeacher)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </RadioGroup>
            {free && (
              <p className="text-xs text-muted-foreground">
                Half and half isn&apos;t offered: a free session either took
                place or it didn&apos;t.
              </p>
            )}
            {errors.outcome && (
              <p id={outcomeError} className="text-sm text-destructive">
                {errors.outcome}
              </p>
            )}
            <div aria-live="polite">
              {outcome && chosen && (
                <section
                  aria-label="Credits for the chosen outcome"
                  className="rounded-lg border bg-muted/40 p-3 text-sm"
                >
                  <p className="mb-2 font-medium">
                    {outcomeLabel(outcome, free)}: credits as the server will
                    pay them out
                  </p>
                  <dl className="grid gap-2 sm:grid-cols-3">
                    <ServerAmounts dispute={dispute} amounts={chosen} />
                  </dl>
                </section>
              )}
            </div>
          </fieldset>

          <div className="grid gap-2 rounded-lg border p-3">
            <Label htmlFor={`${ids}-note`} className="flex items-center gap-2">
              <EyeIcon aria-hidden="true" />
              Note to both students (required)
            </Label>
            <p id={noteHelp} className="text-xs text-muted-foreground">
              Both students see this note in the app, signed &ldquo;SkillSphere
              team&rdquo;. Explain the decision; don&apos;t include private
              details. {noteLength(cleanedNote)} / {NOTE_MAX} characters.
            </p>
            <Textarea
              id={`${ids}-note`}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={pending}
              rows={4}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby={
                errors.note ? `${noteHelp} ${noteError}` : noteHelp
              }
            />
            {errors.note && (
              <p id={noteError} className="text-sm text-destructive">
                {errors.note}
              </p>
            )}
          </div>

          <div className="grid gap-2 rounded-lg border border-dashed border-amber-500/60 bg-amber-500/5 p-3">
            <Label
              htmlFor={`${ids}-private`}
              className="flex items-center gap-2"
            >
              <LockIcon aria-hidden="true" />
              Internal note (optional, administrators only)
            </Label>
            <p id={privateHelp} className="text-xs text-muted-foreground">
              Never shown to students. It is kept with the decision in the audit
              record. Write only what the decision needs, with no further
              personal details. {noteLength(cleanedPrivate)} /{" "}
              {PRIVATE_NOTE_MAX} characters.
            </p>
            <Textarea
              id={`${ids}-private`}
              value={privateNote}
              onChange={(event) => setPrivateNote(event.target.value)}
              disabled={pending}
              rows={3}
              aria-invalid={errors.privateNote ? true : undefined}
              aria-describedby={
                errors.privateNote
                  ? `${privateHelp} ${privateError}`
                  : privateHelp
              }
            />
            {errors.privateNote && (
              <p id={privateError} className="text-sm text-destructive">
                {errors.privateNote}
              </p>
            )}
          </div>

          <div>
            <Button type="submit" disabled={pending || !preview}>
              Review decision…
            </Button>
          </div>
        </form>
      </CardContent>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!sending.current) setConfirming(open);
        }}
      >
        {outcome && (
          <AlertDialogContent className="data-[size=default]:sm:max-w-lg">
            <AlertDialogHeader>
              <AlertDialogTitle>Confirm this decision</AlertDialogTitle>
              <AlertDialogDescription>
                This is final. It can&apos;t be changed or undone from the
                dashboard.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Outcome</dt>
                <dd className="font-medium">{outcomeLabel(outcome, free)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  What this outcome does
                </dt>
                <dd>
                  {free && OUTCOME_TEXT[outcome].free
                    ? OUTCOME_TEXT[outcome].free.text
                    : OUTCOME_TEXT[outcome].paid}
                </dd>
              </div>
              {free && (
                <div>
                  <dt className="text-muted-foreground">Credits</dt>
                  <dd>No credits move: the session was free.</dd>
                </div>
              )}
              {chosen ? (
                <ServerAmounts dispute={dispute} amounts={chosen} />
              ) : (
                <div>
                  <dt className="text-muted-foreground">Credits</dt>
                  <dd>
                    Exact amounts aren&apos;t available, so this decision
                    can&apos;t be confirmed.
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">
                  Note both students will see
                </dt>
                <dd className="max-h-32 overflow-y-auto rounded-md border p-2 break-words whitespace-pre-wrap">
                  {cleanedNote}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Internal note</dt>
                <dd>
                  {cleanedPrivate === ""
                    ? "None"
                    : "Included (administrators only)"}
                </dd>
              </div>
            </dl>
            <AlertDialogFooter>
              {/* Go back button and Confirm decision button */}
              {/* Go back changes nothing */}
              <AlertDialogCancel disabled={pending}>Go back</AlertDialogCancel>
              <Button
                // On click: run confirm()
                onClick={() => void confirm()}
                disabled={pending || !chosen}
              >
                {/* The text changes while it is saving */}
                {pending ? "Saving decision…" : "Confirm decision"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Card>
  );
}
