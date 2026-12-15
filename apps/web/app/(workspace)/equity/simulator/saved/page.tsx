import { PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { z } from "zod";
import { SimulationResults } from "../../../../../components/equity/simulation-results";
import {
  listPrivateScenarios,
  replayPrivateScenarios,
} from "../../../../../lib/equity/private-scenario-reader";
import {
  getSavedScenariosScope,
  savedScenariosPath,
  scenarioId,
  type SavedScenariosScope,
} from "../../../../../lib/equity/saved-scenarios";
import {
  openSimulatorSession,
  type SimulatorBinding,
} from "../../../../../lib/equity/simulator-session";
import { scenarioSharingPath } from "../../../../../lib/equity/scenario-sharing";
import { RequestScenarioShare } from "../../sharing/manage";
import { SaveScenario } from "../save-actions";
import { ScenarioForm } from "../scenario-form";
import { confirmSimulation } from "../server";
import { ScenarioComparison } from "./comparison";
import { SavedLibraryUnavailable, SavedLibraryView } from "./library-view";

const libraryQuery = z.union([
  z.strictObject({ id: scenarioId, edit: z.literal("duplicate").optional() }),
  z
    .strictObject({ before: scenarioId, after: scenarioId })
    .refine(({ before, after }) => before !== after),
  z.strictObject({
    cursor: scenarioId.optional(),
    first: scenarioId.optional(),
  }),
]);

type Saved = Awaited<
  ReturnType<typeof replayPrivateScenarios>
>["scenarios"][number];

function SavedDetails({
  scenario,
  order,
  children,
}: {
  scenario: Saved;
  order?: string;
  children?: ReactNode;
}) {
  const { id, name, ledger_revision, created_at } = scenario.metadata;
  return (
    <article className="grid min-w-0 content-start gap-3" aria-label={order}>
      <h2 className="break-words text-lg font-semibold">
        {order && `${order} · `}
        <bdi>{name}</bdi>
      </h2>
      <p className="text-text-secondary">
        Private copy · Ledger revision <bdi>{ledger_revision}</bdi>
        {" · Engine "}
        <bdi>{scenario.envelope.engine_version}</bdi>
        {" · Saved "}
        <time dateTime={created_at}>{created_at}</time>
      </p>
      {order && (
        <Link
          href={{ pathname: savedScenariosPath, query: { id } }}
          prefetch={false}
        >
          Open <bdi>{name}</bdi>
        </Link>
      )}
      {children}
      <SimulationResults result={scenario.result} />
    </article>
  );
}

function OpenSaved({
  scope,
  scenario,
  selection,
  edit,
}: {
  scope: SavedScenariosScope;
  scenario: Saved;
  selection: SimulatorBinding["selection"] | null;
  edit: boolean;
}) {
  const { envelope, metadata } = scenario;
  const { baseline, currency, financing, exit } = envelope.inputs;
  const asOf = baseline.kind === "ledger" ? baseline.asOf : null;
  const atSavedRevision = selection?.revision === metadata.ledger_revision;

  return (
    <SavedDetails scenario={scenario}>
      {!edit && <RequestScenarioShare scope={scope} scenarioId={metadata.id} />}
      {selection && atSavedRevision ? (
        edit ? (
          <ScenarioForm
            openingDate={asOf}
            revision={metadata.ledger_revision}
            choices={null}
            preset={null}
            duplicateTerms={{ currency, financing, exit }}
            simulateAction={confirmSimulation({ selection, asOf }, metadata.id)}
          />
        ) : (
          <section
            className="grid min-w-0 gap-3"
            aria-label="Duplicate private scenario"
          >
            <Link
              href={{
                pathname: savedScenariosPath,
                query: { id: metadata.id, edit: "duplicate" },
              }}
              prefetch={false}
              className="oc-button justify-self-start"
            >
              Edit a duplicate
            </Link>
            <SaveScenario
              draft={{ selection, envelope, originalId: metadata.id }}
            />
          </section>
        )
      ) : (
        <p role="status">
          {selection
            ? "The saved opening is historical. Open and confirm a current starting point to save a new scenario."
            : "Saving a duplicate is currently unavailable."}
        </p>
      )}
    </SavedDetails>
  );
}

async function PrivateList({
  scope,
  cursor,
  first,
}: {
  scope: SavedScenariosScope;
  cursor?: string;
  first?: string;
}) {
  let page;
  try {
    page = await listPrivateScenarios({ ...scope, afterId: cursor });
  } catch {
    return null;
  }

  return (
    <section className="grid min-w-0 gap-3" aria-label="Saved private copies">
      {first && <p>Choose the second scenario to compare.</p>}
      {page.scenarios.length === 0 ? (
        <p>
          {cursor
            ? "There are no more private scenarios."
            : "You have no saved private scenarios."}
        </p>
      ) : (
        <ul className="grid min-w-0 gap-2">
          {page.scenarios.map(({ id, name, ledger_revision, created_at }) => (
            <li
              key={id}
              className="grid min-w-0 gap-2 rounded-lg border border-outline p-3"
            >
              <Link
                href={{ pathname: savedScenariosPath, query: { id } }}
                prefetch={false}
                className="break-words font-semibold"
              >
                <bdi>{name}</bdi>
              </Link>
              <p className="text-text-secondary">
                Ledger revision <bdi>{ledger_revision}</bdi> · Saved{" "}
                <time dateTime={created_at}>{created_at}</time>
              </p>
              {first === id ? (
                <p>First scenario</p>
              ) : (
                <Link
                  href={{
                    pathname: savedScenariosPath,
                    query: first
                      ? { before: first, after: id }
                      : { ...(cursor && { cursor }), first: id },
                  }}
                  prefetch={false}
                  className="oc-button justify-self-start"
                >
                  {first ? "Compare with" : "Compare starting with"}{" "}
                  <bdi>{name}</bdi>
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      <nav aria-label="Private library pages" className="flex flex-wrap gap-2">
        {cursor && (
          <Link
            href={{
              pathname: savedScenariosPath,
              query: first ? { first } : {},
            }}
            prefetch={false}
            className="oc-button"
          >
            First page
          </Link>
        )}
        {first && (
          <Link
            href={savedScenariosPath}
            prefetch={false}
            className="oc-button"
          >
            Clear comparison selection
          </Link>
        )}
        {page.nextAfterId && (
          <Link
            href={{
              pathname: savedScenariosPath,
              query: { cursor: page.nextAfterId, ...(first && { first }) },
            }}
            prefetch={false}
            className="oc-button"
          >
            Next page
          </Link>
        )}
      </nav>
    </section>
  );
}

async function Replay({
  scope,
  ids,
  edit,
}: {
  scope: SavedScenariosScope;
  ids: [string] | [string, string];
  edit?: boolean;
}) {
  const opening =
    ids.length === 1 ? await openSimulatorSession(scope, null) : null;
  let replay;
  try {
    replay = await replayPrivateScenarios({ ...scope, scenarioIds: ids });
  } catch {
    return null;
  }
  const [first, second] = replay.scenarios;
  if (!second) {
    return (
      <OpenSaved
        scope={scope}
        scenario={first}
        selection={opening?.ok ? opening.binding.selection : null}
        edit={edit === true}
      />
    );
  }
  if (!replay.comparison) return null;

  return (
    <>
      <ScenarioComparison
        comparison={replay.comparison}
        names={[first.metadata.name, second.metadata.name]}
      />
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <SavedDetails scenario={first} order="First scenario" />
        <SavedDetails scenario={second} order="Second scenario" />
      </div>
    </>
  );
}

export default async function SavedScenariosPage({
  searchParams,
}: PageProps<"/equity/simulator/saved">) {
  const parsed = libraryQuery.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : null;
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(name, value);
  }
  params.sort();
  const search = params.toString();

  async function openLibrary() {
    "use server";

    if (!query || (await headers()).get("sec-fetch-site") !== "same-origin")
      return null;
    const scope = await getSavedScenariosScope();
    if (!scope) return null;
    if ("id" in query) {
      return Replay({
        scope,
        ids: [query.id],
        edit: query.edit === "duplicate",
      });
    }
    if ("before" in query) {
      return Replay({ scope, ids: [query.before, query.after] });
    }
    return PrivateList({ scope, cursor: query.cursor, first: query.first });
  }

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Private scenario library" />
      <nav aria-label="Private scenarios" className="flex flex-wrap gap-2">
        <Link href="/equity/simulator" prefetch={false} className="oc-button">
          Back to simulator
        </Link>
        <Link href={savedScenariosPath} prefetch={false} className="oc-button">
          View all private scenarios
        </Link>
        <Link href={scenarioSharingPath} prefetch={false} className="oc-button">
          Manage scenario shares
        </Link>
      </nav>
      {query ? (
        <SavedLibraryView
          key={search}
          path={savedScenariosPath}
          search={search}
          openLibraryAction={openLibrary}
        />
      ) : (
        <SavedLibraryUnavailable />
      )}
    </div>
  );
}
