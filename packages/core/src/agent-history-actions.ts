import { z } from "zod";
import { closureSelection, id } from "./agent-wire/events.ts";
import { agentClosureCommandSchema } from "./agent-wire/schemas.ts";

export const maxHistoryActions = 32;

const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => !/\.\d{7}/u.test(value) && Number.isFinite(Date.parse(value)),
    { abort: true },
  );

/** Compare PostgreSQL timestamps without losing the last three digits. */
function micros(timestamp: string) {
  const tail = /\.\d{3}(\d{1,3})/u.exec(timestamp)?.[1] ?? "";
  return BigInt(Date.parse(timestamp)) * 1_000n + BigInt(tail.padEnd(3, "0"));
}

const actionStatus = z.enum([
  "pending",
  "approved",
  "rejected",
  "edited",
  "expired",
  "cancelled",
  "executed",
  "unavailable",
]);
type ActionStatus = z.infer<typeof actionStatus>;
const statusByDecision = {
  approve: ["approved", "executed", "expired", "cancelled", "unavailable"],
  reject: ["rejected"],
  edit: ["edited"],
  undecided: ["pending", "expired", "cancelled", "unavailable"],
} satisfies Record<string, ActionStatus[]>;

const actionSchema = z
  .strictObject({
    actionId: id,
    effect: z.literal("close_obligation"),
    ...closureSelection,
    proposedAt: timestamp,
    expiresAt: timestamp,
    status: actionStatus,
    replacementActionId: id.nullable(),
    decision: z
      .strictObject({
        action: z.enum(["approve", "reject", "edit"]),
        decisionId: id,
        decidedAt: timestamp,
        decidedBy: id,
        reviewedAt: timestamp,
      })
      .nullable(),
    execution: z
      .strictObject({
        executionId: id,
        executedAt: timestamp,
        obligationRevision: closureSelection.obligationRevision.min(2),
      })
      .nullable(),
  })
  .refine((action) => {
    const { status, decision, execution, replacementActionId } = action;
    const allowed: ActionStatus[] =
      statusByDecision[decision?.action ?? "undecided"];
    const proposed = micros(action.proposedAt);
    const expires = micros(action.expiresAt);
    if (
      expires - proposed !== 86_400_000_000n ||
      !allowed.includes(status) ||
      (status === "edited") !== (replacementActionId !== null) ||
      (status === "executed") !== (execution !== null)
    ) {
      return false;
    }

    if (!decision) return execution === null;
    const reviewed = micros(decision.reviewedAt);
    const decided = micros(decision.decidedAt);
    if (reviewed < proposed || decided < reviewed || decided >= expires) {
      return false;
    }
    if (!execution) return true;
    const executed = micros(execution.executedAt);
    return (
      executed >= decided &&
      executed < expires &&
      execution.obligationRevision === action.obligationRevision + 1
    );
  });

export const agentClosureHistorySchema = z
  .strictObject({
    kind: z.literal("closure"),
    input: agentClosureCommandSchema,
    actions: z
      .array(actionSchema)
      .min(1, { abort: true })
      .max(maxHistoryActions, { abort: true }),
  })
  .refine(({ input, actions }) => {
    const root = actions[0];
    if (
      root.evidence.document_id !== input.evidence.document_id ||
      root.evidence.document_version_id !== input.evidence.document_version_id
    ) {
      return false;
    }

    const actionIds = new Set<string>();
    const decisionIds = new Set<string>();
    const executionIds = new Set<string>();
    const documentsByVersion = new Map<string, string>();
    for (const [index, action] of actions.entries()) {
      const next = actions[index + 1];
      const { actionId, decision, execution, evidence } = action;
      const { document_id: document, document_version_id: version } = evidence;
      if (
        action.obligationId !== input.obligationId ||
        action.obligationRevision !== input.obligationRevision ||
        action.replacementActionId !== (next?.actionId ?? null) ||
        actionIds.has(actionId) ||
        (decision && decisionIds.has(decision.decisionId)) ||
        (execution && executionIds.has(execution.executionId)) ||
        (documentsByVersion.has(version) &&
          documentsByVersion.get(version) !== document) ||
        (next &&
          (!decision ||
            next.evidence.document_version_id === version ||
            micros(next.proposedAt) !== micros(decision.decidedAt)))
      ) {
        return false;
      }
      actionIds.add(actionId);
      if (decision) decisionIds.add(decision.decisionId);
      if (execution) executionIds.add(execution.executionId);
      documentsByVersion.set(version, document);
    }
    return true;
  });
