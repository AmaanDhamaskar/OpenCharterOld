"use client";

import { Button, Dialog, Select, Textarea } from "@opencharter/ui";
import { useId, useRef, useState, type FormEvent } from "react";
import type { WorkspaceScope } from "@opencharter/core";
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
  onOpenCitation?: (locator: AssistantCitationLocator) => void;
  onConfirmSimulatorHandoff?: (
    proposal: Readonly<FinancingProposal>,
  ) => void | Promise<void>;
};

type ClosureReview = {
  submission: {
    workspace: WorkspaceScope;
    command: Extract<
      AssistantSubmission["command"],
      { task: "compliance_close" }
    >;
  };
  obligationLabel: string;
  evidenceLabel: string;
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
  onOpenCitation,
  onConfirmSimulatorHandoff,
}: Omit<PanelProps, "contextKey">) {
  const workspaceId = useId();
  const requestId = useId();
  const questionId = useId();
  const questionFeedbackId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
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

      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(undefined);
        }}
        title="Confirm closure proposal"
        description="Submit this closure proposal to the approvals inbox. The obligation stays open until an authorized administrator approves the proposal and it is executed."
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          confirmCancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          primaryRef.current?.focus();
        }}
      >
        {review && (
          <>
            <dl className={styles.selection}>
              <div>
                <dt>Obligation</dt>
                <dd>
                  <bdi>{review.obligationLabel}</bdi>
                </dd>
                <dd>
                  Obligation ID{" "}
                  <bdi className="font-mono">
                    {review.submission.command.obligationId}
                  </bdi>
                </dd>
                <dd>
                  Obligation revision{" "}
                  {review.submission.command.obligationRevision}
                </dd>
              </div>
              <div>
                <dt>Evidence</dt>
                <dd>
                  <bdi>{review.evidenceLabel}</bdi>
                </dd>
                <dd>
                  Evidence document ID{" "}
                  <bdi className="font-mono">
                    {review.submission.command.evidence.document_id}
                  </bdi>
                </dd>
                <dd>
                  Evidence version ID{" "}
                  <bdi className="font-mono">
                    {review.submission.command.evidence.document_version_id}
                  </bdi>
                </dd>
              </div>
            </dl>
            <div className={styles.actions}>
              <Button
                ref={confirmCancelRef}
                onClick={() => setReview(undefined)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setReview(undefined);
                  start(review.submission);
                }}
              >
                Submit proposal
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
