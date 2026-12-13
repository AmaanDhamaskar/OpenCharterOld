import { createHash } from "node:crypto";
import {
  generateCompanyKey,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  sealDocumentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { z } from "zod";
import {
  defineVaultHandler,
  type VaultIdentity,
  type VaultResult,
} from "../vault.ts";
import {
  catalogFolder,
  catalogId,
  catalogReceiptId,
  catalogTitle,
  catalogWorkspaceScope,
} from "./catalog-schema.ts";
import { inspectDocument } from "./conversion.ts";
import {
  vaultVersionReceiptSchema,
  wrappedCompanyKeySchema,
} from "./download-receipts.ts";
import type { VaultRpcError, VaultServiceRpc } from "./service-rpc.ts";
import type { VaultAppendTargetReader } from "./upload-target.ts";

const maxEncodedBytes = 4 * Math.ceil(MAX_DOCUMENT_PAYLOAD_BYTES / 3);
const common = {
  documentId: catalogId,
  versionId: catalogId,
  contentBase64: z.string(),
};
const createPayload = z
  .strictObject({
    ...common,
    mode: z.literal("create"),
    title: catalogTitle.refine((title) => /[^ \t\n\r\v\f]/u.test(title)),
    folder: catalogFolder,
    workspaceScope: catalogWorkspaceScope,
    privileged: z.boolean(),
  })
  .refine(
    ({ privileged, workspaceScope }) =>
      !privileged || workspaceScope === "legal",
  );
const appendPayload = z
  .strictObject({
    ...common,
    mode: z.literal("append"),
    expectedVersionId: catalogId,
  })
  .refine(
    ({ expectedVersionId, versionId }) => expectedVersionId !== versionId,
  );
type UploadPayload =
  z.infer<typeof createPayload> | z.infer<typeof appendPayload>;

const uploadReceipt = vaultVersionReceiptSchema.extend({
  company_id: catalogReceiptId,
  document_id: catalogReceiptId,
  document_version_id: catalogReceiptId,
  created_by: catalogReceiptId,
  created_at: vaultVersionReceiptSchema.shape.created_at.refine((timestamp) =>
    /T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(timestamp),
  ),
});

const rpcFailureStatus = {
  inaccessible: 404,
  denied: 403,
  conflict: 409,
  malformed: 400,
  unavailable: 503,
} as const satisfies Record<VaultRpcError, number>;

const rejectedDocumentStatus = {
  invalid: 400,
  unsafe: 415,
  unsupported: 415,
  limit_exceeded: 413,
} as const;

function wrapCandidate(companyKeys: CompanyKeyWrapper, companyId: string) {
  const candidate = generateCompanyKey();
  try {
    return companyKeys.wrapCompanyKey(companyId, candidate);
  } finally {
    candidate.fill(0);
  }
}

export function createVaultUploadHandler(
  rpc: VaultServiceRpc,
  companyKeys: CompanyKeyWrapper,
  readAppendTarget: VaultAppendTargetReader,
): ReturnType<typeof defineVaultHandler> {
  const upload = async (
    payload: UploadPayload,
    identity: VaultIdentity,
    signal: AbortSignal,
  ): Promise<VaultResult> => {
    const { documentId, versionId, contentBase64 } = payload;
    const { companyId, userId } = identity;
    const scope = { companyId, userId };
    if (contentBase64.length > maxEncodedBytes) return { status: 413 };

    let original: Buffer | undefined = Buffer.from(contentBase64, "base64");
    try {
      if (original.length > MAX_DOCUMENT_PAYLOAD_BYTES) return { status: 413 };
      if (!original.length || original.toString("base64") !== contentBase64)
        return { status: 400 };

      let access: {
        workspaceScope: z.infer<typeof catalogWorkspaceScope>;
        privileged: boolean;
      };
      let versionNumber: number | null = 1;
      if (payload.mode === "append") {
        const target = await readAppendTarget(
          identity,
          documentId,
          payload.expectedVersionId,
          signal,
        );
        signal.throwIfAborted();
        if (target.status !== 200) return { status: target.status };
        access = target.access;
        versionNumber = target.access.nextVersionNumber;
      } else {
        access = payload;
      }

      const inspection = await inspectDocument(original, signal);
      signal.throwIfAborted();
      if (inspection.status !== "supported")
        return { status: rejectedDocumentStatus[inspection.status] };

      const accessArgs = {
        p_workspace_scope: access.workspaceScope,
        p_privileged: access.privileged,
      };
      const key = await rpc(
        scope,
        {
          procedure: "ensure_vault_company_key",
          args: {
            ...accessArgs,
            p_wrapped_key: wrapCandidate(companyKeys, companyId),
          },
        },
        wrappedCompanyKeySchema,
        signal,
      );
      signal.throwIfAborted();
      if (!key.ok)
        return {
          status:
            payload.mode === "append" && key.error === "denied"
              ? 404
              : rpcFailureStatus[key.error],
        };
      // The key RPC checks write authority for the document's scope.
      if (versionNumber === null) return { status: 409 };

      const digest = createHash("sha256").update(original).digest("hex");
      const companyKey = companyKeys.unwrapCompanyKey(companyId, key.data);
      let encryptedPayload;
      try {
        encryptedPayload = sealDocumentPayload(
          companyKey,
          { companyId, documentId, versionId, purpose: "original" },
          original,
        );
      } finally {
        companyKey.fill(0);
      }
      const versionArgs = {
        p_document_id: documentId,
        p_version_id: versionId,
        p_media_type: inspection.mediaType,
        p_size_bytes: original.length,
        p_content_sha256: digest,
        p_encrypted_payload: encryptedPayload,
      };
      original.fill(0);
      original = undefined;
      const result = await rpc(
        scope,
        payload.mode === "create"
          ? {
              procedure: "create_vault_document",
              args: {
                ...versionArgs,
                ...accessArgs,
                p_title: payload.title,
                p_folder: payload.folder,
              },
            }
          : {
              procedure: "append_vault_document_version",
              args: {
                ...versionArgs,
                p_expected_version_id: payload.expectedVersionId,
              },
            },
        uploadReceipt,
        signal,
      );
      signal.throwIfAborted();
      if (!result.ok) return { status: rpcFailureStatus[result.error] };
      const receipt = result.data;
      if (
        receipt.company_id !== companyId ||
        receipt.created_by !== userId ||
        receipt.document_id !== documentId ||
        receipt.document_version_id !== versionId ||
        receipt.version_number !== versionNumber ||
        receipt.media_type !== versionArgs.p_media_type ||
        receipt.size_bytes !== versionArgs.p_size_bytes
      )
        return { status: 503 };
      return { status: 200, body: receipt };
    } catch {
      return { status: 503 };
    } finally {
      original?.fill(0);
    }
  };
  const create = defineVaultHandler(createPayload, upload);
  const append = defineVaultHandler(appendPayload, upload);
  return (payload, identity, signal) =>
    (payload.mode === "append" ? append : create)(payload, identity, signal);
}
