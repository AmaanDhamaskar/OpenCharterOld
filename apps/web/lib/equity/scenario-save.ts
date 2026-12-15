import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import {
  decodeProposalJsonBytes,
  parseSimulationEnvelope,
} from "@opencharter/equity/server";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { privateWorkerEndpoint } from "../private-worker";
import { EquityLedgerReadError, openEquityLedgerSession } from "./ledger-read";
import {
  type ScenarioActivity,
  withScenarioDeadline,
} from "./private-scenario-transport";
import { readScenarioOpenReceipt, scenarioMetadata } from "./scenario-replay";
import { shareActor } from "./scenario-share-input";
import { readScenarioWorkspaceGrant } from "./scenario-workspace-grant";
import { postScenarioSaveWorker } from "./transport";

const requestBytes = 64 * 1024 + 2048;
const deadlineMs = 30_000;
const scenarioUuid = z
  .uuidv4()
  .refine((value) => value === value.toLowerCase());
const confirmedSave = z.strictObject({
  actor: shareActor,
  submissionId: scenarioUuid,
  confirmed: z.literal(true),
  revision: scenarioMetadata.shape.ledger_revision,
  name: scenarioMetadata.shape.name,
  envelope: z.unknown(),
});
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const workerReceipt = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("saved"),
    request_sha256: digest,
    id: scenarioUuid,
  }),
  z.strictObject({
    status: z.enum([
      "invalid",
      "unauthenticated",
      "forbidden",
      "stale_revision",
      "conflict",
      "unavailable",
      "ambiguous",
    ]),
    request_sha256: digest,
  }),
]);

function prepare(input: unknown) {
  const validated = confirmedSave.safeParse(input);
  if (!validated.success) throw new EquityLedgerReadError("invalid_request");
  const envelope = parseSimulationEnvelope(validated.data.envelope);
  if (
    !envelope.ok ||
    (envelope.value.inputs.baseline.kind === "ledger" &&
      envelope.value.inputs.baseline.revision !== validated.data.revision) ||
    Buffer.byteLength(JSON.stringify(envelope.value)) > 64 * 1024
  ) {
    throw new EquityLedgerReadError("invalid_request");
  }
  return { ...validated.data, envelope: envelope.value };
}

type Save = ReturnType<typeof prepare>;

async function authorizedSave(save: Save, activity: ScenarioActivity) {
  const { actor } = save;
  const session = await openEquityLedgerSession(
    actor,
    activity.signal,
    activity.checkActive,
  );
  const { recheckSession } = session;
  if (!recheckSession) throw new EquityLedgerReadError("unavailable");

  const readGrant = async () => {
    const grant = await readScenarioWorkspaceGrant(session, actor, activity);
    const { role, workspace_scopes } = grant;
    const permissions = getEquityPermissions({ role, workspace_scopes });
    if (!permissions.canManagePrivateScenarios)
      throw new EquityLedgerReadError("forbidden");
    // Recheck the original bearer and workspace after the grant lookup.
    await recheckSession();
    activity.checkActive();
    return grant;
  };

  const grant = await readGrant();
  return {
    bearer: session.bearer,
    version: grant.updated_at,
    async confirmsContents(id: string) {
      const copy = await readScenarioOpenReceipt(
        session,
        {
          kind: "open_private_scenario",
          body: JSON.stringify({
            p_company_id: actor.companyId,
            p_membership_id: grant.id,
            p_membership_updated_at: grant.updated_at,
            p_scenario_id: id,
          }),
        },
        activity,
      );
      const current = await readGrant();
      return (
        isDeepStrictEqual(current, grant) &&
        copy.id === id &&
        copy.name === save.name &&
        copy.ledger_revision === save.revision &&
        isDeepStrictEqual(copy.envelope, save.envelope)
      );
    },
  };
}

/** Submit one explicitly confirmed intent from trusted server code. */
export async function savePrivateScenario(
  input: unknown,
  signal?: AbortSignal,
) {
  let dispatched = false;
  try {
    return await withScenarioDeadline(
      signal,
      async (activity) => {
        const save = prepare(input);
        const endpoint = privateWorkerEndpoint("/equity/scenarios/save");
        const authority = await authorizedSave(save, activity);
        const body = Buffer.from(
          JSON.stringify({
            company_id: save.actor.companyId,
            actor_id: save.actor.userId,
            membership_id: save.actor.membershipId,
            membership_updated_at: authority.version,
            submission_id: save.submissionId,
            confirmed: save.confirmed,
            confirmed_revision: save.revision,
            name: save.name,
            envelope: save.envelope,
          }),
        );
        if (body.byteLength > requestBytes)
          throw new EquityLedgerReadError("invalid_request");

        activity.checkActive();
        dispatched = true;
        const bytes = await postScenarioSaveWorker(
          endpoint,
          authority.bearer,
          body,
          activity.signal,
        );
        activity.checkActive();
        const decoded = decodeProposalJsonBytes(bytes);
        const receipt = workerReceipt.safeParse(
          decoded.ok ? decoded.value : undefined,
        );
        if (
          !receipt.success ||
          receipt.data.request_sha256 !==
            createHash("sha256").update(body).digest("hex")
        ) {
          return { status: "ambiguous" } as const;
        }
        const { status } = receipt.data;
        if (status !== "saved") return { status } as const;
        const { id } = receipt.data;
        if (!(await authority.confirmsContents(id)))
          return { status: "ambiguous" } as const;
        return { status: "saved", id } as const;
      },
      deadlineMs,
    );
  } catch (error) {
    if (dispatched) return { status: "ambiguous" } as const;
    if (signal?.aborted) return { status: "cancelled" } as const;
    if (error instanceof EquityLedgerReadError) {
      switch (error.code) {
        case "invalid_request":
          return { status: "invalid" } as const;
        case "unauthenticated":
        case "forbidden":
        case "timeout":
          return { status: error.code } as const;
      }
    }
    return { status: "unavailable" } as const;
  }
}

/** Verify a candidate found in the audited owner list without sending a save. */
export async function recoverPrivateScenarioSave(
  input: unknown,
  candidateId: unknown,
  signal?: AbortSignal,
) {
  try {
    return await withScenarioDeadline(signal, async (activity) => {
      const save = prepare(input);
      const { success, data: id } = scenarioUuid.safeParse(candidateId);
      if (!success) return { status: "unconfirmed" } as const;
      const authority = await authorizedSave(save, activity);
      if (!(await authority.confirmsContents(id)))
        return { status: "unconfirmed" } as const;
      return { status: "matched", id } as const;
    });
  } catch {
    return { status: "unconfirmed" } as const;
  }
}
