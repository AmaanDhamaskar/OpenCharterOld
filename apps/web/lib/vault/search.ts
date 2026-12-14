import "server-only";

import {
  matchesVaultSearchResponse,
  vaultSearchLimits,
  vaultSearchRequestSchema,
  vaultSearchResponseSchema,
  workspaceScopeSchema,
  type VaultSearchResult,
} from "@opencharter/core";
import { z } from "zod";
import { vaultIdSchema, vaultVersionNumberSchema } from "./browse-inputs";
import { VaultError, vaultJson } from "./index";
import { readVaultMetadata } from "./metadata-query";
import { vaultPath } from "./paths";

const identitySchema = z.strictObject({
  companyId: vaultIdSchema,
  userId: vaultIdSchema,
});
const rowId = z.guid().refine((id) => id === id.toLowerCase());
const documentRow = z.strictObject({
  id: rowId,
  company_id: rowId,
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
  head: z.tuple([
    z.strictObject({
      id: rowId,
      company_id: rowId,
      document_id: rowId,
      version_number: vaultVersionNumberSchema,
    }),
  ]),
});

export type VaultSearchIdentity = Readonly<z.input<typeof identitySchema>>;
type LinkedVaultSearchResult = VaultSearchResult & { href: string };
type VaultSearchWindow = {
  nextAfterDocumentId: string | null;
  results: LinkedVaultSearchResult[];
};

// Capture expected identity in trusted server code. Both transports verify the live session.
export async function searchVault(
  expectedIdentity: VaultSearchIdentity,
  input: unknown,
  signal = new AbortController().signal,
): Promise<VaultSearchWindow> {
  const identity = identitySchema.safeParse(expectedIdentity);
  const request = vaultSearchRequestSchema.safeParse(input);
  if (!identity.success || !request.success)
    throw new VaultError("invalid_request");

  const { companyId, userId } = identity.data;
  const controls = {
    expectedCompanyId: companyId,
    expectedUserId: userId,
    signal,
  };
  const response = await vaultJson(
    "search",
    request.data,
    vaultSearchRequestSchema,
    vaultSearchResponseSchema,
    controls,
  );
  if (signal.aborted) throw new VaultError("unavailable");
  if (!matchesVaultSearchResponse(response, request.data, identity.data))
    throw new VaultError("invalid_response");

  const { nextAfterDocumentId, results } = response;
  const versionByDocument = new Map<string, string>();
  const documentByVersion = new Map<string, string>();
  for (const {
    source: { documentId, versionId },
  } of results) {
    const owner = documentByVersion.get(versionId);
    if (owner !== undefined && owner !== documentId)
      throw new VaultError("invalid_response");
    versionByDocument.set(documentId, versionId);
    documentByVersion.set(versionId, documentId);
  }

  // The continuation is the final candidate even when it has no matches.
  const candidates = new Set(versionByDocument.keys());
  if (nextAfterDocumentId !== null) candidates.add(nextAfterDocumentId);
  if (candidates.size > vaultSearchLimits.documents)
    throw new VaultError("invalid_response");
  if (results.length === 0) return { nextAfterDocumentId, results: [] };

  const { data } = await readVaultMetadata(
    (verifiedCompanyId) =>
      new URLSearchParams({
        select:
          "id,company_id,workspace_scope,privileged,head:document_versions!document_versions_company_id_document_id_fkey(id,company_id,document_id,version_number)",
        company_id: `eq.${verifiedCompanyId}`,
        id: `in.(${[...versionByDocument.keys()].join(",")})`,
        privileged: "eq.false",
        "head.company_id": `eq.${verifiedCompanyId}`,
        "head.order": "version_number.desc",
        "head.limit": "1",
        limit: String(versionByDocument.size + 1),
      }),
    companyId,
    controls,
  );
  if (signal.aborted) throw new VaultError("unavailable");
  const rows = z.array(documentRow).max(versionByDocument.size).safeParse(data);
  if (!rows.success) throw new VaultError("invalid_response");

  const checked = new Set<string>();
  const hrefs = new Map<string, string>();
  for (const {
    id,
    company_id,
    workspace_scope,
    privileged,
    head: [head],
  } of rows.data) {
    const versionId = versionByDocument.get(id);
    const headOwner = documentByVersion.get(head.id);
    if (
      !versionId ||
      checked.has(id) ||
      company_id !== companyId ||
      head.company_id !== companyId ||
      head.document_id !== id ||
      (headOwner !== undefined && headOwner !== id)
    )
      throw new VaultError("invalid_response");
    checked.add(id);
    documentByVersion.set(head.id, id);
    if (!privileged && head.id === versionId) {
      hrefs.set(id, vaultPath(workspace_scope, { documentId: id, versionId }));
    }
  }

  return {
    nextAfterDocumentId,
    results: results.flatMap((result) => {
      const href = hrefs.get(result.source.documentId);
      return href === undefined ? [] : [{ ...result, href }];
    }),
  };
}
