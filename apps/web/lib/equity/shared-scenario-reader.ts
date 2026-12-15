import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { readBoundEquityLedgerSnapshot } from "@opencharter/core/server/equity-ledger";
import { isDeepStrictEqual } from "node:util";
import { EquityLedgerReadError, openEquityLedgerSession } from "./ledger-read";
import type { ScenarioActivity } from "./private-scenario-transport";
import {
  readScenarioOpenReceipt,
  selectScenarioLedgerPrefix,
} from "./scenario-replay";
import { shareSelection } from "./scenario-share-input";
import { readScenarioWorkspaceGrant } from "./scenario-workspace-grant";

type Session = Awaited<ReturnType<typeof openEquityLedgerSession>>;
type Grant = Awaited<ReturnType<typeof readScenarioWorkspaceGrant>>;
type OpenReceipt = Awaited<ReturnType<typeof readScenarioOpenReceipt>>;

/** Read one approved share for the signed-in recipient. */
export async function openSharedScenario(input: unknown, signal?: AbortSignal) {
  const parsed = shareSelection.safeParse(input);
  if (!parsed.success) throw new EquityLedgerReadError("invalid_request");
  const { actor, requestId } = parsed.data;
  const { companyId, userId } = actor;
  let session: Session;
  let grant: Grant;
  let scenario: OpenReceipt;

  async function verifyWorkspaceGrant(activity: ScenarioActivity) {
    const current = await readScenarioWorkspaceGrant(session, actor, activity);
    const { role, workspace_scopes } = current;
    if (!getEquityPermissions({ role, workspace_scopes }).canReadLedger)
      throw new EquityLedgerReadError("forbidden");
    return current;
  }

  function openShare(activity: ScenarioActivity) {
    return readScenarioOpenReceipt(
      session,
      {
        kind: "open_shared_scenario",
        body: JSON.stringify({
          p_company_id: companyId,
          p_membership_id: grant.id,
          p_membership_updated_at: grant.updated_at,
          p_request_id: requestId,
        }),
      },
      activity,
    );
  }

  return readBoundEquityLedgerSnapshot(
    { mode: "initial", companyId, userId },
    async (selection, signal, checkActive) => {
      session = await openEquityLedgerSession(selection, signal, checkActive);
      const activity = {
        signal,
        checkActive() {
          checkActive();
          if (session.expiry <= Date.now())
            throw new EquityLedgerReadError("unauthenticated");
        },
      };
      grant = await verifyWorkspaceGrant(activity);
      scenario = await openShare(activity);
      return { ...session, expectedGrant: grant };
    },
    async ({ snapshot }, activity) => {
      const ledger = selectScenarioLedgerPrefix(
        snapshot,
        scenario.ledger_revision,
      );
      await activity.recheckAuthority();

      // T43 rechecks expiry, revocation and the recorded parties after the ledger read.
      if (!isDeepStrictEqual(await verifyWorkspaceGrant(activity), grant))
        throw new EquityLedgerReadError("changed");
      const current = await openShare(activity);
      if (!isDeepStrictEqual(current, scenario))
        throw new EquityLedgerReadError("changed");

      // T43 verifies the recipient grant. T122 also checks the current default company.
      if (!isDeepStrictEqual(await verifyWorkspaceGrant(activity), grant))
        throw new EquityLedgerReadError("changed");
      activity.checkActive();
      return { scenario: current, ledger };
    },
    signal,
  );
}
