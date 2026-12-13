import { z } from "zod";
import { vaultVersionReadReceiptSchema } from "./download-receipts.ts";
import {
  createServiceRpcTransport,
  type ServiceRpcResult,
} from "./service-rpc-transport.ts";

const {
  company_id: uuid,
  created_at: utcTimestamp,
  encrypted_payload: envelope,
} = vaultVersionReadReceiptSchema.shape;
const versionIdentity = {
  company_id: uuid,
  document_id: uuid,
  document_version_id: uuid,
};
const attemptIdentity = { ...versionIdentity, attempt: z.int().min(1).max(3) };
const claimReceipt = z.strictObject({
  ...attemptIdentity,
  actor_id: uuid,
  lease_expires_at: utcTimestamp,
});
const nullableClaimReceipt = claimReceipt.nullable();

const failureCode = z.enum([
  "conversion_failed",
  "processing_failed",
  "invalid_source",
  "unsupported_format",
]);
const failureReceipt = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("queued"),
    available_at: utcTimestamp,
    finished_at: z.null(),
    last_error_code: failureCode,
  }),
  z.strictObject({
    status: z.literal("failed"),
    available_at: z.null(),
    finished_at: utcTimestamp,
    last_error_code: failureCode,
  }),
]);

const textStatus = z.enum(["text", "scanned"]);
const pageCount = z.int().min(1).max(256);
const proposalCount = z.int().min(0).max(128);
// A canonical encoding of two ciphertext bytes has exactly three characters.
const twoEncodedBytes = 3;
const completionInput = z
  .strictObject({
    p_text_status: textStatus,
    p_page_count: pageCount,
    p_proposal_count: proposalCount,
    p_text_envelope: envelope,
    p_suggestions_envelope: envelope,
    p_pdf_envelope: envelope.nullable(),
  })
  .refine((value) => {
    const suggestionLength = value.p_suggestions_envelope.ciphertext.length;
    return (
      (value.p_text_status !== "scanned" || value.p_proposal_count === 0) &&
      value.p_text_envelope.ciphertext.length > twoEncodedBytes &&
      (value.p_proposal_count === 0
        ? suggestionLength === twoEncodedBytes
        : suggestionLength > twoEncodedBytes) &&
      (value.p_pdf_envelope === null ||
        value.p_pdf_envelope.ciphertext.length > 0)
    );
  });
const completionReceipt = z.strictObject({
  ...attemptIdentity,
  status: z.literal("succeeded"),
  finished_at: utcTimestamp,
  text_status: textStatus,
  page_count: pageCount,
  proposal_count: proposalCount,
  has_pdf: z.boolean(),
});

export type ExtractionClaim = Readonly<z.output<typeof claimReceipt>>;
export type ExtractionFailureCode = z.input<typeof failureCode>;
export type ExtractionCompletion = z.input<typeof completionInput>;

export interface ExtractionRpc {
  claim(signal: AbortSignal): Promise<ServiceRpcResult<ExtractionClaim | null>>;
  fail(
    claim: ExtractionClaim,
    code: ExtractionFailureCode,
    signal: AbortSignal,
    canDispatch?: () => boolean,
  ): Promise<ServiceRpcResult<z.output<typeof failureReceipt>>>;
  readOriginal(
    claim: ExtractionClaim,
    signal: AbortSignal,
    canDispatch?: () => boolean,
  ): Promise<ServiceRpcResult<z.output<typeof vaultVersionReadReceiptSchema>>>;
  complete(
    claim: ExtractionClaim,
    input: ExtractionCompletion,
    signal: AbortSignal,
    canDispatch?: () => boolean,
  ): Promise<ServiceRpcResult<z.output<typeof completionReceipt>>>;
}

function leaseArgs(claim: ExtractionClaim) {
  return {
    p_company_id: claim.company_id,
    p_document_id: claim.document_id,
    p_version_id: claim.document_version_id,
    p_attempt: claim.attempt,
  };
}

function matchesVersion(
  claim: ExtractionClaim,
  receipt: Pick<ExtractionClaim, keyof typeof versionIdentity>,
) {
  return (
    receipt.company_id === claim.company_id &&
    receipt.document_id === claim.document_id &&
    receipt.document_version_id === claim.document_version_id
  );
}

export function createExtractionRpc(
  configuredCompanyId: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs?: number,
): ExtractionRpc | null {
  const company = uuid.safeParse(configuredCompanyId);
  const transport = createServiceRpcTransport(env, timeoutMs);
  if (!company.success || !transport) return null;
  const companyId = company.data;
  const claims = new WeakSet<ExtractionClaim>();

  return {
    async claim(signal) {
      const result = await transport(signal, () => ({
        procedure: "claim_document_extraction_job",
        args: { p_company_id: companyId },
        decode: (value) => nullableClaimReceipt.safeParse(value),
        matches: (receipt) =>
          receipt === null || receipt.company_id === companyId,
      }));
      if (result.ok && result.data !== null)
        claims.add(Object.freeze(result.data));
      return result;
    },

    fail(claim, code, signal, canDispatch) {
      return transport(signal, () => {
        const parsed = failureCode.safeParse(code);
        if (!claims.has(claim) || !parsed.success) return null;
        const retryable =
          parsed.data === "conversion_failed" ||
          parsed.data === "processing_failed";
        const expectedStatus =
          retryable && claim.attempt < 3 ? "queued" : "failed";
        return {
          procedure: "fail_document_extraction_job",
          args: { ...leaseArgs(claim), p_error_code: parsed.data },
          decode: (value) => failureReceipt.safeParse(value),
          canDispatch,
          matches: (receipt) =>
            receipt.status === expectedStatus &&
            receipt.last_error_code === parsed.data,
        };
      });
    },

    readOriginal(claim, signal, canDispatch) {
      return transport(signal, () => {
        if (!claims.has(claim)) return null;
        return {
          procedure: "read_document_extraction_source",
          args: leaseArgs(claim),
          decode: (value) => vaultVersionReadReceiptSchema.safeParse(value),
          canDispatch,
          matches: (receipt) =>
            matchesVersion(claim, receipt) &&
            receipt.created_by === claim.actor_id,
        };
      });
    },

    complete(claim, input, signal, canDispatch) {
      return transport(signal, () => {
        if (!claims.has(claim)) return null;
        const parsed = completionInput.safeParse(input);
        if (!parsed.success) return null;
        const publication = parsed.data;
        return {
          procedure: "complete_document_extraction_job",
          args: { ...publication, ...leaseArgs(claim) },
          decode: (value) => completionReceipt.safeParse(value),
          canDispatch,
          matches: (receipt) =>
            matchesVersion(claim, receipt) &&
            receipt.attempt === claim.attempt &&
            receipt.text_status === publication.p_text_status &&
            receipt.page_count === publication.p_page_count &&
            receipt.proposal_count === publication.p_proposal_count &&
            receipt.has_pdf === (publication.p_pdf_envelope !== null),
        };
      });
    },
  };
}
