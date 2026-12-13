import { createHash } from "node:crypto";
import {
  openDocumentPayload,
  sealDocumentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { convertDocument } from "./conversion.ts";
import { serializeExtractionPayloads } from "./extraction-payloads.ts";
import {
  runExtractionPolling,
  type ExtractionProcessor,
} from "./extraction-polling.ts";
import type { ExtractionRpc } from "./extraction-rpc.ts";
import { extractTermProposals } from "./proposals.ts";

type CompanyKeys = Pick<CompanyKeyWrapper, "unwrapCompanyKey">;

const supportedFormats = new Map<string, "pdf" | "docx" | "pptx">([
  ["application/pdf", "pdf"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
  [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "pptx",
  ],
]);

export function createExtractionProcessor(
  companyKeys: CompanyKeys,
): ExtractionProcessor {
  return async ({ claim, receipt, signal }) => {
    let companyKey: Buffer | undefined;
    let original: Buffer | undefined;
    let canonicalPdf: Buffer | undefined;
    let payloads: ReturnType<typeof serializeExtractionPayloads> | undefined;
    try {
      signal.throwIfAborted();
      const context = {
        companyId: claim.company_id,
        documentId: claim.document_id,
        versionId: claim.document_version_id,
      };
      if (
        receipt.company_id !== context.companyId ||
        receipt.document_id !== context.documentId ||
        receipt.document_version_id !== context.versionId ||
        receipt.created_by !== claim.actor_id
      ) {
        return { ok: false, code: "invalid_source" };
      }
      const expectedFormat = supportedFormats.get(receipt.media_type);
      if (!expectedFormat) return { ok: false, code: "unsupported_format" };

      companyKey = companyKeys.unwrapCompanyKey(
        context.companyId,
        receipt.wrapped_key,
      );
      try {
        original = openDocumentPayload(
          companyKey,
          { ...context, purpose: "original" },
          receipt.encrypted_payload,
        );
      } catch {
        return { ok: false, code: "invalid_source" };
      }
      if (
        original.byteLength !== receipt.size_bytes ||
        createHash("sha256").update(original).digest("hex") !==
          receipt.content_sha256
      ) {
        return { ok: false, code: "invalid_source" };
      }

      let converted: Awaited<ReturnType<typeof convertDocument>>;
      try {
        converted = await convertDocument(original, signal);
      } catch {
        return { ok: false, code: "conversion_failed" };
      }
      if (converted.status === "unsupported") {
        return { ok: false, code: "unsupported_format" };
      }
      if (converted.status !== "text" && converted.status !== "scanned") {
        return { ok: false, code: "invalid_source" };
      }
      canonicalPdf = converted.canonicalPdf;
      signal.throwIfAborted();
      if (converted.format !== expectedFormat) {
        return { ok: false, code: "invalid_source" };
      }
      if (Boolean(canonicalPdf) !== (expectedFormat !== "pdf")) {
        return { ok: false, code: "conversion_failed" };
      }

      const { pages, status } = converted;
      const proposals = status === "text" ? extractTermProposals(pages) : [];
      payloads = serializeExtractionPayloads(pages, proposals, status);
      const { metadata, textBytes, suggestionsBytes } = payloads;
      return {
        ok: true,
        publication: {
          p_text_status: metadata.text_status,
          p_page_count: metadata.page_count,
          p_proposal_count: metadata.proposal_count,
          p_text_envelope: sealDocumentPayload(
            companyKey,
            { ...context, purpose: "text" },
            textBytes,
          ),
          p_suggestions_envelope: sealDocumentPayload(
            companyKey,
            { ...context, purpose: "suggestions" },
            suggestionsBytes,
          ),
          p_pdf_envelope: canonicalPdf
            ? sealDocumentPayload(
                companyKey,
                { ...context, purpose: "pdf" },
                canonicalPdf,
              )
            : null,
        },
      };
    } catch {
      return { ok: false, code: "processing_failed" };
    } finally {
      original?.fill(0);
      canonicalPdf?.fill(0);
      payloads?.textBytes.fill(0);
      payloads?.suggestionsBytes.fill(0);
      companyKey?.fill(0);
    }
  };
}

export function runDocumentExtraction({
  rpc,
  companyKeys,
  signal,
}: {
  rpc: ExtractionRpc;
  companyKeys: CompanyKeys;
  signal: AbortSignal;
}): Promise<void> {
  return runExtractionPolling(
    rpc,
    createExtractionProcessor(companyKeys),
    signal,
  );
}
