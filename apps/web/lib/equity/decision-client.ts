import "server-only";

import type { EquityCommand, EquityResponse } from "@opencharter/core";
import {
  parseEquityDecisionReceipt,
  type EquityDecisionExpectation,
  type EquityDecisionReceipt,
} from "@opencharter/equity/server";
import { EquityWorkerError, sendEquityCommand } from "./index";
import { openEquityReviewAuthority } from "./review-access";
import { reviewDecisionInput } from "./review-input";
import { readBoundPendingEquityProposal } from "./review-reads";
import { withEquityReviewRequest } from "./review-request";
import { EquityReviewError, postReviewDecision } from "./review-transport";

export { recoverEquityDecision } from "./review-reads";
export { EquityReviewError } from "./review-transport";

type PostingStatus =
  | { status: "not_requested" }
  | {
      status: "not_dispatched";
      code: Exclude<EquityWorkerError["code"], "uncertain">;
    }
  | { status: "unconfirmed" }
  | {
      status: "posted";
      receipt: Extract<
        EquityResponse,
        { command: "execute_approved" }
      >["receipt"];
    };

type DecisionResult =
  | { status: "unconfirmed"; attempt: EquityDecisionExpectation }
  | {
      status: "recorded";
      receipt: EquityDecisionReceipt;
      posting: PostingStatus;
    };

async function executeFreshApproval(
  receipt: EquityDecisionReceipt,
  batchSha256: string,
  cancellation?: AbortSignal,
): Promise<PostingStatus> {
  if (receipt.decision === "reject") return { status: "not_requested" };
  const command: EquityCommand = {
    command: "execute_approved",
    company_id: receipt.company_id,
    actor_id: receipt.actor_id,
    membership_id: receipt.membership_id,
    membership_updated_at: receipt.membership_updated_at,
    expected_revision: receipt.expected_revision,
    intent: receipt.intent,
    request_id: receipt.request_id,
    decision_id: receipt.decision_id,
    review_sha256: receipt.review_sha256,
    batch_sha256: batchSha256,
  };
  try {
    const result = await sendEquityCommand(command, cancellation);
    return result.command === "execute_approved"
      ? { status: "posted", receipt: result.receipt }
      : { status: "unconfirmed" };
  } catch (error) {
    if (error instanceof EquityWorkerError && error.code !== "uncertain")
      return { status: "not_dispatched", code: error.code };
    return { status: "unconfirmed" };
  }
}

/** Call from a trusted server handler after explicit confirmation of the reviewed effect. */
export async function recordEquityDecision(
  input: unknown,
  cancellation?: AbortSignal,
): Promise<DecisionResult> {
  let submitted: EquityDecisionExpectation | undefined;
  const recorded = await withEquityReviewRequest(
    reviewDecisionInput,
    input,
    cancellation,
    async ({ identity, summary, decision }, request) => {
      const access = await openEquityReviewAuthority(
        identity,
        identity,
        request,
      );
      const proposal = await readBoundPendingEquityProposal(
        identity,
        summary,
        access,
        request,
      );
      const attempt = {
        ...identity,
        intent: proposal.intent,
        request_id: proposal.request_id,
        review_sha256: proposal.review_sha256,
        decision,
      };
      const bytes = await postReviewDecision(access, attempt, request, {
        before: access.requireLiveSession,
        onDispatch: () => {
          submitted = attempt;
        },
      });
      const receipt = parseEquityDecisionReceipt(bytes, attempt);
      request.check();
      if (!receipt) throw new EquityReviewError("uncertain");
      return {
        status: "verified" as const,
        receipt,
        batchSha256: proposal.batch_sha256,
      };
    },
  ).catch((error: unknown) => {
    if (
      submitted &&
      !(
        error instanceof EquityReviewError &&
        (error.code === "forbidden" || error.code === "changed")
      )
    )
      return { status: "unconfirmed" as const, attempt: submitted };
    throw error;
  });
  if (recorded.status === "unconfirmed") return recorded;
  const { receipt, batchSha256 } = recorded;
  const posting = await executeFreshApproval(
    receipt,
    batchSha256,
    cancellation,
  );
  return { status: "recorded", receipt, posting };
}
