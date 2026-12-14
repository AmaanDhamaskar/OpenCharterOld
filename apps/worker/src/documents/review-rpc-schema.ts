import { z } from "zod";
import { catalogId, catalogReceiptId, catalogTitle } from "./catalog-schema.ts";
import { vaultVersionReadReceiptSchema } from "./download-receipts.ts";

const {
  created_at: utcTimestamp,
  encrypted_payload: envelope,
  wrapped_key: wrappedKey,
} = vaultVersionReadReceiptSchema.shape;
const pageCount = z.int().min(1).max(256);
const proposalCount = z.int().min(0).max(128);
const proposalIndex = z.int().min(0).max(127);
const textStatus = z.enum(["text", "scanned"]);
const derivative = z.enum(["text", "suggestions", "pdf"]);
const decisionAction = z.enum(["confirm", "correct", "dismiss"]);
const decisionEnvelope = envelope.extend({
  ciphertext: z
    .string()
    .min(4)
    .max(Math.ceil((16 * 1024 * 4) / 3))
    .pipe(envelope.shape.ciphertext),
});

const versionArgs = z.strictObject({
  p_document_id: catalogId,
  p_version_id: catalogId,
});
const searchCandidatesArgs = z.strictObject({
  p_after_document_id: catalogId.nullable(),
  p_limit: z.int().min(1).max(100),
});
const recordDecisionArgs = versionArgs.extend({
  p_decision_id: catalogId,
  p_proposal_index: proposalIndex,
  p_action: decisionAction,
  p_decision_envelope: decisionEnvelope,
});

export type VersionArgs = z.input<typeof versionArgs>;
export type SearchCandidatesArgs = z.input<typeof searchCandidatesArgs>;
export type RecordDecisionArgs = z.input<typeof recordDecisionArgs>;
export type ReviewDerivative = z.input<typeof derivative>;

export const reviewRpcInputs = [
  z.strictObject({
    procedure: z.literal("get_document_extraction_status"),
    args: versionArgs,
  }),
  z.strictObject({
    procedure: z.literal("read_document_extraction_derivative"),
    args: z.discriminatedUnion("p_purpose", [
      versionArgs.extend({
        p_purpose: z.literal("review"),
        p_derivative: derivative,
      }),
      versionArgs.extend({
        p_purpose: z.literal("search"),
        p_derivative: z.literal("text"),
      }),
    ]),
  }),
  z.strictObject({
    procedure: z.literal("read_document_term_decisions"),
    args: versionArgs,
  }),
  z.strictObject({
    procedure: z.literal("list_document_search_candidates"),
    args: searchCandidatesArgs,
  }),
  z.strictObject({
    procedure: z.literal("record_document_term_decision"),
    args: recordDecisionArgs,
  }),
] as const;

const resourceIds = {
  document_id: catalogReceiptId,
  document_version_id: catalogReceiptId,
};
const versionIdentity = { company_id: catalogReceiptId, ...resourceIds };
export const statusReceipt = z
  .strictObject({
    ...versionIdentity,
    is_current: z.boolean(),
    status: z.enum(["queued", "failed", "unavailable", "empty", "ready"]),
    page_count: pageCount.nullable(),
    proposal_count: proposalCount.nullable(),
    has_pdf: z.boolean(),
  })
  .refine((receipt) => {
    if (receipt.status === "ready")
      return receipt.page_count !== null && receipt.proposal_count !== null;
    if (receipt.status === "empty")
      return receipt.page_count !== null && receipt.proposal_count === 0;
    return (
      receipt.page_count === null &&
      receipt.proposal_count === null &&
      !receipt.has_pdf
    );
  });

const derivativeFields = {
  ...versionIdentity,
  encrypted_payload: envelope,
  wrapped_key: wrappedKey,
  page_count: pageCount,
};
// Two ciphertext bytes (the empty suggestions array) encode as three characters.
const emptySuggestionsLength = 3;
export const reviewDerivativeReceipt = z
  .strictObject({
    ...derivativeFields,
    derivative,
    text_status: textStatus,
    proposal_count: proposalCount,
  })
  .refine((receipt) => {
    if (receipt.text_status === "scanned" && receipt.proposal_count !== 0)
      return false;
    const length = receipt.encrypted_payload.ciphertext.length;
    if (receipt.derivative === "pdf") return length > 0;
    if (receipt.derivative === "suggestions" && receipt.proposal_count === 0)
      return length === emptySuggestionsLength;
    return length > emptySuggestionsLength;
  });

export const searchTextReceipt = z
  .strictObject({
    ...derivativeFields,
    derivative: z.literal("text"),
    text_status: z.literal("text"),
    title: catalogTitle.refine((title) => /[^ \t\r\n\v\f]/u.test(title)),
  })
  .refine(
    (receipt) =>
      receipt.encrypted_payload.ciphertext.length > emptySuggestionsLength,
  );

const decisionFields = {
  decision_id: catalogReceiptId,
  proposal_index: proposalIndex,
  action: decisionAction,
  actor_id: catalogReceiptId,
  created_at: utcTimestamp.refine((value) => /T\d{2}:\d{2}:\d{2}/u.test(value)),
};
const decisionEntry = z.strictObject({
  ...decisionFields,
  decision_envelope: decisionEnvelope,
});
export const decisionWriteReceipt = z.strictObject({
  ...versionIdentity,
  ...decisionFields,
});

// Bound collections before walking their nested objects.
function boundedList<T extends z.ZodType>(entry: T, max: number) {
  return z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= max)
    .pipe(z.array(entry));
}

export const decisionsReceipt = z.strictObject({
  ...versionIdentity,
  wrapped_key: wrappedKey,
  decisions: boundedList(decisionEntry, 128).refine(
    (entries) =>
      new Set(entries.map((entry) => entry.decision_id)).size ===
        entries.length &&
      entries.every(
        (entry, index) =>
          index === 0 ||
          entries[index - 1].proposal_index < entry.proposal_index,
      ),
  ),
});

export const searchCandidatesReceipt = z.strictObject({
  company_id: catalogReceiptId,
  items: boundedList(z.strictObject(resourceIds), 100).refine(
    (items) =>
      new Set(items.map((item) => item.document_version_id)).size ===
        items.length &&
      items.every(
        (item, index) =>
          index === 0 || items[index - 1].document_id < item.document_id,
      ),
  ),
  next_after_document_id: catalogReceiptId.nullable(),
});
