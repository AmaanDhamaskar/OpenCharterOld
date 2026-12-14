import { randomUUID } from "node:crypto";
import { reviewResponseSchema, type WorkspaceScope } from "@opencharter/core";
import { z } from "zod";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import {
  createLumenAgreementPdf,
  createLumenPrivilegedMemoPdf,
  type LumenAgreementVersion,
} from "../../worker/src/documents/lumen-agreement-fixture";
import { authBrowserSettings } from "./auth-environment";
import { expect, test as authTest, type AuthFixtureUser } from "./auth.fixture";
import { openFixtureWorker } from "./vault-worker.fixture";

const versionSchema = z.strictObject({
  companyId: z.uuidv4(),
  documentId: z.uuidv4(),
  versionId: z.uuidv4(),
});
type FixtureVersion = z.infer<typeof versionSchema>;

async function uploadPdf(
  user: AuthFixtureUser,
  companyId: string,
  title: string,
  source: Buffer,
  privileged: boolean,
  previous?: FixtureVersion,
  workspaceScope: WorkspaceScope = privileged ? "legal" : "record",
): Promise<FixtureVersion> {
  try {
    if (previous && previous.companyId !== companyId)
      throw new Error(
        "Use a previous version from the same fictional company.",
      );
    const documentId = previous?.documentId ?? randomUUID();
    const versionId = randomUUID();
    const request = await openFixtureWorker(user);
    const response = await request(companyId, "upload", {
      documentId,
      versionId,
      contentBase64: source.toString("base64"),
      ...(previous
        ? { mode: "append", expectedVersionId: previous.versionId }
        : {
            mode: "create",
            title,
            folder: "contracts",
            workspaceScope,
            privileged,
          }),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error("The worker rejected the fictional PDF upload.");
    }
    const receipt = z.object({
      company_id: z.literal(companyId),
      document_id: z.literal(documentId),
      document_version_id: z.literal(versionId),
      created_by: z.literal(user.id),
      media_type: z.literal("application/pdf"),
      size_bytes: z.literal(source.byteLength),
    });
    const matches = await response.json().then(
      (data) => receipt.safeParse(data).success,
      () => false,
    );
    if (!matches)
      throw new Error("The fictional PDF upload receipt did not match.");
    return { companyId, documentId, versionId };
  } finally {
    source.fill(0);
  }
}

export function uploadAgreementWithBlankPage(
  user: AuthFixtureUser,
  companyId: string,
  workspaceScope: "equity" | "record",
) {
  return uploadPdf(
    user,
    companyId,
    "Fictional agreement with a blank page",
    pdf(["Company: Lumen Labs, Inc.", "", "Effective Date: March 14, 2026"]),
    false,
    undefined,
    workspaceScope,
  );
}

export function uploadLumenAgreement(
  user: AuthFixtureUser,
  companyId: string,
  edition: LumenAgreementVersion = 1,
  previous?: FixtureVersion,
) {
  return uploadPdf(
    user,
    companyId,
    "Fictional Lumen Labs calibration agreement",
    createLumenAgreementPdf(edition),
    false,
    previous,
  );
}

export function uploadLumenPrivilegedMemo(
  user: AuthFixtureUser,
  companyId: string,
) {
  return uploadPdf(
    user,
    companyId,
    "Fictional Lumen Labs privileged memo",
    createLumenPrivilegedMemoPdf(),
    true,
  );
}

export async function readExtractionSummary(
  user: AuthFixtureUser,
  target: FixtureVersion,
) {
  const { companyId, documentId, versionId } = target;
  const request = await openFixtureWorker(user);
  const response = await request(companyId, "review", {
    documentId,
    versionId,
    page: 1,
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    return { statusCode: response.status };
  }
  const parsed = await response.json().then(
    (data) => reviewResponseSchema.safeParse(data),
    () => undefined,
  );
  if (
    !parsed?.success ||
    parsed.data.companyId !== companyId ||
    parsed.data.userId !== user.id ||
    parsed.data.documentId !== documentId ||
    parsed.data.versionId !== versionId ||
    parsed.data.page !== 1
  ) {
    throw new Error(
      "The fictional review receipt did not match the requested version.",
    );
  }
  const { status, isCurrent, pageCount, proposalCount, hasPdf } = parsed.data;
  return {
    statusCode: response.status,
    status,
    isCurrent,
    pageCount,
    proposalCount,
    hasPdf,
  };
}

type ExtractionFixture = {
  companyId: string;
  waitForExtraction: (target: FixtureVersion) => Promise<void>;
};

export const test = authTest.extend<{ extraction: ExtractionFixture }>({
  extraction: async ({ authEnvironment }, use) => {
    const { extractionCompanyId: companyId } = authBrowserSettings();
    if (!companyId)
      throw new Error("Enable the disposable extraction browser mode.");
    await use({
      companyId,
      async waitForExtraction(target) {
        const version = versionSchema.safeParse(target);
        if (!version.success || version.data.companyId !== companyId)
          throw new Error(
            "Wait for a version from the disposable extraction company.",
          );
        const { documentId, versionId } = version.data;
        await expect
          .poll(
            () =>
              authEnvironment.query(`
              select status from public.document_extraction_jobs
              where company_id = '${companyId}' and document_id = '${documentId}'
                and document_version_id = '${versionId}';
            `),
            {
              timeout: 50_000,
              message: "The fictional version should finish extraction",
            },
          )
          .toBe("succeeded");
      },
    });
  },
});
