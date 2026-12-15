import "server-only";

import {
  recordEquityDecision,
  recoverEquityDecision,
} from "../../../../lib/equity/decision-client";
import { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";
import {
  EquityReviewError,
  readPostingReviewPage,
  readPostingReviewPreview,
} from "../../../../lib/equity/posting-review-preview";
import { recoverEquityPosting } from "../../../../lib/equity/posting-status";
import { reviewDecisionInput } from "../../../../lib/equity/review-input";
import { DecisionForm, type DecisionNotice } from "./decision-form";
import { ReviewDetails } from "./review-details";
import type { QueuePage, ReviewSelection } from "./review-queue";

type VerifiedQueue = Awaited<ReturnType<typeof readPostingReviewPage>>;
type Confirmation = Awaited<
  ReturnType<typeof readPostingReviewPreview>
>["confirmation"];

function reviewFailure(error: unknown) {
  return error instanceof EquityReviewError
    ? error.message
    : "Equity review is unavailable.";
}

function prepareRecovery(
  { identity, summary }: Confirmation,
  known?: { choice: "approve" | "reject"; id: string },
) {
  async function recoverAction(value: unknown): Promise<DecisionNotice> {
    "use server";
    const parsed = reviewDecisionInput.shape.decision.safeParse(value);
    if (!parsed.success || (known && known.choice !== parsed.data))
      return { message: "Decision unconfirmed." };

    const decision = parsed.data;
    const attempt = {
      ...identity,
      decision,
      intent: summary.intent,
      request_id: summary.request_id,
      review_sha256: summary.review_sha256,
      decision_id: known?.id,
    };
    const committed = await recoverEquityDecision(attempt).catch(() => null);
    if (!committed) {
      return { message: "Decision unconfirmed.", recovery: decision };
    }
    if (decision === "reject")
      return { message: "Recorded rejection confirmed." };

    const posting = await recoverEquityPosting({
      ...identity,
      intent: attempt.intent,
      request_id: attempt.request_id,
      review_sha256: attempt.review_sha256,
      decision_id: committed.receipt.decision_id,
      batch_sha256: summary.batch_sha256,
    });
    if (posting.status === "historical") {
      return {
        message: "Recorded approval and posting confirmed.",
        revision: posting.receipt.ledger_revision,
      };
    }
    return {
      message: "Recorded approval confirmed. Posting unconfirmed.",
      recovery: decision,
    };
  }
  return recoverAction;
}

function uncertainNotice(
  confirmation: Confirmation,
  message: string,
  choice: "approve" | "reject",
  id?: string,
): DecisionNotice {
  return {
    message,
    recovery: choice,
    recoverAction: id
      ? prepareRecovery(confirmation, { choice, id })
      : undefined,
  };
}

async function readPreview(input: Confirmation): Promise<ReviewSelection> {
  const { confirmation, display } = await readPostingReviewPreview(input);
  const { identity, summary } = confirmation;

  async function decideAction(value: unknown): Promise<DecisionNotice> {
    "use server";
    const parsed = reviewDecisionInput.shape.decision.safeParse(value);
    if (!parsed.success) return { message: "Choose approval or rejection." };

    const decision = parsed.data;
    try {
      const result = await recordEquityDecision({
        identity,
        summary,
        decision,
      });
      if (result.status === "unconfirmed") {
        return uncertainNotice(
          confirmation,
          "Decision unconfirmed.",
          decision,
          result.attempt.decision_id,
        );
      }
      switch (result.posting.status) {
        case "not_requested":
          return { message: "Rejection recorded." };
        case "posted":
          return {
            message: "Posting confirmed.",
            revision: result.posting.receipt.ledger_revision,
          };
        case "not_dispatched":
          return uncertainNotice(
            confirmation,
            "Approval recorded. The posting did not proceed.",
            decision,
            result.receipt.decision_id,
          );
        case "unconfirmed":
          return uncertainNotice(
            confirmation,
            "Approval recorded. Posting unconfirmed.",
            decision,
            result.receipt.decision_id,
          );
      }
    } catch (error) {
      return { message: reviewFailure(error) };
    }
  }

  return {
    view: (
      <>
        <ReviewDetails display={display} requestId={summary.request_id} />
        <DecisionForm
          key={summary.request_id}
          revision={display.revision}
          decideAction={decideAction}
          recoverAction={prepareRecovery(confirmation)}
        />
      </>
    ),
  };
}

function prepareQueue({
  identity,
  summaries,
  nextCursor,
}: VerifiedQueue): QueuePage {
  async function selectAction(data: FormData): Promise<ReviewSelection> {
    "use server";
    const requestId = data instanceof FormData ? data.get("request") : null;
    const summary = summaries.find(
      ({ request_id }) => request_id === requestId,
    );
    if (!summary) return { error: "Select a pending posting request." };

    try {
      return await readPreview({ identity, summary });
    } catch (error) {
      return { error: reviewFailure(error) };
    }
  }

  async function nextAction(): Promise<QueuePage> {
    "use server";
    if (!nextCursor) return { error: "There are no more requests." };
    try {
      const { membership_id, membership_updated_at, ...selection } = identity;
      return prepareQueue(
        await readPostingReviewPage({
          ...selection,
          grant: { membership_id, membership_updated_at },
          before: nextCursor,
        }),
      );
    } catch (error) {
      return { error: reviewFailure(error) };
    }
  }

  return {
    rows: summaries.map(
      ({ request_id, submission_id, intent, proposed_at, batch_size }) => ({
        requestId: request_id,
        submissionId: submission_id,
        label: intent === "post_native" ? "Native posting" : "OCF import",
        proposedAt: proposed_at,
        objectCount: batch_size,
      }),
    ),
    revision: identity.expected_revision,
    selectAction,
    nextAction: nextCursor ? nextAction : undefined,
  };
}

export async function readInitialQueue(companyId: string, userId: string) {
  try {
    const { selection } = await readBoundEquityLedger({
      mode: "initial",
      companyId,
      userId,
    });
    return prepareQueue(
      await readPostingReviewPage({
        company_id: companyId,
        actor_id: userId,
        expected_revision: selection.revision,
        grant: {
          membership_id: selection.membershipId,
          membership_updated_at: selection.membershipUpdatedAt,
        },
      }),
    );
  } catch {
    return null;
  }
}
