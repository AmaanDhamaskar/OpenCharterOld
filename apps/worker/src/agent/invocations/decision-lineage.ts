import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { actionResolution } from "../actions/schema.ts";

const id = actionResolution.options[0].shape.action_id;
const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => !/\.\d{7}/u.test(value) && Number.isFinite(Date.parse(value)),
  );
const lineageSchema = z
  .strictObject({
    decision: actionResolution.readonly(),
    actor_id: id,
    membership_id: id,
    membership_updated_at: timestamp,
    effect: z.literal("close_obligation"),
    obligation_id: id,
    obligation_revision: z.int().min(1).max(2_147_483_647),
    root: z
      .strictObject({
        action_id: id,
        request_id: id,
        evidence_document_id: id,
        evidence_document_version_id: id,
        proposed_at: timestamp,
        expires_at: timestamp,
      })
      .readonly(),
    evidence_document_id: id,
    evidence_document_version_id: id,
    has_remaining_decision_work: z.boolean(),
  })
  .readonly();

export type DecisionLineage = z.output<typeof lineageSchema>;
export type DecisionOutcome = "intermediate" | "succeeded";
export type ReadDecisionLineage = (
  signal: AbortSignal,
) => Promise<DecisionLineage>;

export function checkDecisionLineage(
  reply: unknown,
  action: z.output<typeof actionResolution>,
  privateValues: readonly string[],
) {
  const lineage = lineageSchema.parse(reply);
  const { root } = lineage;
  if (
    !isDeepStrictEqual(lineage.decision, action) ||
    root.action_id === action.replacement_action_id ||
    Date.parse(root.proposed_at) >= Date.parse(root.expires_at) ||
    (root.action_id === action.action_id &&
      (root.evidence_document_id !== lineage.evidence_document_id ||
        root.evidence_document_version_id !==
          lineage.evidence_document_version_id))
  ) {
    throw new Error();
  }
  const serialized = JSON.stringify(lineage);
  if (privateValues.some((value) => serialized.includes(value))) {
    throw new Error();
  }
  return lineage;
}
