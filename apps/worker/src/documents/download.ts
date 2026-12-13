import { createHash } from "node:crypto";
import {
  openDocumentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { z } from "zod";
import { defineVaultHandler } from "../vault.ts";
import { vaultVersionReadReceiptSchema } from "./download-receipts.ts";
import type { VaultRpcError, VaultServiceRpc } from "./service-rpc.ts";

const downloadPayload = z.strictObject({
  documentId: z.guid().toLowerCase(),
  versionId: z.guid().toLowerCase(),
});

const rpcFailureStatus = {
  inaccessible: 404,
  denied: 403,
  conflict: 409,
  malformed: 400,
  unavailable: 503,
} as const satisfies Record<VaultRpcError, number>;

export function createVaultDownloadHandler(
  rpc: VaultServiceRpc,
  companyKeys: Pick<CompanyKeyWrapper, "unwrapCompanyKey">,
) {
  return defineVaultHandler(
    downloadPayload,
    async ({ documentId, versionId }, { companyId, userId }, signal) => {
      let companyKey: Buffer | undefined;
      let original: Buffer | undefined;
      let verified = false;
      try {
        const result = await rpc(
          { companyId, userId },
          {
            procedure: "read_vault_document_version",
            args: {
              p_document_id: documentId,
              p_version_id: versionId,
              p_purpose: "download",
            },
          },
          vaultVersionReadReceiptSchema,
          signal,
        );
        signal.throwIfAborted();
        if (!result.ok) return { status: rpcFailureStatus[result.error] };

        const receipt = result.data;
        if (
          receipt.company_id !== companyId ||
          receipt.document_id !== documentId ||
          receipt.document_version_id !== versionId
        )
          return { status: 503 };

        companyKey = companyKeys.unwrapCompanyKey(
          companyId,
          receipt.wrapped_key,
        );
        original = openDocumentPayload(
          companyKey,
          { companyId, documentId, versionId, purpose: "original" },
          receipt.encrypted_payload,
        );
        if (
          original.byteLength !== receipt.size_bytes ||
          createHash("sha256").update(original).digest("hex") !==
            receipt.content_sha256
        )
          return { status: 503 };

        signal.throwIfAborted();
        verified = true;
        return { status: 200, body: original };
      } catch {
        return { status: 503 };
      } finally {
        companyKey?.fill(0);
        if (!verified) original?.fill(0);
      }
    },
  );
}
