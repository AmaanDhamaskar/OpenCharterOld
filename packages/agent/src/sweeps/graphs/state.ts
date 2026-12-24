import { z } from "zod";
import type { GraphData } from "../../checkpoints/format.ts";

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
