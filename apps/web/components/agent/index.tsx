"use client";

import { Button, Select, Textarea } from "@opencharter/ui";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { WorkspaceScope } from "@opencharter/core";
import {
  ClosureConfirmation,
  type ClosureReview,
} from "./closure-confirmation.tsx";
import {
  AssistantResults,
  type AssistantCitationLocator,
  type AssistantResult,
  type FinancingProposal,
} from "./results";
import {
  buildAssistantSubmission,
  questionLimits,
  type AssistantSubmission,
  type AssistantTransport,
  type AssistantWorkspace,
} from "./submission";
import { useAssistantRequest } from "./use-assistant-request";
import styles from "./panel.module.css";

export type {
  AssistantSubmission,
  AssistantTransport,
  AssistantWorkspace,
} from "./submission";

type PanelProps = {
  contextKey: string | null;
  workspaces: readonly AssistantWorkspace[];
  transport: AssistantTransport;
  closureLink?: ReactNode;
  onOpenCitation?: (locator: AssistantCitationLocator) => void;
  onConfirmSimulatorHandoff?: (
    proposal: Readonly<FinancingProposal>,
  ) => void | Promise<void>;
};

const progressLabels = {
  accepted: "Request accepted.",
  working: "Checking the records.",
  verifying: "Verifying the response.",
};

const resultLabels = {
  ledger_answer: "Capitalization answer ready.",
  vault_answer: "Document answer ready.",
  obligations_answer: "Obligations answer ready.",
  record_draft: "Record summary draft ready.",
  financing_draft: "Financing draft ready.",
  pending_action: "Proposal pending approval.",
  incomplete: "The answer is incomplete.",
} satisfies Record<Exclude<AssistantResult["kind"], "failure">, string>;

const failureLabels = {
  denied: "Access denied.",
  budget: "The request budget was unavailable.",
  unavailable: "The assistant is unavailable.",
  cancelled: "Request cancelled.",
  timeout: "The request timed out.",
  invalid_stream: "The response could not be verified.",
};

function statusText(state: ReturnType<typeof useAssistantRequest>["state"]) {
  switch (state.kind) {
    case "idle":
      return "";
    case "running":
      return state.step ? progressLabels[state.step] : "Sending request.";
    case "interrupted":
      return failureLabels[state.reason];
    case "result":
      return state.result.kind === "failure"
        ? failureLabels[state.result.code]
        : resultLabels[state.result.kind];
  }
}

const retryable = new Set([
  "cancelled",
  "timeout",
  "unavailable",
  "invalid_stream",
]);

export function AssistantPanel({ contextKey, ...props }: PanelProps) {
  const title = useId();

  return (
    <section aria-labelledby={title} className={styles.panel}>
      <h2 id={title}>Assistant</h2>
      {contextKey !== null && props.workspaces.length > 0 ? (
        <AssistantInteraction key={contextKey} {...props} />
      ) : (
        <p>No assistant requests are available.</p>
      )}
    </section>
  );
}

function AssistantInteraction({
  workspaces,
  transport,
  closureLink,
  onOpenCitation,
  onConfirmSimulatorHandoff,
}: Omit<PanelProps, "contextKey">) {
  const workspaceId = useId();
  const requestId = useId();
  const questionId = useId();
  const questionFeedbackId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceScope>();
  const [selectedRequest, setSelectedRequest] = useState("");
  const [question, setQuestion] = useState("");
  const [review, setReview] = useState<ClosureReview>();
  const { state, start, cancel, clear } = useAssistantRequest(transport);

  const workspace = workspaces.find(
    (item) => item.workspace === selectedWorkspace,
  );
  const option = workspace?.requests.find(
    (item) => item.id === selectedRequest,
  );
  const limit = option ? questionLimits[option.command.task] : 0;
  const { submission, questionError } =
    workspace && option
      ? buildAssistantSubmission(workspace.workspace, option, question)
      : {};
  const questionFeedback = question ? questionError : undefined;
  const closure = option?.command.task === "compliance_close";
  const busy = state.kind === "running";
  const result = state.kind === "result" ? state.result : undefined;
  const failure =
    state.kind === "interrupted"
      ? state.reason
      : result?.kind === "failure"
        ? result.code
        : undefined;
  const canRetry = submission && !closure && failure && retryable.has(failure);

  function changeWorkspace(value: string) {
    const next = workspaces.find((item) => item.workspace === value);
    clear();
    setQuestion("");
    setSelectedRequest("");
    setSelectedWorkspace(next?.workspace);
  }

  function changeRequest(value: string) {
    clear();
    setQuestion("");
    setSelectedRequest(value);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submission || busy) return;
    const { workspace, command } = submission;
    if (command.task === "compliance_close") {
      if (option && "obligationLabel" in option) {
        setReview({
          submission: structuredClone({ workspace, command }),
          obligationLabel: option.obligationLabel,
          evidenceLabel: option.evidenceLabel,
        });
      }
      return;
    }
    primaryRef.current?.focus();
    start(submission);
  }

  return (
    <>
      <form className={styles.composer} onSubmit={submit}>
        <div className={styles.selectors}>
          <div className="oc-field-label">
            <label htmlFor={workspaceId}>Workspace</label>
            <Select
              id={workspaceId}
              label="Workspace"
              value={selectedWorkspace ?? ""}
              placeholder="Choose a workspace"
              items={workspaces.map(({ workspace, label }) => ({
                value: workspace,
                label,
              }))}
              onValueChange={changeWorkspace}
            />
          </div>
          {workspace && (
            <div className="oc-field-label">
              <label htmlFor={requestId}>Request</label>
              <Select
                id={requestId}
                label="Request"
                value={selectedRequest}
                placeholder="Choose a request"
                items={workspace.requests.map(({ id, label }) => ({
                  value: id,
                  label,
                }))}
                disabled={workspace.requests.length === 0}
                onValueChange={changeRequest}
              />
              {workspace.requests.length === 0 && (
                <p>No assistant requests are available in this workspace.</p>
              )}
            </div>
          )}
        </div>
        {limit > 0 && (
          <div className="oc-field-label">
            <label htmlFor={questionId}>Question</label>
            <Textarea
              id={questionId}
              value={question}
              required
              aria-describedby={questionFeedbackId}
              aria-invalid={questionFeedback ? true : undefined}
              rows={3}
              onChange={(event) => {
                clear();
                setQuestion(event.target.value);
              }}
            />
            <p id={questionFeedbackId} aria-live="polite" aria-atomic="true">
              {questionFeedback ??
                `Enter a question of up to ${limit} Unicode characters.`}
            </p>
          </div>
        )}
        <div className={styles.actions}>
          <Button
            ref={primaryRef}
            type={busy ? "button" : "submit"}
            variant={busy ? "secondary" : "primary"}
            disabled={!busy && !submission}
            onClick={(event) => {
              if (!busy) return;
              // The focused button becomes a submit control after cancellation.
              event.preventDefault();
              cancel();
            }}
          >
            {busy
              ? "Cancel request"
              : closure
                ? "Review proposal"
                : "Send request"}
          </Button>
          {canRetry && (
            <Button
              onClick={() => {
                primaryRef.current?.focus();
                start(submission);
              }}
            >
              Retry request
            </Button>
          )}
        </div>
      </form>
      {workspace?.canProposeClosure && closureLink}

      <p role="status" aria-atomic="true" className={styles.status}>
        {statusText(state)}
      </p>
      {closure && failure && failure !== "denied" && (
        <p>
          Check the approvals inbox for an existing proposal before retrying.
        </p>
      )}
      <div className={styles.response} aria-busy={busy}>
        {result && (
          <AssistantResults
            result={result}
            onOpenCitation={onOpenCitation}
            onConfirmSimulatorHandoff={onConfirmSimulatorHandoff}
          />
        )}
      </div>

      <ClosureConfirmation
        review={review}
        returnFocus={primaryRef}
        onCancel={() => setReview(undefined)}
        onSubmit={(confirmed) => {
          setReview(undefined);
          start(confirmed);
        }}
      />
    </>
  );
}
