import { loadMasterKey, type CompanyKeyWrapper } from "@opencharter/signing";
import { createEditMetadataHandler } from "./documents/catalog.ts";
import { createVaultDownloadHandler } from "./documents/download.ts";
import {
  createCommitOnlyVaultServiceRpc,
  createVaultServiceRpc,
} from "./documents/service-rpc.ts";
import { createTermReviewHandlers } from "./documents/term-review.ts";
import { createVaultAppendTargetReader } from "./documents/upload-target.ts";
import { createVaultUploadHandler } from "./documents/upload.ts";
import { createVaultSearchHandler } from "./documents/vault-search.ts";
import { createSupabaseVaultAuthorizer } from "./vault-auth.ts";
import type { VaultRouteOptions } from "./vault.ts";

export function createWorkerVaultOptions(
  companyKeys?: CompanyKeyWrapper,
): VaultRouteOptions {
  const authorize = createSupabaseVaultAuthorizer(process.env);
  const rpc = createVaultServiceRpc();
  if (!authorize || !rpc) return { authorize };

  const handlers: NonNullable<VaultRouteOptions["handlers"]> = {
    editMetadata: createEditMetadataHandler(rpc),
  };
  try {
    companyKeys ??= loadMasterKey();
  } catch {
    return { authorize, handlers };
  }

  handlers.download = createVaultDownloadHandler(rpc, companyKeys);
  handlers.search = createVaultSearchHandler(rpc, companyKeys);
  const readAppendTarget = createVaultAppendTargetReader(process.env);
  if (readAppendTarget)
    handlers.upload = createVaultUploadHandler(
      rpc,
      companyKeys,
      readAppendTarget,
    );
  const termReview = createTermReviewHandlers(rpc, companyKeys, {
    currentOnlyRpc: createCommitOnlyVaultServiceRpc(),
  });
  return { authorize, handlers: { ...handlers, ...termReview } };
}
