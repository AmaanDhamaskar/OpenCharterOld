"use client";

import type { ReviewProposal } from "@opencharter/core";
import { Badge, Button, SinglePageDocumentViewer } from "@opencharter/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
type DecisionFocusTarget =
  | { control: "feedback" }
  | { proposalIndex: number; control: "recorded" | "replacement" };
type Feedback = {
  message: string;
  error: boolean;
  focus?: DecisionFocusTarget & {
    move: (target: HTMLElement | null) => void;
  };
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
const VersionStatus = createContext<boolean | null>(null);

export function VaultVersionStatus({
  initialIsCurrent,
}: {
  initialIsCurrent: boolean;
}) {
  const isCurrent = useContext(VersionStatus) ?? initialIsCurrent;
  return <Badge>{isCurrent ? "Current" : "Historical"}</Badge>;
}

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

function focusWasLost(previous: Element | null) {
  return (
    previous &&
    (document.activeElement === document.body ||
      document.activeElement === previous) &&
    (!previous.isConnected || previous.matches(":disabled"))
  );
}

export function VaultTermReview({
  version,
  initial,
  initialPage,
  initialSource,
  readPageAction,
  decideAction,
}: {
  version: ReactNode;
  initial: ReadResult;
  initialPage: number;
  initialSource: Source | null;
  readPageAction: ReadAction;
  decideAction: DecideAction;
}) {
  const [{ result, isCurrent }, setReview] = useState({
    result: initial,
    isCurrent: initial.ok ? initial.review.isCurrent : null,
  });
  const [page, setPage] = useState(initialPage);
  const [source, setSource] = useState(initialSource);
  const [focusSelection, setFocusSelection] = useState(true);
  const [focusRequest, setFocusRequest] = useState(0);
  const [busy, setBusy] = useState<"reading" | "deciding" | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [polls, setPolls] = useState(0);
  const feedbackMessage = useRef<HTMLParagraphElement>(null);
  const readError = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusBeforeReadResult = useRef<Element | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const review = result.ok ? result.review : null;
  const canDecide = result.ok && result.canWrite;
  const queued = review?.status === "queued";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (feedback?.focus?.control === "feedback")
      feedback.focus.move(feedbackMessage.current);
  }, [feedback]);

  useEffect(() => {
    const previous = focusBeforeReadResult.current;
    focusBeforeReadResult.current = null;
    // Identify the control focused at settlement, including a move during the read.
    if (focusWasLost(previous)) {
      (readError.current ?? heading.current)?.focus();
    }
  }, [result]);

  const applyReview = useCallback((next: ReadResult) => {
    setReview((previous) => ({
      result: next,
      isCurrent: next.ok ? next.review.isCurrent : previous.isCurrent,
    }));
  }, []);

  const readPage = useCallback(
    async (requestedPage: number, selected?: Selection) => {
      if (inFlight.current) return;
      const focusAtRequest = document.activeElement;
      inFlight.current = true;
      setBusy("reading");
      setFeedback(undefined);
      try {
        const next = await requestPage(readPageAction, requestedPage);
        if (!mounted.current) return;
        const activeElement = document.activeElement;
        focusBeforeReadResult.current = activeElement;
        setPage(requestedPage);
        applyReview(next);
        setSource(null);
        if (selected && next.ok) {
          const verified = verifiedProposalSource(
            next.review,
            selected.index,
            selected.proposal,
          );
          if (verified) {
            setFocusSelection(activeElement === focusAtRequest);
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
    [applyReview, readPageAction],
  );

  useEffect(() => {
    if (!queued || busy || polls >= pollLimit) return;
    const timer = setTimeout(() => {
      if (inFlight.current) return;
      setPolls((attempts) => attempts + 1);
      void readPage(page);
    }, pollDelayMs);
    return () => clearTimeout(timer);
  }, [queued, busy, polls, readPage, page]);

  async function submit(submission: TermSubmission) {
    if (!canDecide || inFlight.current) return;
    const trigger = document.activeElement;

    function decisionFocus(target: DecisionFocusTarget) {
      const previous = document.activeElement;
      return {
        ...target,
        move(element: HTMLElement | null) {
          // Check after rendering so a control removed by the result can
          // recover focus while another usable control keeps it.
          if (
            (document.activeElement === previous &&
              (previous === trigger || previous === document.body)) ||
            focusWasLost(previous)
          ) {
            element?.focus();
          }
        },
      };
    }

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
          focus: decisionFocus(
            submission.action === "correct"
              ? {
                  proposalIndex: submission.proposalIndex,
                  control: "replacement",
                }
              : { control: "feedback" },
          ),
        });
        return;
      }
      const accessDenied =
        !outcome.ok &&
        (outcome.code === "forbidden" || outcome.code === "unauthenticated");
      if (accessDenied) {
        const focus = decisionFocus({ control: "feedback" });
        setReview((previous) =>
          previous.result.ok
            ? { ...previous, result: { ...previous.result, canWrite: false } }
            : previous,
        );
        setFeedback({
          message: decisionErrors[outcome.code],
          error: true,
          focus,
        });
      }

      // Refresh provenance, head and access even when the write was rejected.
      // Only an ambiguous response can recover without a bound acknowledgement.
      const next = await requestPage(readPageAction, page);
      if (!mounted.current) return;
      if (accessDenied) focusBeforeReadResult.current = document.activeElement;
      applyReview(next);
      setSource(null);
      if (accessDenied) return;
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
          focus: decisionFocus({
            proposalIndex: recorded.proposalIndex,
            control: "recorded",
          }),
        });
      } else {
        const code = outcome.ok ? "ambiguous" : outcome.code;
        setFeedback({
          message: decisionErrors[code],
          error: true,
          focus: decisionFocus({ control: "feedback" }),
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
  const processingStatus =
    queued && polls >= pollLimit
      ? "Processing is still in progress. Refresh the review to check again."
      : review && reviewMessages[review.status];
  const status =
    feedback && !feedback.error ? feedback.message : processingStatus;
  return (
    <>
      <VersionStatus.Provider value={isCurrent}>
        {version}
      </VersionStatus.Provider>
      <section
        className="mt-6 grid gap-3"
        aria-labelledby="document-review-title"
      >
        <h2
          id="document-review-title"
          className="text-xl font-semibold"
          ref={heading}
          tabIndex={-1}
        >
          Document review
        </h2>
        <p role="status" className="text-text-secondary">
          {busy === "deciding"
            ? "Recording decision…"
            : busy === "reading"
              ? "Loading review…"
              : status}
        </p>
        {feedback?.error && (
          <p
            role="alert"
            ref={feedbackMessage}
            tabIndex={focus?.control === "feedback" ? -1 : undefined}
          >
            {feedback.message}
          </p>
        )}
        {!result.ok && (
          <p role="alert" ref={readError} tabIndex={-1}>
            {readErrors[result.code]}
          </p>
        )}
        {review && !review.isCurrent && (
          <p className="text-text-secondary">
            This historical version is read-only.
          </p>
        )}
        <div>
          <Button
            aria-disabled={busy !== null || undefined}
            onClick={() => void readPage(page)}
          >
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
            focusSelection={focusSelection}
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
                        focus &&
                        focus.control !== "feedback" &&
                        focus.proposalIndex === index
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
    </>
  );
}
