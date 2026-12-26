import { loadMasterKey, type CompanyKeyWrapper } from "@opencharter/signing";
import { createEditMetadataHandler } from "./documents/catalog.ts";
import { createVaultDownloadHandler } from "./documents/download.ts";
import {
  createCommitOnlyVaultServiceRpc,
  createVaultServiceRpc,
  type VaultServiceRpc,
} from "./documents/service-rpc.ts";
import { createTermReviewHandlers } from "./documents/term-review.ts";
import { createVaultAppendTargetReader } from "./documents/upload-target.ts";
import { createVaultUploadHandler } from "./documents/upload.ts";
import { createVaultSearchHandler } from "./documents/vault-search.ts";
import { createSupabaseVaultAuthorizer } from "./vault-auth.ts";
import type { VaultRouteOptions } from "./vault.ts";

function createCitationRpc(env: NodeJS.ProcessEnv): VaultServiceRpc | null {
  const rpc = createCommitOnlyVaultServiceRpc(env, { agent: true });
  if (!rpc) return null;

  const usesHttps = /^https:/i.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  return (identity, input, schema, signal) => {
    // Match the protected session transport if TLS settings change mid-review.
    if (usesHttps && process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      return Promise.resolve({ ok: false, error: "unavailable" });
    return rpc(identity, input, schema, signal);
  };
}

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
  const currentOnlyRpc = createCitationRpc(process.env);
  const authorizeCurrentReview = currentOnlyRpc
    ? createSupabaseVaultAuthorizer(process.env, "agent")
    : null;
  const termReview = createTermReviewHandlers(rpc, companyKeys, {
    currentOnlyRpc,
  });
  return {
    authorize,
    authorizeCurrentReview,
    handlers: { ...handlers, ...termReview },
  };
}
