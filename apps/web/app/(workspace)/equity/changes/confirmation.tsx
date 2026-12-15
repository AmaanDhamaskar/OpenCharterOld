"use client";

import { Button } from "@opencharter/ui";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { stockChoiceKey } from "../../../../lib/equity/successor-fields/contract";
import type {
  ChangePreview,
  RecoveryAction,
  SubmissionOutcome,
} from "./contract";

type Confirmable = Extract<ChangePreview, { confirmAction: unknown }>;

type RecoveryResult = Awaited<ReturnType<RecoveryAction>>;
type ReceiptState = Extract<
  RecoveryResult,
  { status: "confirmed" }
>["receipt"]["state"];

const receiptMessages: Record<ReceiptState, string> = {
  recorded: "The proposal is recorded and awaiting an administrator decision.",
  stale: "The ledger advanced before a decision was recorded.",
  rejected: "An administrator rejected the proposal.",
  approved: "An administrator approved the proposal. Posting is unconfirmed.",
  posted: "The proposal was approved and posted.",
};

export function ChangeRecovery({
  submissionId,
  recoveryAction,
  onClear,
  startSeparateDraft,
}: {
  submissionId: string;
  recoveryAction: RecoveryAction;
  onClear: (submissionId: string) => boolean;
  startSeparateDraft?: (submissionId: string) => boolean;
}) {
  const headingId = useId();
  const [storageError, setStorageError] = useState<string>();

  async function checkSubmission(): Promise<RecoveryResult> {
    try {
      return await recoveryAction(submissionId);
    } catch {
      return { status: "unconfirmed" };
    }
  }

  const [result, check, pending] = useActionState<RecoveryResult | null>(
    checkSubmission,
    null,
  );
  const receipt = result?.status === "confirmed" ? result.receipt : null;

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        Recover change submission
      </h2>
      <p className="wrap-anywhere">{`Submission ${submissionId}.`}</p>
      {receipt ? (
        <>
          <div role="status" className="wrap-anywhere">
            <p>{receiptMessages[receipt.state]}</p>
            <p>{`Request ${receipt.request_id}.`}</p>
            <p>{`Prior ledger revision ${receipt.expected_revision}.`}</p>
          </div>
          <Button
            variant="quiet"
            className="w-fit"
            onClick={() => {
              if (onClear(submissionId)) {
                if (startSeparateDraft) window.location.reload();
              } else {
                setStorageError("The browser could not clear the reference.");
              }
            }}
          >
            {startSeparateDraft
              ? "Continue to Equity changes"
              : "Dismiss reference"}
          </Button>
        </>
      ) : (
        <>
          <form action={check}>
            <Button type="submit" variant="primary" disabled={pending}>
              Check submission status
            </Button>
          </form>
          {pending && <p role="status">Checking the submission…</p>}
          {!pending && result?.status === "unconfirmed" && (
            <p role="alert">
              The submission is still unconfirmed. The reference is saved in
              this tab.
            </p>
          )}
          {startSeparateDraft && (
            <Button
              variant="quiet"
              className="w-fit"
              disabled={pending}
              onClick={() => {
                if (!startSeparateDraft(submissionId))
                  setStorageError("The browser could not save the reference.");
              }}
            >
              Start a separate draft
            </Button>
          )}
        </>
      )}
      {storageError && <p role="alert">{storageError}</p>}
    </section>
  );
}

export function ChangeConfirmation({
  preview,
  edit,
  onSave,
  onClear,
  startSeparateDraft,
}: {
  preview: Confirmable;
  edit: () => void;
  onSave: (submissionId: string) => boolean;
  onClear: (submissionId: string) => boolean;
  startSeparateDraft: (submissionId: string) => boolean;
}) {
  const [storageError, setStorageError] = useState(false);
  async function confirm(
    current: SubmissionOutcome | null,
    data: FormData,
  ): Promise<SubmissionOutcome> {
    if (
      current &&
      (current.status !== "uncertain" || data.get("attempt") !== "retry")
    )
      return current;

    if (!onSave(preview.submissionId)) {
      if (current) return { ...current, retryFailed: true };
      return {
        status: "error",
        message: "The browser could not save a recovery reference. Try again.",
      };
    }

    try {
      const result = await preview.confirmAction();
      if (current?.status === "uncertain" && result.status === "error")
        return { ...current, retryFailed: true };
      return result;
    } catch {
      return { status: "uncertain", submissionId: preview.submissionId };
    }
  }

  const [outcome, submit, pending] = useActionState(confirm, null);
  useEffect(() => {
    // Keep recovery if navigation discarded the confirmation before it rendered.
    if (outcome && outcome.status !== "uncertain") {
      onClear(preview.submissionId);
    }
  }, [onClear, outcome, preview.submissionId]);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section aria-labelledby="change-preview" className="grid min-w-0 gap-4">
      <h2
        id="change-preview"
        ref={heading}
        tabIndex={-1}
        className="text-lg font-semibold"
      >
        Confirm change proposal
      </h2>
      <p>Prior ledger revision {preview.revision}.</p>
      <p>An administrator reviews the proposal before posting.</p>
      <p className="wrap-anywhere">
        {preview.company} · Ledger comparison date {preview.asOf}.
      </p>
      <p className="wrap-anywhere">
        Source OCF object{" "}
        <span className="font-mono">
          {stockChoiceKey(preview.priorObjectId)}
        </span>
      </p>
      <p className="wrap-anywhere">
        Transaction order{" "}
        {preview.transactionIds.map(stockChoiceKey).join(" · ")}
      </p>
      <section aria-label="Transaction evidence" className="grid gap-3">
        <h3 className="font-semibold">Transaction evidence</h3>
        {preview.evidence.map((row) => (
          <dl className="grid gap-1 wrap-anywhere" key={row.transaction_id}>
            <div>
              <dt>Transaction</dt>
              <dd className="font-mono">
                {stockChoiceKey(row.transaction_id)}
              </dd>
            </div>
            <div>
              <dt>Instrument</dt>
              <dd>
                {row.instrument
                  ? `Document ${row.instrument.document_id} · Version ${row.instrument.document_version_id}`
                  : "Missing instrument evidence"}
              </dd>
            </div>
            <div>
              <dt>Corporate consent</dt>
              <dd>
                {row.consent
                  ? `Document ${row.consent.document_id} · Version ${row.consent.document_version_id}`
                  : "Missing corporate consent evidence"}
              </dd>
            </div>
          </dl>
        ))}
      </section>
      <details open>
        <summary>Before and after positions</summary>
        <pre className="mt-2 min-w-0 whitespace-pre-wrap wrap-anywhere rounded-lg border border-outline-subtle p-3 text-sm">
          {JSON.stringify(preview.effects, null, 2)}
        </pre>
      </details>
      <details>
        <summary>Ledger checks and exceptions</summary>
        <pre className="mt-2 min-w-0 whitespace-pre-wrap wrap-anywhere rounded-lg border border-outline-subtle p-3 text-sm">
          {JSON.stringify(preview.findings, null, 2)}
        </pre>
      </details>
      <details open>
        <summary>Exact OCF records</summary>
        <pre className="mt-2 min-w-0 whitespace-pre-wrap wrap-anywhere rounded-lg border border-outline-subtle p-3 text-sm">
          {JSON.stringify(JSON.parse(preview.source), null, 2)}
        </pre>
      </details>
      {(!outcome || outcome.status === "uncertain") && (
        <form action={submit} className="flex flex-wrap gap-2">
          <Button
            type="submit"
            name="attempt"
            value={outcome ? "retry" : "initial"}
            variant="primary"
            disabled={pending}
          >
            {outcome ? "Retry same submission" : "Submit for review"}
          </Button>
          {!outcome && (
            <Button variant="quiet" disabled={pending} onClick={edit}>
              Edit proposal
            </Button>
          )}
        </form>
      )}
      {pending && <p role="status">Submitting the proposal…</p>}
      {outcome?.status === "proposed" && (
        <p role="status" className="wrap-anywhere">
          {`Proposal submitted for administrator review. Request ${outcome.requestId}.`}
        </p>
      )}
      {outcome?.status === "uncertain" && (
        <div role="alert" className="grid gap-2 wrap-anywhere">
          <p>{`Submission unconfirmed. Submission ${outcome.submissionId}.`}</p>
          <p>
            You can retry this submission or start a separate draft and keep the
            reference for a status check.
          </p>
          {outcome.retryFailed && (
            <p>The retry could not confirm the original submission.</p>
          )}
          <Button
            variant="quiet"
            className="w-fit"
            disabled={pending}
            onClick={() => {
              if (!startSeparateDraft(preview.submissionId))
                setStorageError(true);
            }}
          >
            Start a separate draft
          </Button>
          {storageError && <p>The browser could not save the reference.</p>}
        </div>
      )}
      {outcome?.status === "error" && <p role="alert">{outcome.message}</p>}
      {outcome && outcome.status !== "uncertain" && (
        <form action="/equity/changes">
          <Button type="submit" variant="quiet">
            Reload Equity changes
          </Button>
        </form>
      )}
    </section>
  );
}
