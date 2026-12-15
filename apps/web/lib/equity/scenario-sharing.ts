import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { headers } from "next/headers";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import { getWorkspaceMembership } from "../workspace/membership";
import { openEquityLedgerSession } from "./ledger-read";
import {
  readScenarioJson,
  withScenarioDeadline,
} from "./private-scenario-transport";
import { scenarioMetadata } from "./scenario-replay";
import {
  comparableTimestamp,
  shareActor,
  shareAttempt,
  shareGrantRows,
  shareId,
  storedShareRequest,
  type ShareActor,
} from "./scenario-share-input";
import { readScenarioWorkspaceGrant } from "./scenario-workspace-grant";

export const scenarioSharingPath = "/equity/sharing";

export const shareSnapshot = scenarioMetadata.extend({
  engine_version: storedShareRequest.shape.engine_version,
});

export function formValue(input: unknown, name: string) {
  const values = input instanceof FormData ? input.getAll(name) : [];
  return values.length === 1 ? values[0] : null;
}

export function shareRequestId(input: unknown) {
  return shareId.safeParse(formValue(input, "requestId")).data;
}

export function confirmedShare(input: unknown) {
  return formValue(input, "confirm") === "yes";
}

export function prepareShareRequest(
  actor: ShareActor,
  snapshot: z.infer<typeof shareSnapshot>,
  input: unknown,
  now = new Date().toISOString(),
) {
  const reference = formValue(input, "recipient");
  if (typeof reference !== "string" || reference.length > 512) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(reference);
  } catch {
    return null;
  }
  const recipient = shareActor.safeParse(decoded).data;
  const expiry = storedShareRequest.shape.expires_at.safeParse(
    formValue(input, "expiry"),
  ).data;
  if (
    !recipient ||
    recipient.companyId !== actor.companyId ||
    recipient.userId === actor.userId ||
    !expiry ||
    comparableTimestamp(expiry) <= comparableTimestamp(now)
  ) {
    return null;
  }

  return (
    shareAttempt.safeParse({
      actor,
      confirmation: {
        action: "request",
        scope: {
          company_id: actor.companyId,
          id: randomUUID(),
          scenario_id: snapshot.id,
          owner_id: actor.userId,
          owner_membership_id: actor.membershipId,
          owner_membership_updated_at: actor.membershipUpdatedAt,
          engine_version: snapshot.engine_version,
          ledger_revision: snapshot.ledger_revision,
          recipient_id: recipient.userId,
          recipient_membership_id: recipient.membershipId,
          recipient_membership_updated_at: recipient.membershipUpdatedAt,
          expires_at: expiry,
        },
      },
    }).data ?? null
  );
}

export function sameShareUser(
  left: Pick<ShareActor, "companyId" | "userId">,
  right: Pick<ShareActor, "companyId" | "userId">,
) {
  return left.companyId === right.companyId && left.userId === right.userId;
}

/** Read only the signed-in user's RLS-visible membership and bind it to the live workspace. */
export async function getCurrentShareAuthority() {
  try {
    return await withScenarioDeadline(undefined, async (activity) => {
      const workspace = await getWorkspaceMembership();
      const user = await getSessionUser();
      if (!workspace || user?.is_anonymous !== false) return null;
      const companyId = workspace.membership.company_id;
      const userId = user.id;
      const session = await openEquityLedgerSession(
        { companyId, userId },
        activity.signal,
        activity.checkActive,
      );
      const [row] = shareGrantRows.parse(
        await readScenarioJson(
          session,
          { kind: "membership", companyId, userId },
          activity,
        ),
      );
      if (row?.company_id !== companyId || row.user_id !== userId) return null;
      const actor = shareActor.parse({
        companyId,
        userId,
        membershipId: row.id,
        membershipUpdatedAt: row.updated_at,
      });
      await session.verifyBearer();
      const grant = await readScenarioWorkspaceGrant(session, actor, activity);
      const permissions = getEquityPermissions({
        role: grant.role,
        workspace_scopes: grant.workspace_scopes,
      });
      return permissions.canReadLedger ? { actor, permissions } : null;
    });
  } catch {
    return null;
  }
}

export async function allowsScenarioSharing() {
  const request = await headers();
  return (
    request.get("sec-fetch-site") === "same-origin" &&
    !request.has("next-router-prefetch") &&
    !request.has("next-router-segment-prefetch") &&
    !request.has("purpose") &&
    !request.has("sec-purpose")
  );
}

export function shareHasExpired(expiry: string) {
  return (
    comparableTimestamp(expiry) <= comparableTimestamp(new Date().toISOString())
  );
}
