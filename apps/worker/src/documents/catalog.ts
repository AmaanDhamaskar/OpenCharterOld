import { z } from "zod";
import { defineVaultHandler } from "../vault.ts";
import {
  catalogFolder,
  catalogId,
  catalogReceiptId,
  catalogRevision,
  catalogTags,
  catalogTitle,
  submittedCatalogTags,
} from "./catalog-schema.ts";
import type { VaultRpcError, VaultServiceRpc } from "./service-rpc.ts";

const editMetadataPayload = z.strictObject({
  documentId: catalogId,
  expectedVersionId: catalogId,
  expectedMetadataRevision: catalogRevision,
  title: catalogTitle,
  folder: catalogFolder,
  tags: submittedCatalogTags,
});

const catalogReceipt = z
  .strictObject({
    company_id: catalogReceiptId,
    document_id: catalogReceiptId,
    document_version_id: catalogReceiptId,
    metadata_revision: catalogRevision,
    title: catalogTitle,
    folder: catalogFolder,
    tags: catalogTags,
    workspace_scope: z.enum([
      "record",
      "equity",
      "legal",
      "compliance",
      "governance",
      "fundraising",
    ]),
    privileged: z.boolean(),
    updated_at: z.iso
      .datetime({ offset: true })
      .refine(
        (timestamp) =>
          !timestamp.startsWith("0000-") &&
          /T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(timestamp),
      ),
  })
  .refine(
    ({ privileged, workspace_scope }) =>
      !privileged || workspace_scope === "legal",
  );

const failureStatus = {
  inaccessible: 404,
  denied: 403,
  conflict: 409,
  malformed: 400,
  unavailable: 503,
} as const satisfies Record<VaultRpcError, number>;

export function createEditMetadataHandler(rpc: VaultServiceRpc) {
  return defineVaultHandler(
    editMetadataPayload,
    async (payload, identity, signal) => {
      const {
        documentId,
        expectedVersionId,
        expectedMetadataRevision,
        title,
        folder,
        tags,
      } = payload;
      const result = await rpc(
        identity,
        {
          procedure: "edit_vault_document_metadata",
          args: {
            p_document_id: documentId,
            p_expected_version_id: expectedVersionId,
            p_expected_metadata_revision: expectedMetadataRevision,
            p_title: title,
            p_folder: folder,
            p_tags: tags,
          },
        },
        catalogReceipt,
        signal,
      );
      if (signal.aborted) return { status: 503 };
      if (!result.ok) return { status: failureStatus[result.error] };

      const receipt = result.data;
      if (
        receipt.company_id !== identity.companyId ||
        receipt.document_id !== documentId ||
        receipt.document_version_id !== expectedVersionId ||
        (receipt.metadata_revision !== expectedMetadataRevision &&
          receipt.metadata_revision !== expectedMetadataRevision + 1) ||
        receipt.title !== title ||
        receipt.folder !== folder ||
        receipt.tags.length !== tags.length ||
        receipt.tags.some((tag, index) => tag !== tags[index])
      )
        return { status: 503 };

      return { status: 200, body: receipt };
    },
  );
}
