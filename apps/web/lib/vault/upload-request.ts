import type { WorkspaceScope } from "@opencharter/core";
import { vaultPath, type VaultFolder } from "./paths";
import { vaultUploadReceiptSchema } from "./upload-fields";

export type UploadIdentity = {
  expectedCompanyId: string;
  expectedUserId: string;
};

export type UploadSelection = { workspaceScope: WorkspaceScope } & (
  | {
      mode: "create";
      title: string;
      folder: VaultFolder;
      privileged: boolean;
    }
  | { mode: "append"; documentId: string; expectedVersionId: string }
);

export async function prepareVaultUpload(
  file: File,
  identity: UploadIdentity,
  selection: UploadSelection,
  signal: AbortSignal,
) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    signal.throwIfAborted();
    const documentId =
      selection.mode === "create" ? crypto.randomUUID() : selection.documentId;
    const versionId = crypto.randomUUID();
    const chunks: string[] = [];
    const chunkSize = 32 * 1024;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      chunks.push(
        String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)),
      );
    }
    const byteLength = bytes.length;
    const body = JSON.stringify({
      ...identity,
      ...selection,
      documentId,
      versionId,
      contentBase64: btoa(chunks.join("")),
    });
    const historyPath = vaultPath(selection.workspaceScope, { documentId });

    return {
      historyPath,
      async send(signal: AbortSignal) {
        const response = await fetch("/api/vault/upload", {
          method: "POST",
          credentials: "same-origin",
          mode: "same-origin",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.any([signal, AbortSignal.timeout(80_000)]),
        });
        if (response.status !== 200) {
          void response.body?.cancel().catch(() => {});
          return response.status;
        }
        const receipt = vaultUploadReceiptSchema.parse(await response.json());
        if (
          receipt.company_id !== identity.expectedCompanyId ||
          receipt.created_by !== identity.expectedUserId ||
          receipt.document_id !== documentId ||
          receipt.document_version_id !== versionId ||
          receipt.size_bytes !== byteLength
        )
          return 503;
        return 200;
      },
    };
  } finally {
    bytes.fill(0);
  }
}
