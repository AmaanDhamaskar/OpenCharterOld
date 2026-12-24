import { civilDateSchema, reviewRequestSchema } from "@opencharter/core";
import { z } from "zod";
import type { AssistantCitationLocator } from "../../../components/agent/results/result-types";
import { vaultPath } from "../../vault/paths.ts";
import { id } from "../evidence/contracts.ts";
import type { AssistantSource } from "./types.ts";

export const assistantResultReferenceHeader = "X-OpenCharter-Result-Reference";
export const assistantResultReference = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}(?![\s\S])/u);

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

const ledger = z.strictObject({
  kind: z.literal("ledger_line"),
  revision,
  asOf: civilDateSchema,
  rowId: id,
  ocfId,
  postedRevision: revision,
  position: positiveInt,
});
const obligation = z.strictObject({
  kind: z.literal("obligation"),
  obligationId: id,
  revision: positiveInt,
});
const documentVersion = z.strictObject({
  kind: z.literal("document_version"),
  ...version,
});
const documentSpan = z.strictObject({
  kind: z.literal("document_span"),
  ...version,
  page: reviewRequestSchema.shape.page,
  start: z.int().min(0).max(65_535),
  end: z.int().min(1).max(65_536),
});

export const citationLocator = z
  .discriminatedUnion("kind", [
    ledger,
    obligation,
    documentVersion,
    documentSpan,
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

export const assistantSourceDisplay = z
  .discriminatedUnion("kind", [
    ledger.extend({ objectType: z.string(), payload: z.string() }),
    obligation.extend({
      title: z.string(),
      dueOn: civilDateSchema,
      status: z.enum(["open", "completed"]),
      ruleReference: z.string(),
    }),
    documentVersion.extend({
      title: z.string(),
      versionNumber: positiveInt,
      href: z.string(),
    }),
    documentSpan.extend({
      title: z.string(),
      versionNumber: positiveInt,
      quote: z.string(),
    }),
  ])
  .refine(
    (source) =>
      source.kind !== "document_version" ||
      source.href === vaultPath("compliance", source),
  ) satisfies z.ZodType<AssistantSource>;
