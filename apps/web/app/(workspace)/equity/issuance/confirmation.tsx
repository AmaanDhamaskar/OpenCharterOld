"use client";

import { Button } from "@opencharter/ui";
import { useActionState, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type {
  IssuancePreview,
  RecoveryAction,
  SubmissionOutcome,
} from "./contract";

type Confirmable = Extract<IssuancePreview, { confirmAction: unknown }>;

const recoveryId = z.uuid();

export function storedSubmission(key: string) {
  try {
    const saved = recoveryId.safeParse(sessionStorage.getItem(key));
    return saved.success ? saved.data : null;
  } catch {
    return null;
  }
}

export function subscribeToStorage(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

function clearRecovery(key: string, submissionId: string) {
  try {
    if (sessionStorage.getItem(key) !== submissionId) return false;
    sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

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

export function IssuanceRecovery({
  storageKey,
  submissionId,
  recoveryAction,
}: {
  storageKey: string;
  submissionId: string;
  recoveryAction: RecoveryAction;
}) {
  const [clearFailed, setClearFailed] = useState(false);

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
    <section aria-labelledby="issuance-recovery" className="grid gap-3">
      <h2 id="issuance-recovery" className="text-lg font-semibold">
        Recover issuance submission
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
              if (clearRecovery(storageKey, submissionId))
                window.location.reload();
              else setClearFailed(true);
            }}
          >
            Continue to issuance
          </Button>
          {clearFailed && (
            <p role="alert">
              The browser could not clear the recovery reference.
            </p>
          )}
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
              this tab. Check again to continue.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function IssuanceConfirmation({
  preview,
  edit,
  storageKey,
  onSubmission,
}: {
  preview: Confirmable;
  edit: () => void;
  storageKey: string;
  onSubmission: (submissionId: string) => void;
}) {
  async function confirm(
    current: SubmissionOutcome | null,
    data: FormData,
  ): Promise<SubmissionOutcome> {
    if (
      current &&
      (current.status !== "uncertain" || data.get("attempt") !== "retry")
    )
      return current;

    try {
      const saved = storedSubmission(storageKey);
      if (saved && saved !== preview.submissionId) {
        return {
          status: "error",
          message: "Reload issuance to recover the existing submission.",
        };
      }
      sessionStorage.setItem(storageKey, preview.submissionId);
      onSubmission(preview.submissionId);
    } catch {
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
      clearRecovery(storageKey, preview.submissionId);
    }
  }, [outcome, preview.submissionId, storageKey]);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section aria-labelledby="issuance-preview" className="grid min-w-0 gap-4">
      <h2
        id="issuance-preview"
        ref={heading}
        tabIndex={-1}
        className="text-lg font-semibold"
      >
        Confirm issuance proposal
      </h2>
      <p>Prior ledger revision {preview.revision}.</p>
      <p>An administrator reviews the proposal before posting.</p>
      {preview.evidence && (
        <dl className="grid gap-2 wrap-anywhere">
          <div>
            <dt>Instrument</dt>
            <dd>
              {preview.evidence.instrument ?? "Missing instrument evidence"}
            </dd>
          </div>
          <div>
            <dt>Corporate consent</dt>
            <dd>
              {preview.evidence.consent ?? "Missing corporate consent evidence"}
            </dd>
          </div>
        </dl>
      )}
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
            Retry this submission or check its status when you return to
            issuance.
          </p>
          {outcome.retryFailed && (
            <p>The retry could not confirm the original submission.</p>
          )}
        </div>
      )}
      {outcome?.status === "error" && <p role="alert">{outcome.message}</p>}
      {outcome && outcome.status !== "uncertain" && (
        <form action="/equity/issuance">
          <Button type="submit" variant="quiet">
            Reload issuance
          </Button>
        </form>
      )}
    </section>
  );
}
