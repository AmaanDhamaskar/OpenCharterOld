import { civilDateSchema } from "@opencharter/core";
import { z } from "zod";
import { id, utcMicros } from "../evidence/contracts.ts";

const timestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"))
  .transform(utcMicros);

const workspace = z.enum(["equity", "compliance"]);
const version = z.int().min(1).max(2_147_483_647);
const dismissalReason = z.enum(["reviewed", "tracked"]);
const scope = { companyId: id, workspace };
const cursor = z.strictObject({ ...scope, findingId: id });

export const pageInput = z.strictObject({
  ...scope,
  limit: z.int().min(1).max(50).default(25),
  after: cursor.optional(),
});

export const dismissalInput = z.strictObject({
  ...scope,
  findingId: id,
  version,
  reason: dismissalReason,
});

const nextSteps = {
  manual_deadline: "Review the deadline with the designated reviewer.",
  corporate_consent_missing:
    "Ask counsel to verify and link the consent record.",
  instrument_evidence_missing:
    "Locate and verify the exact instrument version.",
  instrument_evidence_unavailable:
    "Verify access to the linked instrument version.",
  signature_evidence_missing:
    "Ask counsel to verify signature evidence for this instrument version.",
  instrument_term_mismatch:
    "Ask counsel to reconcile the reviewed instrument term with the posted transaction.",
} as const;

export const finding = z
  .strictObject({
    company_id: id,
    workspace_scope: workspace,
    finding_id: id,
    version,
    kind: z.enum([
      "manual_deadline",
      "corporate_consent_missing",
      "instrument_evidence_missing",
      "instrument_evidence_unavailable",
      "signature_evidence_missing",
      "instrument_term_mismatch",
    ]),
    term_field: z.enum(["amount", "valuationCap"]).nullable(),
    source_id: id,
    document_id: id.nullable(),
    document_version_id: id.nullable(),
    deadline: civilDateSchema.nullable(),
    severity: z.enum(["medium", "high"]),
    proposed_next_step: z.string().max(100),
    last_detected_at: timestamp,
  })
  .refine((row) => {
    const manual = row.kind === "manual_deadline";
    const term = row.kind === "instrument_term_mismatch";
    const citesDocument = term || row.kind === "signature_evidence_missing";
    return (
      manual === (row.workspace_scope === "compliance") &&
      manual === (row.deadline !== null) &&
      term === (row.term_field !== null) &&
      citesDocument === (row.document_id !== null) &&
      citesDocument === (row.document_version_id !== null) &&
      (manual || (row.severity === "high") === term) &&
      row.proposed_next_step === nextSteps[row.kind]
    );
  });

export const dismissalReceipt = z.strictObject({
  company_id: id,
  workspace_scope: workspace,
  finding_id: id,
  version,
  dismissed_by: id,
  dismissed_at: timestamp,
  reason: dismissalReason,
});
