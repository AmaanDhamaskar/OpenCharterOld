import "server-only";

import {
  equityResponseSchema,
  equityWireLimits,
  getEquityPermissions,
  matchesEquityResponse,
  type EquityResponse,
} from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getEquityWorkerSession } from "../auth/session";
import {
  reviewPostingInput,
  reviewSelection,
  reviewTimestamp,
} from "./review-input";
import { withEquityReviewRequest } from "./review-request";
import { EquityReviewError, readReviewRpc } from "./review-transport";

const workspaceGrant = z.strictObject({
  company_id: reviewSelection.shape.company_id,
  user_id: reviewSelection.shape.actor_id,
  id: reviewSelection.shape.company_id,
  updated_at: reviewTimestamp,
  role: z.unknown(),
  workspace_scopes: z.unknown(),
});

const unconfirmed = { status: "unconfirmed" } as const;

type PostingStatus =
  | typeof unconfirmed
  | {
      status: "historical";
      receipt: Extract<
        EquityResponse,
        { command: "execute_approved" }
      >["receipt"];
    };

/** Recover a committed posting from the exact facts held by the approving server. */
export function recoverEquityPosting(
  input: unknown,
  cancellation?: AbortSignal,
): Promise<PostingStatus> {
  return withEquityReviewRequest(
    reviewPostingInput,
    input,
    cancellation,
    async (attempt, request): Promise<PostingStatus> => {
      const config = supabaseConfig();
      if (!config) return unconfirmed;

      async function verifySession() {
        const session = await getEquityWorkerSession(
          request.signal,
          request.check,
        );
        request.check();
        if (
          session.status !== "authorized" ||
          session.companyId !== attempt.company_id ||
          session.verified.user.id !== attempt.actor_id ||
          session.expiry <= Date.now()
        ) {
          throw new EquityReviewError("forbidden");
        }
        return session;
      }

      const { bearer, expiry } = await verifySession();
      const connection = { ...config, bearer };
      const scope = {
        p_company_id: attempt.company_id,
        p_membership_id: attempt.membership_id,
        p_membership_updated_at: attempt.membership_updated_at,
      };

      async function verifyWorkspaceGrant() {
        request.check();
        if (expiry <= Date.now())
          throw new EquityReviewError("unauthenticated");
        const body = await readReviewRpc(
          connection,
          "workspaceGrant",
          { ...scope, p_actor_id: attempt.actor_id },
          equityWireLimits.responseBytes,
          request,
        );
        const decoded = decodeProposalJsonBytes(body);
        const parsed = workspaceGrant.safeParse(
          decoded.ok ? decoded.value : null,
        );
        request.check();
        if (
          !parsed.success ||
          parsed.data.company_id !== attempt.company_id ||
          parsed.data.user_id !== attempt.actor_id ||
          parsed.data.id !== attempt.membership_id ||
          parsed.data.updated_at !== attempt.membership_updated_at ||
          !getEquityPermissions({
            role: parsed.data.role,
            workspace_scopes: parsed.data.workspace_scopes,
          }).canApproveLedgerChange
        ) {
          throw new EquityReviewError("forbidden");
        }
        if (expiry <= Date.now())
          throw new EquityReviewError("unauthenticated");
      }

      await verifyWorkspaceGrant();
      const body = await readReviewRpc(
        connection,
        "posting",
        {
          ...scope,
          p_request_id: attempt.request_id,
          p_decision_id: attempt.decision_id,
          p_expected_revision: attempt.expected_revision,
          p_intent: attempt.intent,
          p_review_sha256: attempt.review_sha256,
          p_batch_sha256: attempt.batch_sha256,
        },
        equityWireLimits.responseBytes,
        request,
      );
      const decoded = decodeProposalJsonBytes(body);
      const parsed = equityResponseSchema.safeParse({
        command: "execute_approved",
        receipt: decoded.ok ? decoded.value : null,
      });
      request.check();
      if (
        !parsed.success ||
        parsed.data.command !== "execute_approved" ||
        !matchesEquityResponse(parsed.data, {
          ...attempt,
          command: "execute_approved",
        })
      ) {
        return unconfirmed;
      }

      const current = await verifySession();
      if (current.bearer !== bearer || current.expiry !== expiry) {
        return unconfirmed;
      }
      await verifyWorkspaceGrant();
      return { status: "historical", receipt: parsed.data.receipt };
    },
  ).catch(() => unconfirmed);
}
