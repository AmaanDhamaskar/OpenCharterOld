import { PageHeader } from "@opencharter/ui";
import { SharedScenarioView } from "./shared-scenario-view";
import { sharedScenarioLink } from "./shared-scenario";

export default async function SharedScenarioPage({
  searchParams,
}: PageProps<"/equity/shared">) {
  const link = sharedScenarioLink(await searchParams);

  return (
    <section aria-label="Shared scenario" className="grid min-w-0 gap-5">
      <PageHeader title="Shared scenario" />
      {link ? (
        <SharedScenarioView key={link.requestId} {...link} />
      ) : (
        <p role="status">This shared scenario is unavailable.</p>
      )}
    </section>
  );
}
