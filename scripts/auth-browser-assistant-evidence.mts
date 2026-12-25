import { createHash, randomUUID } from "node:crypto";
import { pdf } from "../apps/worker/src/documents/conversion-fixtures.ts";
import { serializeExtractionPayloads } from "../apps/worker/src/documents/extraction-payloads.ts";
import { sealDocumentPayload } from "../packages/signing/src/index.ts";

const title = "Fictional Starlight agreement";
const quote = "Starlight renews on the first business day.";

export function assistantEvidence(
  companyId: string,
  userId: string,
  key: Buffer,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const context = { companyId, documentId, versionId };
  const original = pdf([quote]);
  const { textBytes, suggestionsBytes } = serializeExtractionPayloads(
    [{ page: 1, text: quote }],
    [],
    "text",
  );
  try {
    const digest = createHash("sha256").update(original).digest("hex");
    const source = sealDocumentPayload(
      key,
      { ...context, purpose: "original" },
      original,
    );
    const text = sealDocumentPayload(
      key,
      { ...context, purpose: "text" },
      textBytes,
    );
    const suggestions = sealDocumentPayload(
      key,
      { ...context, purpose: "suggestions" },
      suggestionsBytes,
    );
    return {
      documentId,
      versionId,
      title,
      quote,
      sql: `
        begin;
        set local log_statement = 'none';
        set local log_min_error_statement = 'panic';
        insert into public.documents
          (company_id, id, title, folder, workspace_scope, privileged, created_by)
        values ('${companyId}', '${documentId}', '${title}', 'contracts', 'record', false, '${userId}');
        insert into public.document_versions (company_id, id, document_id, version_number, media_type,
          size_bytes, content_sha256, encrypted_payload, created_by)
        values ('${companyId}', '${versionId}', '${documentId}', 1, 'application/pdf',
          ${original.length}, '${digest}', '${JSON.stringify(source)}', '${userId}');
        update public.document_extraction_jobs
        set status = 'succeeded', attempt = 1, available_at = null, finished_at = clock_timestamp()
        where company_id = '${companyId}' and document_id = '${documentId}' and document_version_id = '${versionId}';
        insert into public.document_extraction_results (company_id, document_id, document_version_id, created_by,
          text_status, page_count, proposal_count, text_envelope, suggestions_envelope)
        values ('${companyId}', '${documentId}', '${versionId}', '${userId}', 'text', 1, 0,
          '${JSON.stringify(text)}', '${JSON.stringify(suggestions)}');
        commit;
      `,
    };
  } finally {
    original.fill(0);
    textBytes.fill(0);
    suggestionsBytes.fill(0);
  }
}
