"use client";

import { Button, Dialog } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { UtcTime } from "../../../components/agent/results/presentation";
import type { Command } from "../../../lib/agent/approvals/contracts";
import {
  ComplianceEvidencePicker,
  type EvidenceSelection,
} from "../compliance/_obligations/evidence-picker";
import type { ApprovalOutcome, OpenApproval } from "./approval-actions";

const choices = {
  approve: {
    label: "Approve",
    variant: "primary",
    title: "Confirm approval",
    description:
      "Authorize the worker to close this obligation and record the reviewed document version as evidence.",
    confirm: "Confirm approval",
  },
  edit: {
    label: "Edit",
    variant: "secondary",
    title: "Confirm evidence edit",
    description:
      "Replace this proposal with one using the selected evidence. The replacement requires a separate review and approval.",
    confirm: "Save edit",
  },
  reject: {
    label: "Reject",
    variant: "quiet",
    title: "Confirm rejection",
    description: "Reject this closure proposal and leave the obligation open.",
    confirm: "Confirm rejection",
  },
} as const;
type Choice = keyof typeof choices;

const statusText = {
  pending: "No decision was visible in the latest receipt.",
  approved: "Approval recorded. Execution is pending.",
  executed: "Execution confirmed. The obligation was completed.",
  rejected: "Rejection recorded.",
  superseded: "Edit recorded. The replacement requires a separate review.",
  expired: "The approval window expired before execution.",
  unavailable:
    "Decision or execution could not be confirmed. The proposal or your access may have changed.",
} satisfies Record<ApprovalOutcome["status"], string>;

type Attempt = {
  command: Command;
  knownId?: string;
  outcome?: ApprovalOutcome;
};

export function ApprovalReview({
  review,
  opening,
  onBack,
  onReplacement,
}: {
  review: OpenApproval;
  opening: boolean;
  onBack: () => void;
  onReplacement: (actionId: string) => void;
}) {
  const [choice, setChoice] = useState<Choice>();
  const [selection, setSelection] = useState<EvidenceSelection>({
    document: null,
    version: null,
  });
  const [attempt, setAttempt] = useState<Attempt>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const focusStatusAfterClose = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const { obligation, evidence } = review;
  const outcome = attempt?.outcome;
  const receipt = outcome && "decisionId" in outcome ? outcome : undefined;
  const replacement = receipt?.replacementActionId;
  const canCheck =
    outcome?.status === "approved" ||
    outcome?.status === "pending" ||
    outcome?.status === "unavailable";

  const { document, version } = selection;
  const editing = choice === "edit";
  const changed =
    document &&
    version &&
    (document.id !== evidence.documentId || version.id !== evidence.versionId);
  const confirmation = choice ? choices[choice] : undefined;

  function choose(event: MouseEvent<HTMLButtonElement>, next: Choice) {
    trigger.current = event.currentTarget;
    setSelection({ document: null, version: null });
    setChoice(next);
  }

  async function check(command: Command, recover = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setAttempt({ command, knownId: attempt?.knownId });
    if (recover) status.current?.focus();
    else {
      focusStatusAfterClose.current = true;
      setChoice(undefined);
    }
    const result = await (
      recover
        ? review.recoverAction(command, attempt?.knownId)
        : review.decideAction(command)
    ).catch(() => ({ status: "unavailable" }) as const);
    setAttempt({
      command,
      knownId:
        ("decisionId" in result && result.decisionId) ||
        attempt?.knownId ||
        undefined,
      outcome: result,
    });
    setBusy(false);
    running.current = false;
  }

  function confirm() {
    if (choice === "approve" || choice === "reject") {
      void check({ decision: choice });
    } else if (editing && document && version && changed) {
      void check({
        decision: "edit",
        evidence_document_id: document.id,
        evidence_document_version_id: version.id,
      });
    }
  }

  return (
    <article className="grid min-w-0 gap-4 wrap-anywhere">
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">
        Review closure proposal
      </h2>
      {outcome?.status !== "unavailable" && (
        <dl className="oc-facts">
          <dt>Effect</dt>
          <dd>Close the obligation and record the reviewed evidence.</dd>
          <dt>Proposed by</dt>
          <dd className="font-mono">{review.actorId}</dd>
          <dt>Proposal</dt>
          <dd className="font-mono">{review.actionId}</dd>
          <dt>Obligation</dt>
          <dd>
            <SourceLink href={obligation.href} label={obligation.title} />
            <p>Obligation revision {obligation.revision}</p>
          </dd>
          <dt>Evidence</dt>
          <dd>
            <SourceLink href={evidence.href} label={evidence.label} />
            <p>Version ID {evidence.versionId}</p>
          </dd>
          <dt>Expires</dt>
          <dd>
            <UtcTime timestamp={review.expiresAt} />
          </dd>
        </dl>
      )}
      {!attempt && (
        <div className="flex flex-wrap gap-2">
          {(Object.keys(choices) as Choice[]).map((key) => (
            <Button
              key={key}
              variant={choices[key].variant}
              onClick={(event) => choose(event, key)}
            >
              {choices[key].label}
            </Button>
          ))}
        </div>
      )}
      <p ref={status} role="status" tabIndex={-1} aria-atomic="true">
        {busy
          ? "Checking the recorded outcome…"
          : outcome
            ? statusText[outcome.status]
            : "Pending approval at the time of review."}
      </p>
      {receipt?.decisionId && receipt.decidedAt && (
        <p>
          Decision receipt {receipt.decisionId} ·{" "}
          <UtcTime timestamp={receipt.decidedAt} />
        </p>
      )}
      {receipt?.executionId && receipt.executedAt && (
        <p>
          Execution receipt {receipt.executionId} ·{" "}
          <UtcTime timestamp={receipt.executedAt} />
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {attempt && canCheck && (
          <Button onClick={() => void check(attempt.command, true)}>
            Check recorded outcome
          </Button>
        )}
        {replacement && (
          <Button disabled={opening} onClick={() => onReplacement(replacement)}>
            Review replacement proposal
          </Button>
        )}
        <Button variant="quiet" disabled={busy || opening} onClick={onBack}>
          Back to approvals
        </Button>
      </div>
      <Dialog
        open={!!confirmation}
        title={confirmation?.title ?? ""}
        description={confirmation?.description ?? ""}
        onOpenChange={(open) => {
          if (!open) setChoice(undefined);
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (focusStatusAfterClose.current) {
            status.current?.focus();
            focusStatusAfterClose.current = false;
          } else {
            trigger.current?.focus();
          }
        }}
      >
        <p className="wrap-anywhere">
          <bdi>{obligation.title}</bdi> · Revision {obligation.revision}
        </p>
        {editing ? (
          <fieldset className="grid min-w-0 gap-2">
            <legend className="font-semibold">Replacement evidence</legend>
            <ComplianceEvidencePicker
              loadDocuments={review.loadDocuments}
              loadVersions={review.loadVersions}
              selection={selection}
              onChoose={setSelection}
            />
            {document && version && !changed && (
              <p role="status">Choose a different evidence version.</p>
            )}
          </fieldset>
        ) : (
          <p className="wrap-anywhere">
            <bdi>{evidence.label}</bdi> · Version ID {evidence.versionId}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button ref={cancel} onClick={() => setChoice(undefined)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={editing && !changed}
            onClick={confirm}
          >
            {confirmation?.confirm}
          </Button>
        </div>
      </Dialog>
    </article>
  );
}

function SourceLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      prefetch={false}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent underline underline-offset-2"
    >
      <bdi>{label}</bdi> (opens in a new tab)
    </Link>
  );
}
