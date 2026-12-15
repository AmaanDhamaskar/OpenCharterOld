"use client";

import { Button } from "@opencharter/ui";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { z } from "zod";
import type {
  DirectoryAction,
  SetupOutcome,
  SetupPreview,
  SetupRecoveryAction,
} from "./setup-actions";
import { SetupFields, SetupIssueContext } from "./setup-fields";
import type { SetupKind } from "./setup-input";

const labels: Record<SetupKind, string> = {
  issuer: "Issuer",
  stakeholder: "Stakeholder",
  class: "Stock class",
  plan: "Stock plan",
  "stock-vesting": "Restricted stock vesting terms (OCF v1)",
  "option-vesting": "Option vesting template (OCF v2)",
  valuation: "409A valuation",
  "issuer-authorization": "Issuer share authorization",
  "class-authorization": "Stock class share authorization",
};

type PreviewAction = (kind: SetupKind, form: FormData) => Promise<SetupPreview>;
type Confirmable = Extract<SetupPreview, { confirmAction: unknown }>;

const recoveryId = z.uuid();

function storedSubmission(key: string) {
  try {
    const saved = recoveryId.safeParse(sessionStorage.getItem(key));
    return saved.success ? saved.data : null;
  } catch {
    return null;
  }
}

function subscribeToStorage(notify: () => void) {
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

type RecoveryResult = Awaited<ReturnType<SetupRecoveryAction>>;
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

function SetupRecovery({
  storageKey,
  submissionId,
  recoveryAction,
}: {
  storageKey: string;
  submissionId: string;
  recoveryAction: SetupRecoveryAction;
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
    <section aria-labelledby="setup-recovery" className="grid gap-3">
      <h2 id="setup-recovery" className="text-lg font-semibold">
        Recover setup submission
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
            Continue to setup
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

function Confirmation({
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
    current: SetupOutcome | null,
    data: FormData,
  ): Promise<SetupOutcome> {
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
          message: "Reload setup to recover the existing submission.",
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
    <section aria-labelledby="setup-preview" className="grid min-w-0 gap-4">
      <h2
        id="setup-preview"
        ref={heading}
        tabIndex={-1}
        className="text-lg font-semibold"
      >
        Confirm setup proposal
      </h2>
      <p>Prior ledger revision {preview.revision}.</p>
      <p>An administrator reviews the proposal before posting.</p>
      {preview.directoryName && (
        <p className="wrap-anywhere">
          {`Directory profile: ${preview.directoryName}`}
        </p>
      )}
      <details open>
        <summary>Exact OCF record</summary>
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
              Edit record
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
            Retry the same submission from this preview. You can also check
            its status after returning to setup in this tab.
          </p>
          {outcome.retryFailed && (
            <p>The retry could not confirm the original submission.</p>
          )}
        </div>
      )}
      {outcome?.status === "error" && <p role="alert">{outcome.message}</p>}
      {outcome && outcome.status !== "uncertain" && (
        <form action="/equity/setup">
          <Button type="submit" variant="quiet">
            Reload setup
          </Button>
        </form>
      )}
    </section>
  );
}

function Editor({
  kind,
  classes,
  canUseDirectory,
  previewAction,
  directoryAction,
  storageKey,
  onSubmission,
  children,
}: {
  kind: SetupKind;
  classes: readonly { value: string; label: string }[];
  canUseDirectory: boolean;
  previewAction: PreviewAction;
  directoryAction: DirectoryAction;
  storageKey: string;
  onSubmission: (submissionId: string) => void;
  children: ReactNode;
}) {
  const [showPreview, setShowPreview] = useState(false);

  async function preparePreview(
    _: SetupPreview | null,
    data: FormData,
  ): Promise<SetupPreview> {
    try {
      const result = await previewAction(kind, data);
      setShowPreview("confirmAction" in result);
      return result;
    } catch {
      return {
        message: "Equity setup is unavailable. Reload setup and try again.",
      };
    }
  }

  const [preview, prepare, pending] = useActionState(preparePreview, null);
  const form = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const issue = preview && "message" in preview ? preview : null;

  useEffect(() => {
    if (!preview || showPreview) return;
    const invalid = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    (invalid ?? editButton.current)?.focus();
  }, [preview, showPreview]);

  return (
    <>
      <form
        ref={form}
        action={prepare}
        hidden={showPreview}
        aria-label={labels[kind]}
        onSubmit={(event) => {
          event.preventDefault();
          // Keep the draft's exact values for corrections and edits.
          const data = new FormData(event.currentTarget);
          startTransition(() => prepare(data));
        }}
      >
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          {children}
          <SetupIssueContext.Provider value={issue}>
            <SetupFields
              kind={kind}
              classes={classes}
              canUseDirectory={canUseDirectory}
              directoryAction={directoryAction}
            />
          </SetupIssueContext.Provider>
          <Button
            ref={editButton}
            type="submit"
            variant="primary"
            className="w-fit"
          >
            Preview proposal
          </Button>
        </fieldset>
        {pending && <p role="status">Validating the record…</p>}
        {issue && !issue.field && <p role="alert">{issue.message}</p>}
      </form>
      {showPreview && preview && "confirmAction" in preview && (
        <Confirmation
          preview={preview}
          edit={() => setShowPreview(false)}
          storageKey={storageKey}
          onSubmission={onSubmission}
        />
      )}
    </>
  );
}

export function SetupForm({
  recoveryScope,
  kinds,
  classes,
  canUseDirectory,
  previewAction,
  directoryAction,
  recoveryAction,
}: {
  recoveryScope: string;
  kinds: readonly SetupKind[];
  classes: readonly { value: string; label: string }[];
  canUseDirectory: boolean;
  previewAction: PreviewAction;
  directoryAction: DirectoryAction;
  recoveryAction: SetupRecoveryAction;
}) {
  const [kind, setKind] = useState<SetupKind>(kinds[0] ?? "issuer");
  const [activeSubmission, setActiveSubmission] = useState<string>();
  const storageKey = `opencharter.equity.setup:${recoveryScope}`;
  const saved = useSyncExternalStore(
    subscribeToStorage,
    () => storedSubmission(storageKey),
    () => undefined,
  );
  if (saved === undefined) return null;
  if (saved && saved !== activeSubmission) {
    return (
      <SetupRecovery
        key={saved}
        storageKey={storageKey}
        submissionId={saved}
        recoveryAction={recoveryAction}
      />
    );
  }

  return (
    <div className="grid min-w-0 max-w-2xl gap-5">
      <Editor
        key={kind}
        kind={kind}
        classes={classes}
        canUseDirectory={canUseDirectory}
        previewAction={previewAction}
        directoryAction={directoryAction}
        storageKey={storageKey}
        onSubmission={setActiveSubmission}
      >
        {kinds.length > 1 && (
          <label className="grid gap-1">
            Record type
            <select
              className="oc-field w-full min-w-0"
              value={kind}
              onChange={(event) => {
                const next = event.target.value;
                const selected = kinds.find((value) => value === next);
                if (selected) setKind(selected);
              }}
            >
              {kinds.map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
        )}
      </Editor>
    </div>
  );
}
