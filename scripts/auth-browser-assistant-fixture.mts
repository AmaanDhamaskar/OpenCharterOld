import { createHash, randomUUID } from "node:crypto";
import process from "node:process";
import { pdf } from "../apps/worker/src/documents/conversion-fixtures.ts";
import { serializeExtractionPayloads } from "../apps/worker/src/documents/extraction-payloads.ts";
import {
  generateCompanyKey,
  loadMasterKey,
  sealDocumentPayload,
} from "../packages/signing/src/index.ts";

type DocumentFixture = {
  scope: "record" | "legal" | "compliance";
  title: string;
  privileged?: true;
  versions: readonly string[];
};

const fixtures: readonly DocumentFixture[] = [
  {
    scope: "record",
    title: "Fictional Starlight agreement",
    versions: ["Starlight renews on the first business day."],
  },
  {
    scope: "legal",
    title: "Fictional Starlight counsel note",
    versions: ["Starlight renews after the legal team approves."],
  },
  {
    scope: "compliance",
    title: "Fictional filing confirmation",
    versions: ["Fictional receipt", "Fictional later revision"],
  },
  {
    scope: "compliance",
    title: "Fictional filing confirmation",
    versions: ["Fictional duplicate title"],
  },
  {
    scope: "legal",
    title: "Fictional privileged filing note",
    privileged: true,
    versions: ["Fictional privileged evidence"],
  },
];

type FixtureDocument = {
  companyId: string;
  documentId: string;
  creatorId: string;
  privileged: boolean;
};

function sealVersion(
  document: FixtureDocument,
  key: ReturnType<typeof generateCompanyKey>,
  quote: string,
  versionNumber: number,
) {
  const { companyId, documentId, creatorId, privileged } = document;
  const versionId = randomUUID();
  const context = { companyId, documentId, versionId };
  const original = pdf([quote]);
  try {
    const digest = createHash("sha256").update(original).digest("hex");
    const source = sealDocumentPayload(
      key,
      { ...context, purpose: "original" },
      original,
    );
    const insert = `
      insert into public.document_versions (company_id, id, document_id, version_number, media_type,
        size_bytes, content_sha256, encrypted_payload, created_by)
      values ('${companyId}', '${versionId}', '${documentId}', ${versionNumber}, 'application/pdf',
        ${original.length}, '${digest}', '${JSON.stringify(source)}', '${creatorId}');
    `;
    if (privileged) return { versionId, sql: insert };

    const { textBytes, suggestionsBytes } = serializeExtractionPayloads(
      [{ page: 1, text: quote }],
      [],
      "text",
    );
    try {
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
        versionId,
        sql: `
          ${insert}
          update public.document_extraction_jobs
          set status = 'succeeded', attempt = 1, available_at = null, finished_at = clock_timestamp()
          where company_id = '${companyId}' and document_id = '${documentId}' and document_version_id = '${versionId}';
          insert into public.document_extraction_results (company_id, document_id, document_version_id, created_by,
            text_status, page_count, proposal_count, text_envelope, suggestions_envelope)
          values ('${companyId}', '${documentId}', '${versionId}', '${creatorId}', 'text', 1, 0,
            '${JSON.stringify(text)}', '${JSON.stringify(suggestions)}');
        `,
      };
    } finally {
      textBytes.fill(0);
      suggestionsBytes.fill(0);
    }
  } finally {
    original.fill(0);
  }
}

export function assistantBrowserFixture(masterKey: string) {
  const companyId = randomUUID();
  const creatorId = randomUUID();
  const key = generateCompanyKey();
  try {
    process.env.APP_ENCRYPTION_KEY = masterKey;
    const wrapped = loadMasterKey().wrapCompanyKey(companyId, key);
    const documents = fixtures.map((fixture) => {
      const { scope, title, privileged = false, versions } = fixture;
      const documentId = randomUUID();
      const rows = versions.map((quote, index) =>
        sealVersion(
          { companyId, documentId, creatorId, privileged },
          key,
          quote,
          index + 1,
        ),
      );
      const folder = scope === "compliance" ? "compliance" : "contracts";
      return {
        documentId,
        versionId: rows[0].versionId,
        sql: `
          insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
          values ('${companyId}', '${documentId}', '${title}', '${folder}', '${scope}', ${privileged}, '${creatorId}');
          ${rows.map(({ sql }) => sql).join("\n")}
        `,
      };
    });
    const agreement = documents[0];
    const evidence = documents[2];
    const otherEvidence = documents[3];

    return {
      companyId,
      documentId: agreement.documentId,
      versionId: agreement.versionId,
      closure: {
        documentId: evidence.documentId,
        versionId: evidence.versionId,
        otherDocumentId: otherEvidence.documentId,
      },
      sql: `
        begin;
        set local log_statement = 'none';
        set local log_min_error_statement = 'panic';
        insert into auth.users (id, aud, role)
        values ('${creatorId}', 'authenticated', 'authenticated');
        insert into public.companies (id, name)
        values ('${companyId}', 'Fictional Assistant Company');
        insert into public.company_keys (company_id, wrapped_key)
        values ('${companyId}', '${JSON.stringify(wrapped)}');
        ${documents.map(({ sql }) => sql).join("\n")}
        commit;
      `,
    };
  } finally {
    delete process.env.APP_ENCRYPTION_KEY;
    key.fill(0);
  }
}
