import { getEquityPermissions } from "@opencharter/core";
import { PageHeader } from "@opencharter/ui";
import { headers } from "next/headers";
import { SimulationResults } from "../../../../components/equity/simulation-results";
import { getSessionUser } from "../../../../lib/auth/session";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { readSharedResult, sharedScenarioLink } from "./shared-scenario";

export default async function SharedScenarioPage({
  searchParams,
}: PageProps<"/equity/shared">) {
  const link = sharedScenarioLink(await searchParams, await headers());
  const { membership } = await requireWorkspaceMembership();
  const user = await getSessionUser();
  const { role, workspace_scopes } = membership;
  const shared =
    link?.companyId === membership.company_id &&
    user?.is_anonymous === false &&
    getEquityPermissions({ role, workspace_scopes }).canReadLedger
      ? await readSharedResult(link, user.id)
      : null;

  return (
    <section aria-label="Shared scenario" className="grid min-w-0 gap-5">
      <PageHeader title="Shared scenario" />
      {shared ? (
        <>
          <p className="font-semibold">
            <bdi>{shared.name}</bdi>
          </p>
          <SimulationResults result={shared.result} />
        </>
      ) : (
        <p role="status">This shared scenario is unavailable.</p>
      )}
    </section>
  );
}
