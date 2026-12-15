import "server-only";

import {
  parseSimulationEnvelope,
  simulateScenario,
} from "@opencharter/equity/server";
import { z } from "zod";
import { openEquityLedgerSession } from "../../../../lib/equity/ledger-read";
import {
  readScenarioJson,
  withScenarioDeadline,
} from "../../../../lib/equity/private-scenario-transport";
import {
  shareGrantRows,
  shareId,
} from "../../../../lib/equity/scenario-share-input";
import { openSharedScenario } from "../../../../lib/equity/shared-scenario-reader";

const linkQuery = z.strictObject({ companyId: shareId, requestId: shareId });
type SharedScenarioLink = z.infer<typeof linkQuery>;

export function sharedScenarioLink(
  query: unknown,
  headers: Pick<Headers, "get" | "has">,
) {
  // Shares use full document navigation, never a router fetch or speculation.
  if (
    headers.get("sec-fetch-mode") !== "navigate" ||
    headers.has("rsc") ||
    headers.has("next-router-prefetch") ||
    headers.has("next-router-segment-prefetch") ||
    headers.has("purpose") ||
    headers.has("sec-purpose")
  ) {
    return null;
  }

  const parsed = linkQuery.safeParse(query);
  return parsed.success ? parsed.data : null;
}

export async function readSharedResult(
  { companyId, requestId }: SharedScenarioLink,
  userId: string,
) {
  try {
    return await withScenarioDeadline(undefined, async (activity) => {
      const { signal, checkActive } = activity;
      const session = await openEquityLedgerSession(
        { companyId, userId },
        signal,
        checkActive,
      );
      const grants = shareGrantRows.safeParse(
        await readScenarioJson(
          session,
          { kind: "membership", companyId, userId },
          activity,
        ),
      );
      const grant = grants.data?.[0];
      if (grant?.company_id !== companyId || grant.user_id !== userId)
        return null;

      const { scenario, ledger } = await openSharedScenario(
        {
          actor: {
            companyId,
            userId,
            membershipId: grant.id,
            membershipUpdatedAt: grant.updated_at,
          },
          requestId,
        },
        signal,
      );

      const envelope = parseSimulationEnvelope(scenario.envelope);
      if (
        !envelope.ok ||
        ledger.companyId !== companyId ||
        ledger.revision !== scenario.ledger_revision
      ) {
        return null;
      }

      const result = simulateScenario(
        envelope.value,
        envelope.value.inputs.baseline.kind === "ledger"
          ? {
              revision: ledger.revision,
              records: ledger.objects.map(({ payload }) => payload),
            }
          : undefined,
      );
      checkActive();
      return result.ok ? { name: scenario.name, result: result.value } : null;
    });
  } catch {
    return null;
  }
}
