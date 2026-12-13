import { z } from "zod";
import {
  civilDateSchema,
  roleHeldStateSchema,
  utcTimestampSchema,
} from "./company-record.ts";
import {
  recordEventPayloadSchema,
  type RecordEventPayload,
} from "./record-events.ts";

export const companyRecordHistoryEventKinds = Object.freeze([
  "record.company_profile.created",
  "record.company_profile.updated",
  "record.person.created",
  "record.person.updated",
  "record.organization.created",
  "record.organization.updated",
  "record.role_held.created",
  "record.role_held.updated",
] as const);

const historyTimestampSchema = utcTimestampSchema.refine(
  (timestamp) => /^.{16}:\d{2}/u.test(timestamp),
  "Expected a timestamp with seconds",
);
const eventSchema = z.strictObject({
  id: z.guid(),
  company_id: z.guid(),
  kind: z.enum(companyRecordHistoryEventKinds),
  workspace_scope: z.literal("record"),
  privileged: z.literal(false),
  created_at: historyTimestampSchema,
  created_by: z.guid().nullable(),
  payload: recordEventPayloadSchema,
});
const historyInputSchema = z.strictObject({
  companyId: z.guid(),
  cutoff: historyTimestampSchema,
  events: z.array(eventSchema),
});

export type CompanyRecordHistoryEvent = z.infer<typeof eventSchema>;

type RecordType = RecordEventPayload["record_type"];
type RecordState = NonNullable<RecordEventPayload["after"]>;
type HistoricalRecord<Kind extends RecordType> = {
  id: string;
  state: NonNullable<
    Extract<RecordEventPayload, { record_type: Kind }>["after"]
  >;
};

export type CompanyRecordHistory = {
  companyId: string;
  cutoff: string;
  timeline: CompanyRecordHistoryEvent[];
  profile: HistoricalRecord<"company_profile"> | null;
  people: HistoricalRecord<"person">[];
  organizations: HistoricalRecord<"organization">[];
  appointments: HistoricalRecord<"role_held">[];
};

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function timestampKey(timestamp: string): string {
  const utc = timestamp.replace(/(?:Z|\+00:00)$/u, "");
  return `${utc.slice(0, 19)}.${utc.slice(20).padEnd(6, "0")}`;
}

function stateKey(state: RecordState | null): string {
  return JSON.stringify(state, (_key, value: unknown) => {
    if (value === null || typeof value !== "object") return value;
    // The validated states contain only strings, null and plain objects.
    return Object.fromEntries(
      Object.entries(value).sort(([left], [right]) => compareText(left, right)),
    );
  });
}

export function replayCompanyRecordHistory(input: {
  companyId: string;
  cutoff: string;
  events: readonly unknown[];
}): CompanyRecordHistory {
  const parsed = historyInputSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid company record history");

  const { companyId, cutoff, events } = parsed.data;
  const tenant = companyId.toLowerCase();
  const cutoffKey = timestampKey(cutoff);
  const ordered = events
    .map((event) => ({
      event,
      id: event.id.toLowerCase(),
      time: timestampKey(event.created_at),
    }))
    .sort(
      (left, right) =>
        compareText(left.time, right.time) || compareText(left.id, right.id),
    );

  const seen = new Set<string>();
  const latest = new Map<string, string>();
  const timeline: CompanyRecordHistoryEvent[] = [];
  const people = new Map<string, HistoricalRecord<"person">>();
  const organizations = new Map<string, HistoricalRecord<"organization">>();
  const appointments = new Map<string, HistoricalRecord<"role_held">>();
  let profile: HistoricalRecord<"company_profile"> | null = null;

  for (const { event, id, time } of ordered) {
    const { record_type, record_id, before, after, source } = event.payload;
    const recordId = record_id.toLowerCase();
    const recordKey = `${record_type}:${recordId}`;
    const action = before === null ? "created" : "updated";
    const beforeKey = stateKey(before);
    const afterKey = stateKey(after);
    const hasAppointmentEvidence =
      record_type === "role_held" && source !== null;
    if (
      event.company_id.toLowerCase() !== tenant ||
      seen.has(id) ||
      event.kind !== `record.${record_type}.${action}` ||
      after === null ||
      (record_type === "company_profile" && recordId !== tenant) ||
      ((record_type === "person" || record_type === "organization") &&
        source !== null) ||
      (latest.get(recordKey) ?? "null") !== beforeKey ||
      (beforeKey === afterKey && !hasAppointmentEvidence)
    ) {
      throw new Error("Invalid company record history");
    }

    seen.add(id);
    latest.set(recordKey, afterKey);
    if (time > cutoffKey) continue;

    timeline.push(event);
    switch (record_type) {
      case "company_profile":
        profile = { id: record_id, state: after };
        break;
      case "person":
        people.set(recordId, { id: record_id, state: after });
        break;
      case "organization":
        organizations.set(recordId, { id: record_id, state: after });
        break;
      case "role_held":
        appointments.set(recordId, { id: record_id, state: after });
        break;
    }
  }

  return {
    companyId,
    cutoff,
    timeline,
    profile,
    people: [...people.values()],
    organizations: [...organizations.values()],
    appointments: [...appointments.values()],
  };
}

export function appointmentCoversDate(
  appointment: z.infer<typeof roleHeldStateSchema>,
  date: string,
): boolean {
  const term = roleHeldStateSchema.safeParse(appointment);
  const day = civilDateSchema.safeParse(date);
  if (!term.success || !day.success)
    throw new Error("Invalid appointment date query");

  const { starts_on, ends_on } = term.data;
  return starts_on <= day.data && (ends_on === null || day.data <= ends_on);
}
