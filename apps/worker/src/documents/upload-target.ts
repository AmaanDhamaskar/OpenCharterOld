import { z } from "zod";
import { createVaultSessionRequest } from "../vault-auth.ts";
import type { VaultIdentity } from "../vault.ts";
import { catalogReceiptId, catalogWorkspaceScope } from "./catalog-schema.ts";

const maxVersionNumber = 2_147_483_647;
const documentAccess = z
  .strictObject({
    company_id: catalogReceiptId,
    id: catalogReceiptId,
    workspace_scope: catalogWorkspaceScope,
    privileged: z.boolean(),
    predecessor: z
      .array(
        z.strictObject({
          company_id: catalogReceiptId,
          document_id: catalogReceiptId,
          id: catalogReceiptId,
          version_number: z.int().min(1).max(maxVersionNumber),
        }),
      )
      .max(1),
  })
  .refine((row) => !row.privileged || row.workspace_scope === "legal");
const rowsSchema = z.array(documentAccess).max(1);

type AppendAccess = {
  workspaceScope: z.infer<typeof catalogWorkspaceScope>;
  privileged: boolean;
  nextVersionNumber: number | null;
};

export type VaultAppendTargetReader = (
  identity: VaultIdentity,
  documentId: string,
  expectedVersionId: string,
  signal: AbortSignal,
) => Promise<
  { status: 200; access: AppendAccess } | { status: 401 | 403 | 404 | 503 }
>;

export function createVaultAppendTargetReader(
  env: NodeJS.ProcessEnv,
): VaultAppendTargetReader | null {
  const request = createVaultSessionRequest(env);
  if (!request) return null;

  return async (
    { companyId, accessToken },
    documentId,
    expectedVersionId,
    signal,
  ) => {
    const versionRelation =
      "document_versions!document_versions_company_id_document_id_fkey";
    const params = new URLSearchParams({
      select: `company_id,id,workspace_scope,privileged,predecessor:${versionRelation}(company_id,document_id,id,version_number)`,
      company_id: `eq.${companyId}`,
      id: `eq.${documentId}`,
      "predecessor.company_id": `eq.${companyId}`,
      "predecessor.document_id": `eq.${documentId}`,
      "predecessor.id": `eq.${expectedVersionId}`,
      "predecessor.limit": "2",
      limit: "2",
    });
    const response = await request(
      "/rest/v1/documents",
      accessToken,
      signal,
      params,
    );
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403)
      return { status: response.status };
    const parsed = rowsSchema.safeParse(response.data);
    if (response.status !== 200 || !parsed.success) return { status: 503 };
    const [document] = parsed.data;
    if (!document) return { status: 404 };
    if (document.company_id !== companyId || document.id !== documentId)
      return { status: 503 };
    // Retries can name a historical predecessor. The write RPC compares the
    // head under its document lock and handles replays of a committed version.
    const [predecessor] = document.predecessor;
    if (
      predecessor &&
      (predecessor.company_id !== companyId ||
        predecessor.document_id !== documentId ||
        predecessor.id !== expectedVersionId)
    )
      return { status: 503 };
    return {
      status: 200,
      access: {
        workspaceScope: document.workspace_scope,
        privileged: document.privileged,
        nextVersionNumber:
          predecessor && predecessor.version_number < maxVersionNumber
            ? predecessor.version_number + 1
            : null,
      },
    };
  };
}
