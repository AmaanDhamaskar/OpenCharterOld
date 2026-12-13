import { z } from "zod";
import {
  companyTarget,
  obligationFields,
  obligationState,
  storedId,
  utcTimestamp,
} from "./schemas";

export const obligationHistoryEventKinds = Object.freeze([
  "compliance.obligation.created",
  "compliance.obligation.updated",
  "compliance.obligation.completed",
] as const);

const eventSchema = z.strictObject({
  id: storedId,
  company_id: storedId,
  kind: z.enum(obligationHistoryEventKinds),
  workspace_scope: z.literal("compliance"),
  privileged: z.literal(false),
  created_at: utcTimestamp,
  created_by: storedId,
  payload: z.strictObject({
    record_type: z.literal("obligation"),
    record_id: storedId,
    before: obligationState.nullable(),
    after: obligationState,
    source: z
      .strictObject({ document_id: storedId, document_version_id: storedId })
      .nullable(),
  }),
});

const historyInput = companyTarget.extend({
  cutoff: utcTimestamp,
  events: z.array(eventSchema),
});

type ObligationState = z.infer<typeof obligationState>;
type ObligationHistoryEvent = z.infer<typeof eventSchema>;
type HistoricalObligation = { id: string; state: ObligationState };

const editableFields = Object.keys(obligationFields.shape) as (keyof z.infer<
  typeof obligationFields
>)[];

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function followsWriter(
  event: ObligationHistoryEvent,
  previous: ObligationHistoryEvent | undefined,
): boolean {
  const { before, after, source } = event.payload;
  if (event.kind === "compliance.obligation.created") {
    return (
      previous === undefined &&
      before === null &&
      after.status === "open" &&
      after.revision === 1 &&
      source === null
    );
  }

  if (
    !previous ||
    before?.status !== "open" ||
    previous.created_at >= event.created_at ||
    after.revision !== before.revision + 1 ||
    !Object.entries(before).every(
      ([field, value]) =>
        previous.payload.after[field as keyof ObligationState] === value,
    )
  ) {
    return false;
  }

  const sameFields = editableFields.every(
    (field) => before[field] === after[field],
  );
  if (event.kind === "compliance.obligation.updated") {
    return after.status === "open" && source === null && !sameFields;
  }

  return (
    after.status === "completed" &&
    sameFields &&
    after.completed_at === event.created_at &&
    after.completed_by === event.created_by &&
    source !== null &&
    source.document_id === after.evidence_document_id &&
    source.document_version_id === after.evidence_document_version_id
  );
}

export function replayObligationHistory(input: {
  companyId: string;
  cutoff: string;
  events: readonly unknown[];
}): {
  companyId: string;
  cutoff: string;
  timeline: ObligationHistoryEvent[];
  obligations: HistoricalObligation[];
} {
  const parsed = historyInput.safeParse(input);
  if (!parsed.success) throw new Error("Invalid obligation history");

  const { companyId, cutoff, events } = parsed.data;
  events.sort(
    (left, right) =>
      compareText(left.created_at, right.created_at) ||
      compareText(left.id, right.id),
  );

  const seen = new Set<string>();
  const latest = new Map<string, ObligationHistoryEvent>();
  const timeline: ObligationHistoryEvent[] = [];
  const obligations = new Map<string, HistoricalObligation>();
  for (const event of events) {
    const { record_id: id, after } = event.payload;
    if (
      event.company_id !== companyId ||
      seen.has(event.id) ||
      !followsWriter(event, latest.get(id))
    ) {
      throw new Error("Invalid obligation history");
    }

    seen.add(event.id);
    latest.set(id, event);
    if (event.created_at <= cutoff) {
      timeline.push(event);
      obligations.set(id, { id, state: after });
    }
  }

  return {
    companyId,
    cutoff,
    timeline,
    obligations: [...obligations.values()],
  };
}
