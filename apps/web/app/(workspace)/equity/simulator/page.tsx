import { getEquityPermissions } from "@opencharter/core";
import { Button, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSessionUser } from "../../../../lib/auth/session";
import { savedScenariosPath } from "../../../../lib/equity/saved-scenarios";
import { createSeriesAPreset } from "../../../../lib/equity/simulator-preset";
import { openSimulatorSession } from "../../../../lib/equity/simulator-session";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { ScenarioForm } from "./scenario-form";
import { confirmSimulation } from "./server";

const openingQuery = z.object({
  source: z.literal("fictional").optional(),
  asOf: z.iso
    .date()
    .refine((date) => !date.startsWith("0000-"))
    .optional(),
});

export default async function SimulatorPage({
  searchParams,
}: PageProps<"/equity/simulator">) {
  const { membership } = await requireWorkspaceMembership();
  const { role, workspace_scopes } = membership;
  const { canSimulate, canManagePrivateScenarios } = getEquityPermissions({
    role,
    workspace_scopes,
  });
  if (!canSimulate) notFound();
  const user = await getSessionUser();
  if (user?.is_anonymous !== false) notFound();

  const query = openingQuery.safeParse(await searchParams);
  const asOf = query.data?.asOf ?? new Date().toISOString().slice(0, 10);
  const fictional = query.data?.source === "fictional";
  const session = query.success
    ? await openSimulatorSession(
        { companyId: membership.company_id, userId: user.id },
        fictional ? null : asOf,
        AbortSignal.timeout(10_000),
      )
    : null;

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Equity simulator" />
      <nav aria-label="Simulator openings" className="flex flex-wrap gap-2">
        <Link href="/equity" prefetch={false} className="oc-button">
          Back to Equity
        </Link>
        {canManagePrivateScenarios && (
          <Link
            href={savedScenariosPath}
            prefetch={false}
            className="oc-button"
          >
            Private scenario library
          </Link>
        )}
        <Link
          href="/equity/simulator?source=fictional"
          prefetch={false}
          aria-current={fictional ? "page" : undefined}
          className="oc-button"
        >
          Published Series A SAFE example (fictional)
        </Link>
      </nav>
      <form
        action="/equity/simulator"
        aria-label="Approved opening date"
        className="flex flex-wrap items-end gap-2"
      >
        <label className="grid gap-1">
          As-of date (UTC)
          <input
            name="asOf"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            defaultValue={asOf}
            required
            className="oc-input"
          />
        </label>
        <Button type="submit">Open approved ledger</Button>
      </form>
      {!session?.ok ? (
        <p role="status">
          {!session
            ? "Choose a valid opening date."
            : "This opening is unavailable. Check your Equity access and date, or try the fictional example."}
        </p>
      ) : (
        <ScenarioForm
          key={`${fictional ? "fictional" : asOf}:${session.binding.selection.revision}`}
          openingDate={session.binding.asOf}
          revision={session.binding.selection.revision}
          choices={session.choices}
          preset={fictional ? createSeriesAPreset().inputs : null}
          simulateAction={confirmSimulation(session.binding)}
        />
      )}
    </div>
  );
}
