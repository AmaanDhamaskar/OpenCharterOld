"use server";

import { getEquityPermissions } from "@opencharter/core";
import { headers } from "next/headers";
import { SimulationResults } from "../../../../components/equity/simulation-results";
import { getSessionUser } from "../../../../lib/auth/session";
import { getWorkspaceMembership } from "../../../../lib/workspace/membership";
import {
  allowsSharedScenarioOpen,
  readSharedResult,
  sharedScenarioLink,
} from "./shared-scenario";

export async function openSharedResult(query: unknown) {
  const link = sharedScenarioLink(query);
  if (!link || !allowsSharedScenarioOpen(await headers())) return null;

  const workspace = await getWorkspaceMembership();
  const user = await getSessionUser();
  if (
    !workspace ||
    link.companyId !== workspace.membership.company_id ||
    user?.is_anonymous !== false
  ) {
    return null;
  }

  const { role, workspace_scopes } = workspace.membership;
  if (!getEquityPermissions({ role, workspace_scopes }).canReadLedger) {
    return null;
  }

  const shared = await readSharedResult(link, user.id);
  if (!shared) return null;

  return (
    <>
      <p className="font-semibold">
        <bdi>{shared.name}</bdi>
      </p>
      <SimulationResults result={shared.result} />
    </>
  );
}
