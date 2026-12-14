import { lumenAgreementExpectations } from "../../worker/src/documents/lumen-agreement-fixture";
import { expect } from "./auth.fixture";
import {
  readExtractionSummary,
  test,
  uploadLumenAgreement,
  uploadLumenPrivilegedMemo,
} from "./extraction.fixture";

test("the scoped worker publishes one result for the exact agreement version and audits its read", async ({
  authEnvironment,
  createCompany,
  createUser,
  extraction,
}) => {
  const { companyId } = extraction;
  const otherCompanyId = await createCompany(
    "Fictional company without extraction",
  );
  const uploader = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const reader = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal"],
  });
  const outsider = await createUser({
    companyId: otherCompanyId,
    role: "member",
    workspaceScopes: ["record"],
  });

  const unrelated = await uploadLumenAgreement(outsider, otherCompanyId);
  const memo = await uploadLumenPrivilegedMemo(counsel, companyId);
  const original = await uploadLumenAgreement(uploader, companyId);
  const { documentId, versionId } = await uploadLumenAgreement(
    uploader,
    companyId,
    2,
    original,
  );
  const target = { companyId, documentId, versionId };
  await extraction.waitForExtraction(target);

  const proposalCount = lumenAgreementExpectations[2].length;
  expect(await readExtractionSummary(reader, target)).toEqual({
    statusCode: 200,
    status: "ready",
    isCurrent: true,
    pageCount: 2,
    proposalCount,
    hasPdf: false,
  });
  expect(await readExtractionSummary(outsider, target)).toEqual({
    statusCode: 403,
  });
  expect(await readExtractionSummary(counsel, memo)).toEqual({
    statusCode: 404,
  });

  expect(
    authEnvironment.query(`
      select count(*), count(*) filter (
        where workspace_scope = 'record' and not privileged and created_by = '${uploader.id}'
          and payload ->> 'record_id' = '${versionId}'
          and payload #>> '{after,status}' = 'succeeded'
          and payload #>> '{after,page_count}' = '2'
          and payload #>> '{after,proposal_count}' = '${proposalCount}'
      )
      from public.events
      where company_id = '${companyId}' and kind = 'vault.document.extraction_completed'
        and payload #>> '{source,document_id}' = '${documentId}'
        and payload #>> '{source,document_version_id}' = '${versionId}';
    `),
  ).toBe("1|1");
  expect(
    authEnvironment.query(`
      select details ->> 'material' as material, count(*)
      from public.audit_log
      where company_id = '${companyId}' and resource_id = '${documentId}'
        and resource_type = 'document' and action = 'vault.document.read'
        and created_by = '${reader.id}'
        and details ->> 'document_version_id' = '${versionId}'
        and details ->> 'purpose' = 'review'
      group by material order by material;
    `),
  ).toBe("decisions|1\nsuggestions|1\ntext|1");

  expect(
    authEnvironment.query(`
      select
        (select count(*) from public.document_versions as v
         join public.documents as d on (d.company_id, d.id) = (v.company_id, v.document_id)
         where v.company_id = '${companyId}' and v.document_id = '${memo.documentId}'
           and v.id = '${memo.versionId}' and d.privileged and d.workspace_scope = 'legal'),
        (select count(*) from public.document_extraction_jobs
         where company_id = '${companyId}' and document_id = '${memo.documentId}'
           and document_version_id = '${memo.versionId}'),
        (select count(*) from public.document_extraction_results
         where company_id = '${companyId}' and document_id = '${memo.documentId}'
           and document_version_id = '${memo.versionId}'),
        (select count(*) from public.audit_log
         where company_id = '${companyId}' and resource_id = '${memo.documentId}'
           and action = 'vault.document.read'
           and details ->> 'document_version_id' = '${memo.versionId}'
           and details ->> 'purpose' = 'review');
    `),
  ).toBe("1|0|0|0");
  expect(
    authEnvironment.query(`
      select status, attempt from public.document_extraction_jobs
      where company_id = '${otherCompanyId}' and document_id = '${unrelated.documentId}'
        and document_version_id = '${unrelated.versionId}';
    `),
  ).toBe("queued|0");
});
