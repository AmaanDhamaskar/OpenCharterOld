import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getEquityWorkerSession } from "../auth/session";
import {
  proposalStatusInput,
  proposalStatusReceipt,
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
const metadataBytes = 4096;

type ProposalRecovery =
  | typeof unconfirmed
  | { status: "confirmed"; receipt: z.infer<typeof proposalStatusReceipt> };

/** Resolve an exact historical submission for the original proposer. */
export function recoverEquityProposal(
  input: unknown,
  cancellation?: AbortSignal,
): Promise<ProposalRecovery> {
  return withEquityReviewRequest(
    proposalStatusInput,
    input,
    cancellation,
    async (attempt, request): Promise<ProposalRecovery> => {
      const config = supabaseConfig();
      if (!config) return unconfirmed;

      async function verifySession() {
        request.check();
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
        )
          throw new EquityReviewError("forbidden");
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
        const bytes = await readReviewRpc(
          connection,
          "workspaceGrant",
          { ...scope, p_actor_id: attempt.actor_id },
          metadataBytes,
          request,
        );
        const decoded = decodeProposalJsonBytes(bytes);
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
          }).canProposeLedgerChange
        )
          throw new EquityReviewError("forbidden");
        if (expiry <= Date.now())
          throw new EquityReviewError("unauthenticated");
      }

      await verifyWorkspaceGrant();
      const bytes = await readReviewRpc(
        connection,
        "proposalStatus",
        { ...scope, p_submission_id: attempt.submission_id },
        metadataBytes,
        request,
      );
      const decoded = decodeProposalJsonBytes(bytes);
      const parsed = proposalStatusReceipt.safeParse(
        decoded.ok ? decoded.value : null,
      );
      request.check();
      if (!parsed.success) return unconfirmed;
      const receipt = parsed.data;
      if (
        receipt.company_id !== attempt.company_id ||
        receipt.submission_id !== attempt.submission_id ||
        (attempt.request_id !== undefined &&
          receipt.request_id !== attempt.request_id) ||
        (attempt.intent !== undefined && receipt.intent !== attempt.intent) ||
        (attempt.expected_revision !== undefined &&
          receipt.expected_revision !== attempt.expected_revision)
      )
        return unconfirmed;

      const current = await verifySession();
      if (current.bearer !== bearer || current.expiry !== expiry)
        return unconfirmed;
      await verifyWorkspaceGrant();
      return { status: "confirmed", receipt };
    },
  ).catch(() => unconfirmed);
}
