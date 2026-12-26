import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  type GraphData,
  MAX_HISTORY_BYTES,
  MAX_RECORD_BYTES,
  MAX_RECORDS,
} from "../../checkpoints/format.ts";
import type { CheckpointJournal } from "../../checkpoints/saver.ts";

export const maxFindings = 128;
export const id = z.guid().refine((value) => value === value.toLowerCase());

export const sweepBindingSchema = z.strictObject({
  companyId: id,
  workspace: z.enum(["equity", "compliance"]),
  runId: z.uuid(),
  jobId: id,
  attempt: z.int().min(1).max(4),
  userId: id,
  membershipId: id,
  membershipUpdatedAt: z.iso.datetime({ offset: true }),
});

export const dispositionSchema = z.enum(["new", "duplicate", "dismissed"]);
export const explanationKind = z.enum([
  "approaching",
  "due_today",
  "overdue",
  "corporate_consent_missing",
  "instrument_evidence_missing",
  "instrument_evidence_unavailable",
  "signature_evidence_missing",
  "instrument_term_mismatch",
]);
const note = z.strictObject({
  kind: explanationKind,
  choice: z.enum(["fallback", "primary", "alternate"]),
  proposedNextStep: z.string().min(1).max(128),
});

const fact = z.strictObject({
  key: z.string().min(1).max(160),
  material: z.string().regex(/^[a-f0-9]{64}$/u),
});
const plan = z.array(fact).max(maxFindings);
const preview = z.array(dispositionSchema).max(maxFindings);
const notes = z.array(note.nullable()).max(maxFindings);
const filingIds = z.array(id).max(maxFindings);

export const sweepInput = z.strictObject({
  workspace: sweepBindingSchema.shape.workspace,
});
export const sweepState = sweepInput.extend({
  plan: plan.optional(),
  preview: preview.optional(),
  notes: notes.optional(),
  filingIds: filingIds.optional(),
});
export const completedSweep = sweepInput.extend({
  plan,
  preview,
  notes,
  filingIds,
});
export const sweepGraphData = {
  channels: sweepState.shape,
  nodes: ["detect", "dedupe", "explain", "file"],
  interrupt: z.never(),
  resume: z.never(),
} satisfies GraphData;

export const findingReceipt = z.strictObject({
  company_id: id,
  run_id: id,
  job_id: id,
  attempt: sweepBindingSchema.shape.attempt,
  filing_id: id,
  finding_id: id,
  version: z.int().positive(),
  workspace: z.enum(["equity", "compliance"]),
  fact_key: fact.shape.key,
  fact_version: z.unknown(),
  severity: z.enum(["medium", "high"]),
});

export type SweepBinding = z.infer<typeof sweepBindingSchema>;
export type PlanFact = z.infer<typeof fact>;
export type SweepNote = z.infer<typeof note>;

const recoveredFiling = z.strictObject({
  factKey: fact.shape.key,
  filingId: id,
  note: note.nullable(),
});
const recoveryOutput = sweepBindingSchema
  .pick({
    companyId: true,
    runId: true,
    jobId: true,
    workspace: true,
    attempt: true,
  })
  .extend({
    version: z.literal(1),
    kind: z.literal("sweep_recovery"),
    filings: z.array(recoveredFiling).max(maxFindings),
  });

function invalidOutput(): never {
  throw new Error("SWEEP_GRAPH_UNAVAILABLE");
}

function decodeOutput(payload: string) {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    invalidOutput();
  }
  const parsed = recoveryOutput.safeParse(value);
  if (!parsed.success || JSON.stringify(parsed.data) !== payload) {
    invalidOutput();
  }
  return parsed.data;
}

export function prepareRecoveryOutput(
  binding: SweepBinding,
  filings: z.infer<typeof recoveredFiling>[],
  { revision, records }: Awaited<ReturnType<CheckpointJournal["read"]>>,
) {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(records) ||
    records.length > revision ||
    records.length > MAX_RECORDS
  ) {
    invalidOutput();
  }

  const { companyId, runId, jobId, workspace, attempt } = binding;
  let bytes = 0;
  let lastAttempt = 0;
  let latest: string | undefined;
  for (const payload of records) {
    if (typeof payload !== "string" || payload.length > MAX_RECORD_BYTES) {
      invalidOutput();
    }
    const size = Buffer.byteLength(payload);
    bytes += size;
    if (size > MAX_RECORD_BYTES || bytes > MAX_HISTORY_BYTES) invalidOutput();
    const prior = decodeOutput(payload);
    if (
      prior.companyId !== companyId ||
      prior.runId !== runId ||
      prior.jobId !== jobId ||
      prior.workspace !== workspace ||
      prior.attempt < lastAttempt ||
      prior.attempt > attempt ||
      payload === latest
    ) {
      invalidOutput();
    }
    lastAttempt = prior.attempt;
    latest = payload;
  }

  const result = recoveryOutput.safeParse({
    companyId,
    runId,
    jobId,
    workspace,
    attempt,
    version: 1,
    kind: "sweep_recovery",
    filings,
  });
  if (!result.success) invalidOutput();
  const payload = JSON.stringify(result.data);
  if (payload === latest) return null;
  const size = Buffer.byteLength(payload);
  if (
    records.length === MAX_RECORDS ||
    size > MAX_RECORD_BYTES ||
    bytes + size > MAX_HISTORY_BYTES
  ) {
    invalidOutput();
  }
  return payload;
}
