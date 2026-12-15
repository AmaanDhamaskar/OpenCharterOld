import { PageHeader } from "@opencharter/ui";
import {
  allowsScenarioSharing,
  getCurrentShareAuthority,
  scenarioSharingPath,
} from "../../../../lib/equity/scenario-sharing";
import { SavedLibraryView } from "../simulator/saved/library-view";
import { ManageScenarioShares } from "./manage";

async function openSharing() {
  "use server";

  if (!(await allowsScenarioSharing())) return null;
  const authority = await getCurrentShareAuthority();
  return authority ? (
    <ManageScenarioShares
      actor={authority.actor}
      canApprove={authority.permissions.canApproveScenarioShare}
    />
  ) : null;
}

export default function ScenarioSharingPage() {
  return (
    <section aria-label="Scenario sharing" className="grid min-w-0 gap-5">
      <PageHeader title="Scenario sharing" />
      <SavedLibraryView
        path={scenarioSharingPath}
        search=""
        openLibraryAction={openSharing}
        loading="Checking Equity access…"
        fallback={<p role="alert">Scenario sharing is unavailable.</p>}
      />
    </section>
  );
}
