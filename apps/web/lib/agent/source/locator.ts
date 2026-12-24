import "server-only";

import { civilDateSchema, reviewRequestSchema } from "@opencharter/core";
import { z } from "zod";
import type { AssistantCitationLocator } from "../../../components/agent/results/result-types";
import { id, type Result } from "../evidence/contracts.ts";

const positiveInt = z.int().min(1).max(2_147_483_647);
const revision = z
  .string()
  .regex(/^[1-9][0-9]{0,18}(?![\s\S])/u, { abort: true })
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const ocfId = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      value.length <= 256 &&
      !value.includes("\0") &&
      !/[\uD800-\uDFFF]/u.test(value),
  );
const version = { documentId: id, versionId: id };

export const citationLocator = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("ledger_line"),
      revision,
      asOf: civilDateSchema,
      rowId: id,
      ocfId,
      postedRevision: revision,
      position: positiveInt,
    }),
    z.strictObject({
      kind: z.literal("obligation"),
      obligationId: id,
      revision: positiveInt,
    }),
    z.strictObject({ kind: z.literal("document_version"), ...version }),
    z.strictObject({
      kind: z.literal("document_span"),
      ...version,
      page: reviewRequestSchema.shape.page,
      start: z.int().min(0).max(65_535),
      end: z.int().min(1).max(65_536),
    }),
  ])
  .refine((value) => {
    if (value.kind === "ledger_line") {
      return BigInt(value.postedRevision) <= BigInt(value.revision);
    }
    return (
      value.kind !== "document_span" ||
      (value.end > value.start && value.end - value.start <= 2_048)
    );
  }) satisfies z.ZodType<AssistantCitationLocator>;

type Locator = z.output<typeof citationLocator>;

export function citedLedgerLine(
  result: Result,
  locator: Extract<Locator, { kind: "ledger_line" }>,
) {
  if (result.kind !== "ledger_answer" && result.kind !== "record_draft") return;
  const evidence = result.ledger?.evidence;
  if (evidence?.revision !== locator.revision || evidence.asOf !== locator.asOf)
    return;
  return evidence.lines.find(
    (line) =>
      line.rowId === locator.rowId &&
      line.ocfId === locator.ocfId &&
      line.postedRevision === locator.postedRevision &&
      line.position === locator.position,
  );
}

export function citedDocumentSpan(
  result: Result,
  locator: Extract<Locator, { kind: "document_span" }>,
) {
  if (
    result.kind !== "vault_answer" &&
    result.kind !== "record_draft" &&
    result.kind !== "incomplete"
  )
    return;
  const vault = result.vault;
  if (!vault) return;
  return [...vault.original, ...vault.reviewed].find(
    (span) =>
      span.documentId === locator.documentId &&
      span.versionId === locator.versionId &&
      span.page === locator.page &&
      span.start === locator.start &&
      span.end === locator.end,
  );
}

export function citesObligation(
  result: Result,
  { obligationId, revision }: Extract<Locator, { kind: "obligation" }>,
) {
  return result.kind === "pending_action"
    ? result.obligationId === obligationId &&
        result.obligationRevision === revision
    : result.kind === "obligations_answer" &&
        result.obligations.some(
          (row) =>
            row.obligationId === obligationId && row.revision === revision,
        );
}
