import { createHash, randomUUID } from "node:crypto";
import process from "node:process";
import { pdf } from "../apps/worker/src/documents/conversion-fixtures.ts";
import {
  generateCompanyKey,
  loadMasterKey,
  sealDocumentPayload,
} from "../packages/signing/src/index.ts";

export function holderBrowserFixture(masterKey: string) {
  const companyId = randomUUID();
  const creatorId = randomUUID();
  const documentId = randomUUID();
  const versionId = randomUUID();
  const laterVersionId = randomUUID();
  const key = generateCompanyKey();
  try {
    // The test launcher prepares synthetic encrypted originals using the same
    // key as the isolated download worker. No key goes to the browser runner.
    process.env.APP_ENCRYPTION_KEY = masterKey;
    const wrapped = loadMasterKey().wrapCompanyKey(companyId, key);
    const versions = [versionId, laterVersionId].map((id, index) => {
      const bytes = pdf([`Fictional holder instrument version ${index + 1}`]);
      const context = {
        companyId,
        documentId,
        versionId: id,
        purpose: "original",
      } as const;
      try {
        const digest = createHash("sha256").update(bytes).digest("hex");
        const envelope = sealDocumentPayload(key, context, bytes);
        return `('${companyId}', '${id}', '${documentId}', ${index + 1},
          'application/pdf', ${bytes.length}, '${digest}', '${JSON.stringify(envelope)}', '${creatorId}')`;
      } finally {
        bytes.fill(0);
      }
    });
    return {
      companyId,
      documentId,
      versionId,
      laterVersionId,
      sql: `
        begin;
        set local log_statement = 'none';
        set local log_min_error_statement = 'panic';
        insert into auth.users (id, aud, role)
        values ('${creatorId}', 'authenticated', 'authenticated');
        insert into public.companies (id, name)
        values ('${companyId}', 'Fictional Holder Instruments');
        insert into public.company_keys (company_id, wrapped_key)
        values ('${companyId}', '${JSON.stringify(wrapped)}');
        insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
        values ('${companyId}', '${documentId}', 'Fictional instrument title', 'contracts', 'equity', false, '${creatorId}');
        insert into public.document_versions (company_id, id, document_id, version_number, media_type,
          size_bytes, content_sha256, encrypted_payload, created_by)
        values ${versions.join(",\n")};
        commit;
      `,
    };
  } finally {
    delete process.env.APP_ENCRYPTION_KEY;
    key.fill(0);
  }
}
