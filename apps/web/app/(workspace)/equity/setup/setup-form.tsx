"use client";

import { Button } from "@opencharter/ui";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  DirectoryAction,
  SetupOutcome,
  SetupPreview,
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

function Confirmation({
  preview,
  edit,
}: {
  preview: Confirmable;
  edit: () => void;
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
      const result = await preview.confirmAction();
      if (current?.status === "uncertain" && result.status === "error")
        return { ...current, retryFailed: true };
      return result;
    } catch {
      return { status: "uncertain", submissionId: preview.submissionId };
    }
  }

  const [outcome, submit, pending] = useActionState(confirm, null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  // The pending submission and its exact preview live in the open page.
  const keepPreview = pending || outcome?.status === "uncertain";
  useEffect(() => {
    if (!keepPreview) return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [keepPreview]);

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
            Keep this page open to retry the same submission. If the result
            remains unconfirmed, ask an administrator to check the review queue.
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
  children,
}: {
  kind: SetupKind;
  classes: readonly { value: string; label: string }[];
  canUseDirectory: boolean;
  previewAction: PreviewAction;
  directoryAction: DirectoryAction;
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
        <Confirmation preview={preview} edit={() => setShowPreview(false)} />
      )}
    </>
  );
}

export function SetupForm({
  kinds,
  classes,
  canUseDirectory,
  previewAction,
  directoryAction,
}: {
  kinds: readonly SetupKind[];
  classes: readonly { value: string; label: string }[];
  canUseDirectory: boolean;
  previewAction: PreviewAction;
  directoryAction: DirectoryAction;
}) {
  const [kind, setKind] = useState<SetupKind>(kinds[0] ?? "issuer");
  return (
    <div className="grid min-w-0 max-w-2xl gap-5">
      <Editor
        key={kind}
        kind={kind}
        classes={classes}
        canUseDirectory={canUseDirectory}
        previewAction={previewAction}
        directoryAction={directoryAction}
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
