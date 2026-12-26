"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import {
  ClosureConfirmation,
  type ClosureReview,
} from "../../../../components/agent/closure-confirmation.tsx";
import { AssistantResults } from "../../../../components/agent/results";
import type { AssistantSubmission } from "../../../../components/agent/submission.ts";
import { useAssistantRequest } from "../../../../components/agent/use-assistant-request.ts";
import { createAssistantBrowserTransport } from "../../../../lib/agent/browser-transport.ts";
import {
  ComplianceEvidencePicker,
  type EvidenceChoiceLoaders,
  type EvidenceSelection,
} from "./evidence-picker.tsx";
import { obligationPath } from "./model.ts";
import {
  buildClosureReview,
  type DisplayedObligation,
} from "./proposal-selection.ts";

type ProposalProps = EvidenceChoiceLoaders & {
  obligation: DisplayedObligation;
  storageKey: string;
  confirmSelection: (
    documentId: string,
    versionId: string,
  ) => Promise<string | null>;
};

export function ClosureProposal(props: ProposalProps) {
  const [history, setHistory] = useState(0);
  useEffect(() => {
    function forget() {
      flushSync(() => setHistory((entry) => entry + 1));
    }

    window.addEventListener("pagehide", forget);
    window.addEventListener("popstate", forget);
    return () => {
      window.removeEventListener("pagehide", forget);
      window.removeEventListener("popstate", forget);
    };
  }, []);
  return <ProposalInteraction key={history} {...props} />;
}

const progressLabels = {
  accepted: "Request accepted.",
  working: "Checking the records.",
  verifying: "Verifying the proposal.",
};

const submissionEvent = "opencharter:closure-submission";

function subscribeToSubmission(listener: () => void) {
  window.addEventListener(submissionEvent, listener);
  return () => window.removeEventListener(submissionEvent, listener);
}

function wasDispatched(storageKey: string) {
  try {
    return sessionStorage.getItem(storageKey) === "unconfirmed";
  } catch {
    return false;
  }
}

function rememberDispatch(storageKey: string, unconfirmed: boolean) {
  try {
    if (unconfirmed) sessionStorage.setItem(storageKey, "unconfirmed");
    else sessionStorage.removeItem(storageKey);
    window.dispatchEvent(new Event(submissionEvent));
  } catch {
    // The current request still reports uncertainty if storage is unavailable.
  }
}

function ProposalInteraction({
  obligation,
  storageKey,
  confirmSelection,
  ...loaders
}: ProposalProps) {
  const [browser] = useState(createAssistantBrowserTransport);
  const [review, setReview] = useState<ClosureReview>();
  const [selection, setSelection] = useState<EvidenceSelection>({
    document: null,
    version: null,
  });
  const button = useRef<HTMLButtonElement>(null);
  const [dispatch, setDispatch] = useState<{ ownsMarker: boolean }>();
  const dispatched = dispatch !== undefined;
  const unconfirmed = useSyncExternalStore(
    subscribeToSubmission,
    () => wasDispatched(storageKey),
    () => false,
  );

  const transport = Object.assign(
    async (submission: AssistantSubmission, signal: AbortSignal) => {
      if (submission.command.task !== "compliance_close") throw new Error();
      const { document_id, document_version_id } = submission.command.evidence;
      const confirmation = await confirmSelection(
        document_id,
        document_version_id,
      );
      signal.throwIfAborted();
      if (!confirmation) throw new Error();
      setDispatch({ ownsMarker: !wasDispatched(storageKey) });
      rememberDispatch(storageKey, true);
      return browser.transport(submission, signal, confirmation);
    },
    { reset: browser.reset },
  );

  const { state, start, cancel } = useAssistantRequest(transport);
  const busy = state.kind === "running";
  const idle = state.kind === "idle";
  const pending =
    state.kind === "result" && state.result.kind === "pending_action"
      ? state.result
      : undefined;
  const interrupted = !idle && !busy && !pending;
  useEffect(() => {
    if (pending && dispatch?.ownsMarker) rememberDispatch(storageKey, false);
  }, [pending, dispatch, storageKey]);

  const current = buildClosureReview(obligation, selection);
  const detail = obligationPath(obligation.id);

  let message = "";
  if (busy) {
    message = state.step
      ? progressLabels[state.step]
      : dispatched
        ? "Submitting proposal…"
        : "Checking selection…";
  } else if (pending) {
    message = "Proposal pending approval.";
  } else if (interrupted && dispatched) {
    message =
      state.kind === "interrupted" && state.reason === "cancelled"
        ? "Stopped waiting. The proposal may already be recorded."
        : "Could not confirm the proposal. It may already be recorded.";
  } else if (interrupted) {
    message = "Could not submit the proposal. Reload to check your selection.";
  } else if (unconfirmed) {
    message = "An earlier submission in this tab may have recorded a proposal.";
  }

  return (
    <div className="grid min-w-0 gap-4 wrap-anywhere">
      <div>
        <p className="font-semibold">
          <bdi>{obligation.title}</bdi>
        </p>
        <p>Obligation revision {obligation.revision}</p>
      </div>
      <p>
        Choose the document and version that the closure would record as
        evidence. An authorized administrator reviews the proposal separately.
      </p>
      {idle && (
        <fieldset className="grid min-w-0 gap-2">
          <legend className="font-semibold">Closure evidence</legend>
          <ComplianceEvidencePicker
            {...loaders}
            selection={selection}
            onChoose={setSelection}
          />
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={button}
          variant={busy ? "secondary" : "primary"}
          disabled={idle && !current}
          aria-disabled={!idle && !busy ? true : undefined}
          onClick={() => {
            if (busy) cancel();
            else if (idle) setReview(current);
          }}
        >
          {busy ? "Stop waiting" : "Review proposal"}
        </Button>
        <Link href={detail} prefetch={false} className="oc-button">
          Back to obligation
        </Link>
      </div>
      <p role="status" aria-atomic="true">
        {message}
      </p>
      {(busy || unconfirmed || (interrupted && dispatched)) && (
        <p>
          {busy
            ? "If you leave or stop waiting after submission, a proposal may still be recorded."
            : "Verify the outcome before submitting another proposal for this obligation."}
        </p>
      )}
      {pending && (
        <>
          <AssistantResults result={pending} />
          <Link href="/inbox" prefetch={false} className="oc-button w-fit">
            Open approvals inbox
          </Link>
        </>
      )}
      <ClosureConfirmation
        review={review}
        returnFocus={button}
        onCancel={() => setReview(undefined)}
        onSubmit={(submission) => {
          setReview(undefined);
          start(submission);
        }}
      />
    </div>
  );
}
