import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getPrivateWorkerSession } from "../auth/session";
import {
  reviewSelection,
  reviewTimestamp,
  type ReviewGrant,
  type ReviewSelection,
} from "./review-input";
import {
  EquityReviewError,
  readReviewMembership,
  type ReviewConnection,
  type ReviewRequest,
} from "./review-transport";

const membershipRow = z.strictObject({
  company_id: reviewSelection.shape.company_id,
  user_id: reviewSelection.shape.actor_id,
  id: reviewSelection.shape.company_id,
  updated_at: reviewTimestamp,
  role: z.unknown(),
  workspace_scopes: z.unknown(),
});
const memberships = z.array(membershipRow).max(1);

/** Verify the exact selected company, authenticated user and current administrator. */
export async function openEquityReviewAuthority(
  { company_id, actor_id }: ReviewSelection,
  expectedGrant: ReviewGrant | undefined,
  request: ReviewRequest,
) {
  const { signal, check } = request;
  check();
  const boundGrant = expectedGrant && {
    membership_id: expectedGrant.membership_id,
    membership_updated_at: expectedGrant.membership_updated_at,
  };
  const config = supabaseConfig();
  if (!config) throw new EquityReviewError("unavailable");

  async function verifySession() {
    check();
    const session = await getPrivateWorkerSession(signal, check);
    check();
    if (session.status !== "authorized")
      throw new EquityReviewError(session.status);
    if (session.verified.user.is_anonymous)
      throw new EquityReviewError("unauthenticated");
    if (
      session.companyId !== company_id ||
      session.verified.user.id !== actor_id
    )
      throw new EquityReviewError("forbidden");
    if (session.expiry <= Date.now())
      throw new EquityReviewError("unauthenticated");
    return session;
  }

  async function verifyGrant(
    connection: ReviewConnection,
    expected?: ReviewGrant,
  ) {
    const parsed = memberships.safeParse(
      await readReviewMembership(connection, company_id, actor_id, request),
    );
    check();
    if (!parsed.success) throw new EquityReviewError("unavailable");
    const [row] = parsed.data;
    if (
      !row ||
      row.company_id !== company_id ||
      row.user_id !== actor_id ||
      !getEquityPermissions({
        role: row.role,
        workspace_scopes: row.workspace_scopes,
      }).canApproveLedgerChange ||
      (expected &&
        (row.id !== expected.membership_id ||
          row.updated_at !== expected.membership_updated_at))
    ) {
      throw new EquityReviewError("forbidden");
    }
    return Object.freeze({
      membership_id: row.id,
      membership_updated_at: row.updated_at,
    });
  }

  const { bearer, expiry } = await verifySession();
  function requireLiveSession() {
    check();
    if (expiry <= Date.now()) throw new EquityReviewError("unauthenticated");
  }
  const connection = { ...config, bearer };
  const grant = await verifyGrant(connection, boundGrant);
  requireLiveSession();

  return {
    ...connection,
    grant,
    requireLiveSession,
    async recheck() {
      const current = await verifySession();
      if (current.bearer !== bearer || current.expiry !== expiry)
        throw new EquityReviewError("unauthenticated");
      await verifyGrant(connection, grant);
      requireLiveSession();
    },
  };
}
