"use client";

import type { ReviewDecision, ReviewProposal } from "@opencharter/core";
import { Button, Textarea } from "@opencharter/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { TermSubmission } from "../../../lib/vault/term-review-presentation";

const labels = {
  party: "Party",
  effectiveDate: "Effective date",
  executionDate: "Execution date",
  expirationDate: "Expiration date",
  renewalDate: "Renewal date",
  amount: "Amount",
  liabilityCap: "Liability cap",
  valuationCap: "Valuation cap",
  governingLaw: "Governing law",
  noticePeriod: "Notice period",
  renewal: "Renewal",
  termination: "Termination",
  assignment: "Assignment",
  discount: "Discount",
} satisfies Record<ReviewProposal["field"], string>;

const outcomes = {
  confirm: "Accepted",
  correct: "Corrected",
  dismiss: "Dismissed",
} satisfies Record<ReviewDecision["action"], string>;

const confirmations = {
  confirm: {
    title: "Accept suggestion?",
    effect:
      "Record the suggested value as the reviewed value and close this suggestion.",
    button: "Confirm acceptance",
  },
  dismiss: {
    title: "Dismiss suggestion?",
    effect: "Close this suggestion without recording a reviewed value.",
    button: "Confirm dismissal",
  },
};

const decisionDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function correctionHint(field: ReviewProposal["field"]) {
  switch (field) {
    case "effectiveDate":
    case "executionDate":
    case "expirationDate":
    case "renewalDate":
      return "Use YYYY-MM-DD.";
    case "amount":
    case "liabilityCap":
    case "valuationCap":
      return "Enter a currency code and exact decimal with a space between them, for example USD 1250.00.";
    default:
      return "Enter the replacement value, up to 512 characters.";
  }
}

export function VaultTermField({
  proposal,
  index,
  decision,
  canDecide,
  busy,
  focus,
  onSource,
  onDecide,
}: {
  proposal: ReviewProposal;
  index: number;
  decision: ReviewDecision | undefined;
  canDecide: boolean;
  busy: boolean;
  focus?: {
    control: "recorded" | "replacement";
    move: (target: HTMLElement | null) => void;
  };
  onSource: () => void;
  onDecide: (submission: TermSubmission) => void;
}) {
  const id = useId();
  const [correction, setCorrection] = useState<string | null>(null);
  const [pending, setPending] = useState<keyof typeof confirmations | null>(
    null,
  );
  const correctionInput = useRef<HTMLTextAreaElement>(null);
  const correctButton = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const recorded = useRef<HTMLParagraphElement>(null);
  const undecided = canDecide && !decision;
  if (!undecided && (correction !== null || pending !== null)) {
    setCorrection(null);
    setPending(null);
  }
  const editing = undecided && correction !== null;
  const confirming = undecided ? pending : null;
  const label = labels[proposal.field];
  const sourceLabel = `Show source on page ${proposal.source.page}`;

  useEffect(() => {
    if (editing) correctionInput.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (confirming) cancelConfirmation.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (focus) {
      focus.move(
        focus.control === "replacement"
          ? correctionInput.current
          : recorded.current,
      );
    }
  }, [focus]);

  return (
    <article className="grid gap-2 py-4" aria-labelledby={id}>
      <h4 id={id} className="font-semibold">
        {label}
      </h4>
      <dl className="grid gap-2">
        <div>
          <dt className="text-text-secondary">Suggested value</dt>
          <dd className="whitespace-pre-wrap">
            <bdi>{proposal.value}</bdi>
          </dd>
        </div>
        {decision?.reviewedValue != null && (
          <div>
            <dt className="text-text-secondary">Reviewed value</dt>
            <dd className="whitespace-pre-wrap">
              <bdi>{decision.reviewedValue}</bdi>
            </dd>
          </div>
        )}
      </dl>
      <Button
        variant="quiet"
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) onSource();
        }}
        aria-label={`${sourceLabel} for ${label.toLowerCase()}`}
      >
        {sourceLabel}
      </Button>
      {decision && (
        <div>
          <p tabIndex={-1} ref={recorded} className="font-semibold">
            {outcomes[decision.action]}
          </p>
          <p className="text-sm text-text-secondary">
            <time dateTime={decision.createdAt}>
              {decisionDate.format(new Date(decision.createdAt))} UTC
            </time>
          </p>
          <p className="text-sm text-text-secondary">
            Reviewer {decision.actorId}
          </p>
        </div>
      )}
      {undecided && (
        <div className="grid gap-2">
          {editing ? (
            <>
              <label htmlFor={`${id}-replacement`}>Replacement value</label>
              <p id={`${id}-format`} className="text-sm text-text-secondary">
                {correctionHint(proposal.field)}
              </p>
              <Textarea
                id={`${id}-replacement`}
                aria-describedby={`${id}-format`}
                ref={correctionInput}
                maxLength={512}
                value={correction}
                readOnly={busy}
                onChange={(event) => setCorrection(event.currentTarget.value)}
              />
              <p
                id={`${id}-correction-effect`}
                className="text-sm text-text-secondary"
              >
                Save this replacement as the reviewed value and close this
                suggestion.
              </p>
              <Button
                variant="primary"
                aria-disabled={busy || undefined}
                aria-describedby={`${id}-correction-effect`}
                onClick={() => {
                  if (busy) return;
                  onDecide({
                    proposalIndex: index,
                    action: "correct",
                    correction,
                  });
                }}
              >
                Save correction
              </Button>
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => {
                  setCorrection(null);
                  // The next render restores the original control.
                  requestAnimationFrame(() => correctButton.current?.focus());
                }}
              >
                Cancel correction
              </Button>
            </>
          ) : confirming ? (
            <div
              className="grid gap-2"
              role="group"
              aria-labelledby={`${id}-confirmation`}
            >
              <p id={`${id}-confirmation`} className="font-semibold">
                {confirmations[confirming].title}
              </p>
              <p
                id={`${id}-confirmation-effect`}
                className="text-sm text-text-secondary"
              >
                {confirmations[confirming].effect}
              </p>
              <Button
                ref={cancelConfirmation}
                variant="quiet"
                disabled={busy}
                onClick={() => {
                  const trigger =
                    confirming === "confirm" ? acceptButton : dismissButton;
                  setPending(null);
                  requestAnimationFrame(() => trigger.current?.focus());
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                aria-disabled={busy || undefined}
                aria-describedby={`${id}-confirmation-effect`}
                onClick={() => {
                  if (!busy)
                    onDecide({ proposalIndex: index, action: confirming });
                }}
              >
                {confirmations[confirming].button}
              </Button>
            </div>
          ) : (
            <>
              <Button
                ref={acceptButton}
                disabled={busy}
                onClick={() => setPending("confirm")}
              >
                Accept
              </Button>
              <Button
                ref={correctButton}
                disabled={busy}
                onClick={() => setCorrection(proposal.value)}
              >
                Correct
              </Button>
              <Button
                ref={dismissButton}
                disabled={busy}
                onClick={() => setPending("dismiss")}
              >
                Dismiss
              </Button>
            </>
          )}
        </div>
      )}
    </article>
  );
}
