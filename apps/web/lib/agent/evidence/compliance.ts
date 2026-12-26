import "server-only";

import type { AgentWireRequest } from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  getObligation,
  listObligations,
  type Obligation,
} from "../../compliance/operations.ts";
import { utcTimestamp } from "../../compliance/schemas.ts";
import type { ComplianceReadControls } from "../../compliance/access.ts";
import {
  createAgentSupabaseTransport,
  requestAgentRunJson,
  type RunActivity,
  type RunConnection,
} from "../run/transport.ts";
import { AgentRunError } from "../run/index.ts";
import {
  id,
  utcMicros,
  type ComplianceSelection,
  type Pending,
  type Result,
} from "./contracts.ts";

type Obligations = Extract<
  Result,
  { kind: "obligations_answer" }
>["obligations"];

type ExactSelection = Extract<ComplianceSelection, { kind: "exact" }>;
type ListSelection = Extract<ComplianceSelection, { kind: "list" }>;

function fact(row: Obligation): Obligations[number] {
  return {
    obligationId: row.id,
    revision: row.revision,
    title: row.title,
    dueOn: row.due_on,
    status: row.status,
  };
}

export function readAgentObligation(
  input: Parameters<typeof getObligation>[0],
  controls: ComplianceReadControls,
) {
  return getObligation(input, {
    ...controls,
    ...createAgentSupabaseTransport(),
  });
}

export async function readExactObligation(
  { obligationId, revision, status }: ExactSelection,
  controls: ComplianceReadControls,
) {
  const row = await readAgentObligation({ obligationId }, controls);
  if (!row || row.revision !== revision || row.status !== status)
    throw new AgentRunError("forbidden");
  return fact(row);
}

const factLimit = 24;
async function readSelectedList(
  status: ListSelection["status"],
  controls: ComplianceReadControls,
) {
  const readControls = { ...controls, ...createAgentSupabaseTransport() };
  const facts: Obligations = [];
  let cursor: { dueOn: string; id: string } | undefined;
  // Even a short response can have more rows under a lower Data API row cap.
  while (facts.length <= factLimit) {
    controls.signal.throwIfAborted();
    const { items } = await listObligations(
      { cursor, status, limit: factLimit + 1 - facts.length },
      readControls,
    );
    if (!items.length) return facts;
    facts.push(...items.map(fact));
    const last = items[items.length - 1];
    cursor = { dueOn: last.due_on, id: last.id };
  }
}

export async function verifyObligations(
  selection: ComplianceSelection,
  returned: Obligations,
  controls: ComplianceReadControls,
) {
  if (selection.kind === "exact") {
    return isDeepStrictEqual(returned, [
      await readExactObligation(selection, controls),
    ]);
  }
  const first = await readSelectedList(selection.status, controls);
  if (!first || !isDeepStrictEqual(first, returned)) return false;
  return isDeepStrictEqual(
    first,
    await readSelectedList(selection.status, controls),
  );
}

const proposalReceipt = z.tuple([
  z.strictObject({
    action_id: id,
    effect: z.literal("close_obligation"),
    obligation_id: id,
    obligation_revision: z.int().min(1).max(2_147_483_647),
    evidence_document_id: id,
    evidence_document_version_id: id,
    proposed_at: utcTimestamp,
    expires_at: utcTimestamp,
  }),
]);

export async function verifyPendingAction(
  session: RunConnection,
  { run, requestId, runId }: AgentWireRequest["binding"],
  pending: Pending,
  activity: RunActivity,
) {
  const receipt = proposalReceipt.safeParse(
    await requestAgentRunJson(
      session,
      "/rest/v1/rpc/verify_agent_action_proposal",
      activity,
      JSON.stringify({
        p_company_id: run.companyId,
        p_actor_id: run.userId,
        p_membership_id: run.membershipId,
        p_membership_updated_at: run.membershipUpdatedAt,
        p_request_id: requestId,
        p_run_id: runId,
        p_action_id: pending.actionId,
      }),
    ),
  );
  if (!receipt.success) throw new AgentRunError("unavailable");
  const [current] = receipt.data;
  const now = utcMicros(new Date().toISOString());
  return (
    current.action_id === pending.actionId &&
    current.effect === pending.effect &&
    current.obligation_id === pending.obligationId &&
    current.obligation_revision === pending.obligationRevision &&
    current.evidence_document_id === pending.evidence.document_id &&
    current.evidence_document_version_id ===
      pending.evidence.document_version_id &&
    current.proposed_at === utcMicros(pending.proposedAt) &&
    current.expires_at === utcMicros(pending.expiresAt) &&
    current.proposed_at <= now &&
    current.expires_at > now
  );
}
