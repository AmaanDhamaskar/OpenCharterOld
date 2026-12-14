"use client";

import type { ReviewProposal } from "@opencharter/core";
import { Button, SinglePageDocumentViewer } from "@opencharter/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  decideFromAction,
  readReviewFromAction,
} from "../../../lib/vault/term-review-actions";
import {
  findSubmittedDecision,
  verifiedProposalSource,
  type TermSubmission,
} from "../../../lib/vault/term-review-presentation";
import { VaultTermField } from "./vault-term-field";

type ReadAction = (page: number) => ReturnType<typeof readReviewFromAction>;
type ReadResult = Awaited<ReturnType<ReadAction>>;
type DecideAction = (
  submission: TermSubmission,
) => ReturnType<typeof decideFromAction>;
type Source = ReviewProposal["source"];
type Selection = { index: number; proposal: ReviewProposal };
type Feedback = {
  message: string;
  error: boolean;
  focus?:
    "feedback" | { proposalIndex: number; control: "recorded" | "replacement" };
};

const reviewMessages = {
  queued: "Document processing is in progress.",
  failed: "Document processing failed. The original is available above.",
  unavailable: "Extracted review is unavailable for this version.",
  empty: "No text could be extracted from this version.",
  ready: "Document processing is complete.",
};
const readErrors = {
  invalid_request: "Review page unavailable.",
  unauthenticated: "Sign in again to open the document review.",
  forbidden: "Document review is unavailable.",
  not_found: "Review page unavailable.",
  unavailable: "Review could not be loaded. Try refreshing the review.",
};
const decisionErrors = {
  invalid_request: "Check the replacement value and its format before saving.",
  unauthenticated: "Sign in again to review terms.",
  forbidden: "Your current access does not allow this decision.",
  not_found: "This term is no longer available for review.",
  unavailable:
    "The decision service is unavailable. Refresh the review to check its status.",
  conflict: "The version or decision changed.",
  ambiguous:
    "The decision could not be confirmed. Refresh the review to check its outcome.",
};
const pollLimit = 6;
const pollDelayMs = 2500;

async function requestPage(
  action: ReadAction,
  page: number,
): Promise<ReadResult> {
  try {
    return await action(page);
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

export function VaultTermReview({
  initial,
  initialPage,
  initialSource,
  readPageAction,
  decideAction,
}: {
  initial: ReadResult;
  initialPage: number;
  initialSource: Source | null;
  readPageAction: ReadAction;
  decideAction?: DecideAction;
}) {
  const [result, setResult] = useState(initial);
  const [page, setPage] = useState(initialPage);
  const [source, setSource] = useState(initialSource);
  const [focusRequest, setFocusRequest] = useState(0);
  const [busy, setBusy] = useState<"reading" | "deciding" | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [polls, setPolls] = useState(0);
  const feedbackMessage = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const review = result.ok ? result.review : null;
  const canDecide = Boolean(decideAction && review?.isCurrent);
  const queued = review?.status === "queued";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (feedback?.focus === "feedback") feedbackMessage.current?.focus();
  }, [feedback]);

  const readPage = useCallback(
    async (requestedPage: number, selected?: Selection) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy("reading");
      setFeedback(undefined);
      setSource(null);
      try {
        const next = await requestPage(readPageAction, requestedPage);
        if (!mounted.current) return;
        setPage(requestedPage);
        setResult(next);
        if (selected && next.ok) {
          const verified = verifiedProposalSource(
            next.review,
            selected.index,
            selected.proposal,
          );
          if (verified) {
            setSource(verified);
            setFocusRequest((previous) => previous + 1);
          } else {
            setFeedback({
              message: "The source passage could not be verified.",
              error: true,
            });
          }
        }
      } finally {
        inFlight.current = false;
        if (mounted.current) setBusy(null);
      }
    },
    [readPageAction],
  );

  useEffect(() => {
    if (!queued || busy || polls >= pollLimit) return;
    const timer = setTimeout(() => {
      setPolls((attempts) => attempts + 1);
      void readPage(page);
    }, pollDelayMs);
    return () => clearTimeout(timer);
  }, [queued, busy, polls, readPage, page]);

  async function submit(submission: TermSubmission) {
    if (!decideAction || !canDecide || inFlight.current) return;
    inFlight.current = true;
    setBusy("deciding");
    setFeedback(undefined);
    try {
      const outcome = await decideAction(submission).catch(
        () => ({ ok: false, code: "ambiguous" }) as const,
      );
      if (!mounted.current) return;
      if (!outcome.ok && outcome.code === "invalid_request") {
        setFeedback({
          message: decisionErrors.invalid_request,
          error: true,
          focus:
            submission.action === "correct"
              ? {
                  proposalIndex: submission.proposalIndex,
                  control: "replacement",
                }
              : "feedback",
        });
        return;
      }

      // Refresh provenance, head and access even when the write was rejected.
      // Only an ambiguous response can recover without a bound acknowledgement.
      const next = await requestPage(readPageAction, page);
      if (!mounted.current) return;
      setResult(next);
      setSource(null);
      const recorded =
        next.ok &&
        (outcome.ok || outcome.code === "ambiguous") &&
        findSubmittedDecision(
          next.review,
          submission,
          outcome.ok ? outcome.decisionId : undefined,
        );
      if (recorded) {
        setFeedback({
          message: "Decision recorded.",
          error: false,
          focus: { proposalIndex: recorded.proposalIndex, control: "recorded" },
        });
      } else {
        const code = outcome.ok ? "ambiguous" : outcome.code;
        setFeedback({
          message: decisionErrors[code],
          error: true,
          focus: "feedback",
        });
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  const decisions = new Map(
    review?.decisions.map((decision) => [decision.proposalIndex, decision]),
  );
  const ready = review?.status === "ready";
  const focus = feedback?.focus;
  return (
    <section
      className="mt-6 grid gap-3"
      aria-labelledby="document-review-title"
    >
      <h2 id="document-review-title" className="text-xl font-semibold">
        Document review
      </h2>
      <p role="status" className="text-text-secondary">
        {busy === "deciding"
          ? "Recording decision…"
          : busy === "reading"
            ? "Loading review…"
            : review
              ? reviewMessages[review.status]
              : null}
      </p>
      {feedback && (
        <p
          role={feedback.error ? "alert" : "status"}
          ref={feedbackMessage}
          tabIndex={focus === "feedback" ? -1 : undefined}
        >
          {feedback.message}
        </p>
      )}
      {!result.ok && <p role="alert">{readErrors[result.code]}</p>}
      {review && !review.isCurrent && (
        <p className="text-text-secondary">
          This historical version is read-only.
        </p>
      )}
      {queued && polls >= pollLimit && (
        <p className="text-text-secondary">
          Processing is still in progress. Refresh the review to check again.
        </p>
      )}
      <div>
        <Button disabled={busy !== null} onClick={() => void readPage(page)}>
          Refresh review
        </Button>
      </div>
      {ready && (
        <SinglePageDocumentViewer
          title="Extracted page text"
          page={review.page}
          pageCount={review.pageCount}
          loadedPage={{ page: review.page, text: review.pageText }}
          onPageChange={(next) => void readPage(next)}
          selection={source}
          focusRequest={focusRequest}
          fields={
            review.proposals.length ? (
              <div className="divide-y divide-outline-subtle">
                {review.proposals.map((proposal, index) => (
                  <VaultTermField
                    key={index}
                    proposal={proposal}
                    index={index}
                    decision={decisions.get(index)}
                    canDecide={canDecide}
                    busy={busy !== null}
                    focus={
                      typeof focus === "object" && focus.proposalIndex === index
                        ? focus
                        : undefined
                    }
                    onSource={() =>
                      void readPage(proposal.source.page, { index, proposal })
                    }
                    onDecide={(submission) => void submit(submission)}
                  />
                ))}
              </div>
            ) : (
              <p className="text-text-secondary">No terms were suggested.</p>
            )
          }
        />
      )}
    </section>
  );
}
