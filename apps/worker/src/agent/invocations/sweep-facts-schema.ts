import { civilDateSchema, membershipRoleSchema } from "@opencharter/core";
import { z } from "zod";
import {
  decisionsReceipt,
  reviewDerivativeReceipt,
  statusReceipt,
} from "../../documents/review-rpc-schema.ts";
import { ledgerByteLimit, rowLimit } from "../../holder-replay/schema.ts";
import { id } from "../budget/rpc.ts";
import {
  complianceBinding,
  recordIntegrityBinding,
  scheduleVersionSchema,
  type SweepBinding,
} from "./sweep-budget.ts";

export { ledgerByteLimit, rowLimit };
export const pageSize = 50;
export const factItemByteLimit = 12 * 1024 * 1024;
export const sweepPageLimitExceeded = Symbol();

const maxOffset = rowLimit - 1;
const offset = z.int().min(0).max(maxOffset);
const revision = z.string().regex(/^[0-9a-f]{64}$/u);
export const reviewMaterial = z.enum([
  "status",
  "text",
  "suggestions",
  "decisions",
]);

type FactArgs = {
  p_offset: number;
  p_limit: number;
  p_expected_revision: string | null;
};
type ReviewArgs = {
  p_offset: number;
  p_expected_revision: string;
  p_material: z.output<typeof reviewMaterial>;
};

export type SweepFactCall =
  | { operation: "readSweepFacts"; args: FactArgs }
  | { operation: "readSweepReview"; args: ReviewArgs };

const target = z.strictObject({
  kind: z.enum(["equity_posting", "evidence_document", "obligation"]),
  id,
});

function boundedList<T extends z.ZodType>(entry: T, limit: number) {
  return z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= limit)
    .pipe(z.array(entry));
}

const targets = boundedList(target, 16)
  .refine((entries) =>
    entries.every((entry, index) => {
      const previous = entries[index - 1];
      return (
        !previous ||
        previous.kind < entry.kind ||
        (previous.kind === entry.kind && previous.id < entry.id)
      );
    }),
  )
  .nullable();

const pageFields = {
  revision,
  targets,
  offset,
  next_offset: offset.nullable(),
  complete: z.boolean(),
};

function manualText(limit: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= limit * 2 &&
        [...value].length <= limit &&
        /\S/u.test(value) &&
        !/[\p{Cc}\u2028\u2029\uD800-\uDFFF]/u.test(value),
    );
}

const occurrence = z.strictObject({
  companyId: id,
  obligationId: id,
  workspace: z.literal("compliance"),
  privileged: z.literal(false),
  sourceType: z.literal("manual"),
  status: z.literal("open"),
  revision: z.int().min(1).max(2_147_483_647),
  dueOn: civilDateSchema,
  reviewerRole: membershipRoleSchema,
  ruleReference: manualText(200),
  sourceCitation: manualText(1000),
  lastReviewedOn: civilDateSchema,
});

const instrument = z.strictObject({ document_id: id, document_version_id: id });
const transaction = z.strictObject({
  selected: z.boolean(),
  consent_linked: z.boolean(),
  instrument_status: z.enum(["missing", "unavailable", "current"]),
  suppress_instrument_finding: z.boolean(),
  instrument: instrument.nullable(),
  review_available: z.boolean(),
});

const ocfId = z
  .string()
  .min(1)
  .max(16_384)
  .refine((value) => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value));
const objectType = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Z][A-Z_0-9]*$/u);
// The wire decoder has already checked all JSON values and original number
// tokens. Read the payload identity while keeping the entire OCF object.
const payloadIdentity = z.object({ id: ocfId, object_type: objectType });
type Payload = z.output<typeof payloadIdentity> & Record<string, unknown>;
const equityItem = z
  .strictObject({
    row: z.strictObject({
      company_id: id,
      id,
      ledger_revision: scheduleVersionSchema,
      position: z.int().min(1).max(rowLimit),
      ocf_id: ocfId,
      object_type: objectType,
      source: z.enum(["native", "external"]),
      payload: z.custom<Payload>(
        (value) => payloadIdentity.safeParse(value).success,
      ),
    }),
    transaction: transaction.nullable(),
  })
  .refine(({ row, transaction }) => {
    if (
      row.payload.id !== row.ocf_id ||
      row.payload.object_type !== row.object_type
    ) {
      return false;
    }
    const isTransaction =
      row.object_type.startsWith("TX_") ||
      row.object_type === "CE_STAKEHOLDER_RELATIONSHIP" ||
      row.object_type === "CE_STAKEHOLDER_STATUS";
    if (!transaction) return !isTransaction;
    const current = transaction.instrument_status === "current";
    return (
      isTransaction &&
      current === (transaction.instrument !== null) &&
      (!transaction.suppress_instrument_finding ||
        transaction.instrument_status === "unavailable") &&
      (!transaction.review_available ||
        (transaction.selected &&
          current &&
          row.object_type === "TX_CONVERTIBLE_ISSUANCE"))
    );
  });

const sweepPage = z.discriminatedUnion("job_kind", [
  recordIntegrityBinding.extend({
    ...pageFields,
    ledger_revision: z.union([z.literal("0"), scheduleVersionSchema]),
    items: boundedList(equityItem, 250),
  }),
  complianceBinding.extend({
    ...pageFields,
    ledger_revision: z.null(),
    items: boundedList(occurrence, 250),
  }),
]);

export type EquitySweepItem = z.output<typeof equityItem>;
export type ComplianceSweepItem = z.output<typeof occurrence>;
export type SweepPage = z.output<typeof sweepPage>;

export function parseSweepPage(
  value: unknown,
  args: FactArgs,
  privateValues: readonly string[],
) {
  const {
    offset,
    next_offset,
    complete,
    items,
    targets,
    revision,
    ledger_revision,
    ...binding
  } = sweepPage.parse(value);
  const end = offset + items.length;
  const data = JSON.stringify(items);
  const targetData = JSON.stringify(targets);
  if (
    offset !== args.p_offset ||
    (args.p_expected_revision !== null &&
      revision !== args.p_expected_revision) ||
    items.length > args.p_limit ||
    end > rowLimit ||
    (offset > 0 && items.length === 0) ||
    complete !== (next_offset === null) ||
    (!complete &&
      (end === rowLimit ||
        next_offset !== end ||
        items.length !== args.p_limit)) ||
    targets?.some((target) =>
      binding.workspace === "equity"
        ? target.kind === "obligation"
        : target.kind === "equity_posting",
    ) ||
    items.some(
      (item) =>
        ("row" in item ? item.row.company_id : item.companyId) !==
        binding.company_id,
    ) ||
    Buffer.byteLength(data) > factItemByteLimit ||
    privateValues.some(
      (secret) => data.includes(secret) || targetData.includes(secret),
    )
  ) {
    throw new Error();
  }
  return { binding, targets, revision, ledger_revision, items, next_offset };
}

const maxDerivativeChars = Math.ceil((8 * 1024 * 1024 * 4) / 3);
const supportedReviewDerivative = reviewDerivativeReceipt.refine(
  (receipt) =>
    receipt.text_status === "text" &&
    receipt.proposal_count > 0 &&
    receipt.encrypted_payload.ciphertext.length <= maxDerivativeChars,
);

const reviewReceipts = {
  status: statusReceipt.refine(
    (receipt) =>
      receipt.is_current &&
      receipt.status === "ready" &&
      (receipt.proposal_count ?? 0) > 0,
  ),
  text: supportedReviewDerivative.refine(
    (receipt) => receipt.derivative === "text",
  ),
  suggestions: supportedReviewDerivative.refine(
    (receipt) => receipt.derivative === "suggestions",
  ),
  decisions: decisionsReceipt.refine((receipt) =>
    receipt.decisions.some((decision) => decision.action !== "dismiss"),
  ),
};

export function parseSweepReview(
  material: ReviewArgs["p_material"],
  reply: unknown,
  binding: SweepBinding,
  source: z.output<typeof instrument>,
  privateValues: readonly string[],
) {
  const receipt = reviewReceipts[material].parse(reply);
  const data = JSON.stringify(receipt);
  if (
    receipt.company_id !== binding.company_id ||
    receipt.document_id !== source.document_id ||
    receipt.document_version_id !== source.document_version_id ||
    privateValues.some((secret) => data.includes(secret))
  ) {
    throw new Error();
  }
  return receipt;
}
