import "server-only";

import type { z } from "zod";
import { getEquityWorkerSession } from "../auth/session";
import { EquityLedgerReadError } from "./ledger-read";
import {
  readScenarioJson,
  type ScenarioActivity,
  type ScenarioConnection,
} from "./private-scenario-transport";
import {
  comparableTimestamp,
  shareGrant,
  type ShareActor,
} from "./scenario-share-input";

export function requireScenarioGrant(
  actor: ShareActor,
  grant: z.infer<typeof shareGrant> | undefined,
) {
  if (
    !grant ||
    grant.company_id !== actor.companyId ||
    grant.user_id !== actor.userId ||
    grant.id !== actor.membershipId ||
    comparableTimestamp(grant.updated_at) !==
      comparableTimestamp(actor.membershipUpdatedAt)
  ) {
    throw new EquityLedgerReadError("forbidden");
  }
  return grant;
}

export async function readScenarioWorkspaceGrant(
  session: ScenarioConnection & { expiry: number },
  actor: ShareActor,
  activity: ScenarioActivity,
) {
  const current = await getEquityWorkerSession(
    activity.signal,
    activity.checkActive,
  );
  activity.checkActive();
  if (current.status !== "authorized")
    throw new EquityLedgerReadError(current.status);
  if (
    current.companyId !== actor.companyId ||
    current.verified.user.id !== actor.userId
  ) {
    throw new EquityLedgerReadError("forbidden");
  }
  if (current.bearer !== session.bearer || current.expiry !== session.expiry)
    throw new EquityLedgerReadError("unauthenticated");

  const grant = shareGrant.safeParse(
    await readScenarioJson(
      session,
      {
        kind: "read_equity_workspace_grant",
        byteLimit: 4096,
        body: JSON.stringify({
          p_company_id: actor.companyId,
          p_actor_id: actor.userId,
          p_membership_id: actor.membershipId,
          p_membership_updated_at: actor.membershipUpdatedAt,
        }),
      },
      activity,
    ),
  );
  if (!grant.success) throw new EquityLedgerReadError("unavailable");
  return requireScenarioGrant(actor, grant.data);
}
