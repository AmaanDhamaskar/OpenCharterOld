import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import type { SimulationEnvelope } from "@opencharter/equity/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import { getWorkspaceMembership } from "../workspace/membership";
import {
  listPrivateScenarios,
  replayPrivateScenarios,
} from "./private-scenario-reader";
import { scenarioMetadata } from "./scenario-replay";
import {
  recoverPrivateScenarioSave,
  savePrivateScenario,
} from "./scenario-save";
import type { SimulatorBinding } from "./simulator-session";

export const savedScenariosPath = "/equity/simulator/saved";
export const scenarioId = scenarioMetadata.shape.id;

export async function getSavedScenariosScope() {
  const context = await getWorkspaceMembership();
  const user = await getSessionUser();
  if (!context || user?.is_anonymous !== false) return null;
  const { company_id, role, workspace_scopes } = context.membership;
  return getEquityPermissions({ role, workspace_scopes })
    .canManagePrivateScenarios
    ? { companyId: company_id, userId: user.id }
    : null;
}

export type SavedScenariosScope = NonNullable<
  Awaited<ReturnType<typeof getSavedScenariosScope>>
>;

type SaveDraft = {
  selection: SimulatorBinding["selection"];
  envelope: SimulationEnvelope;
  originalId?: string;
};

export function createSavedScenarioIntent(
  { selection, envelope, originalId }: SaveDraft,
  input: unknown,
) {
  const name = scenarioMetadata.shape.name.safeParse(input);
  if (!name.success) return null;
  const { companyId, userId, membershipId, membershipUpdatedAt, revision } =
    selection;
  return {
    originalId,
    save: {
      actor: { companyId, userId, membershipId, membershipUpdatedAt },
      submissionId: randomUUID(),
      confirmed: true as const,
      revision,
      name: name.data,
      envelope,
    },
  };
}

type Intent = NonNullable<ReturnType<typeof createSavedScenarioIntent>>;
const confirmation = z.tuple([z.literal("yes")]);

export async function commitSavedScenario(intent: Intent, input: unknown) {
  if (!confirmation.safeParse(input).success)
    return { status: "unconfirmed" } as const;
  if (intent.originalId) {
    const { companyId, userId } = intent.save.actor;
    try {
      const { scenarios } = await replayPrivateScenarios({
        companyId,
        userId,
        scenarioIds: [intent.originalId],
      });
      if (scenarios[0].metadata.ledger_revision !== intent.save.revision)
        return { status: "stale_revision" } as const;
    } catch {
      return { status: "forbidden" } as const;
    }
  }
  return savePrivateScenario(intent.save);
}

export async function readSaveCandidates(intent: Intent, afterId?: string) {
  const { companyId, userId } = intent.save.actor;
  const { scenarios, nextAfterId } = await listPrivateScenarios({
    companyId,
    userId,
    afterId,
  });
  return {
    candidates: scenarios.filter(
      ({ name, ledger_revision }) =>
        name === intent.save.name && ledger_revision === intent.save.revision,
    ),
    nextAfterId,
  };
}

export function recoverSavedScenario(intent: Intent, candidateId: unknown) {
  return recoverPrivateScenarioSave(intent.save, candidateId);
}
