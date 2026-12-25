"use client";

import { Button } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
  confirmSelection: (documentId: string, versionId: string) => Promise<boolean>;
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

function ProposalInteraction({
  obligation,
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

  const transport = Object.assign(
    async (submission: AssistantSubmission, signal: AbortSignal) => {
      if (submission.command.task !== "compliance_close") throw new Error();
      const { document_id, document_version_id } = submission.command.evidence;
      const available = await confirmSelection(
        document_id,
        document_version_id,
      );
      signal.throwIfAborted();
      if (!available) throw new Error();
      return browser.transport(submission, signal);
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
  const uncertain = !idle && !busy && !pending;
  const current = buildClosureReview(obligation, selection);
  const detail = obligationPath(obligation.id);

  let message = "";
  if (busy) {
    message = state.step ? progressLabels[state.step] : "Checking selection…";
  } else if (pending) {
    message = "Proposal pending approval.";
  } else if (uncertain) {
    message =
      state.kind === "interrupted" && state.reason === "cancelled"
        ? "Stopped waiting for confirmation."
        : "Could not confirm the proposal. The obligation, evidence or access may have changed.";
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
      {(busy || uncertain) && (
        <p>
          {busy
            ? "If you leave or stop waiting, check the approvals inbox before submitting again."
            : "Check the approvals inbox before submitting again. Reload the obligation for current records."}
        </p>
      )}
      {pending && <AssistantResults result={pending} />}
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
