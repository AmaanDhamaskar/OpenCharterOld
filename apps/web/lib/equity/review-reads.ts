import "server-only";

import {
  equityReviewMetadataLimits,
  parseEquityDecisionReceipt,
  parsePendingEquityPage,
  parsePendingEquityProposal,
  PROPOSAL_JSON_MAX_BYTES,
  type EquityReviewIdentity,
  type ProposalReviewSummary,
} from "@opencharter/equity/server";
import type { z } from "zod";
import { openEquityReviewAuthority } from "./review-access";
import {
  reviewDetailInput,
  reviewPageInput,
  reviewRecoveryInput,
} from "./review-input";
import {
  EquityReviewError,
  readReviewRpc,
  type ReviewRequest,
} from "./review-transport";

export { EquityReviewError };

const deadlineMs = 10_000;

async function read<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  cancellation: AbortSignal | undefined,
  operation: (selection: z.output<S>, request: ReviewRequest) => Promise<T>,
) {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout.signal])
    : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  const abort = new EquityReviewError("cancelled");
  const check = () => {
    if (performance.now() >= deadline) timeout.abort();
    signal.throwIfAborted();
  };
  let onAbort: (() => void) | undefined;
  try {
    check();
    const parsed = schema.safeParse(input);
    check();
    if (!parsed.success) throw new EquityReviewError("invalid_request");
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(abort);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation(parsed.data, { signal, check }),
    ]);
    check();
    return result;
  } catch (error) {
    if (timeout.signal.aborted || performance.now() >= deadline)
      throw new EquityReviewError("timeout");
    if (cancellation?.aborted) throw abort;
    if (error instanceof EquityReviewError) throw error;
    throw new EquityReviewError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function rpcScope(identity: EquityReviewIdentity) {
  return {
    p_company_id: identity.company_id,
    p_membership_id: identity.membership_id,
    p_membership_updated_at: identity.membership_updated_at,
    p_expected_revision: identity.expected_revision,
  };
}

function targetScope(
  target: Pick<ProposalReviewSummary, "request_id" | "review_sha256">,
) {
  return {
    p_request_id: target.request_id,
    p_review_sha256: target.review_sha256,
  };
}

export function readPendingEquityPage(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return read(
    reviewPageInput,
    input,
    cancellation,
    async (
      { company_id, actor_id, expected_revision, limit, before, grant },
      request,
    ) => {
      const access = await openEquityReviewAuthority(
        { company_id, actor_id },
        grant,
        request,
      );
      const identity = {
        company_id,
        actor_id,
        expected_revision,
        ...access.grant,
      };
      const body = await readReviewRpc(
        access,
        "page",
        {
          ...rpcScope(identity),
          p_limit: limit,
          ...(before && {
            p_before_proposed_at: before.proposed_at,
            p_before_request_id: before.request_id,
          }),
        },
        equityReviewMetadataLimits.pageBytes,
        request,
      );
      const page = parsePendingEquityPage(body, { ...identity, limit, before });
      request.check();
      if (!page) throw new EquityReviewError("unavailable");
      await access.recheck();
      return page;
    },
  );
}

export function readPendingEquityProposal(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return read(
    reviewDetailInput,
    input,
    cancellation,
    async ({ identity, summary }, request) => {
      const access = await openEquityReviewAuthority(
        identity,
        identity,
        request,
      );
      const body = await readReviewRpc(
        access,
        "detail",
        {
          ...rpcScope(identity),
          ...targetScope(summary),
        },
        PROPOSAL_JSON_MAX_BYTES,
        request,
      );
      const proposal = parsePendingEquityProposal(body, { identity, summary });
      request.check();
      if (!proposal) throw new EquityReviewError("unavailable");
      await access.recheck();
      return proposal;
    },
  );
}

export function recoverEquityDecision(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return read(
    reviewRecoveryInput,
    input,
    cancellation,
    async (attempt, request) => {
      const access = await openEquityReviewAuthority(attempt, attempt, request);
      try {
        const body = await readReviewRpc(
          access,
          "recovery",
          {
            ...rpcScope(attempt),
            ...targetScope(attempt),
          },
          equityReviewMetadataLimits.receiptBytes,
          request,
        );
        const receipt = parseEquityDecisionReceipt(body, attempt);
        request.check();
        if (!receipt) throw new EquityReviewError("uncertain");
        await access.recheck();
        return { status: "historical" as const, receipt };
      } catch (error) {
        if (
          error instanceof EquityReviewError &&
          (error.code === "unauthenticated" || error.code === "forbidden")
        )
          throw error;
        throw new EquityReviewError("uncertain");
      }
    },
  );
}
