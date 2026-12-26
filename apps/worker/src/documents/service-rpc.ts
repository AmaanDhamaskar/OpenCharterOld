import { z } from "zod";
import type { VaultIdentity } from "../vault.ts";
import {
  catalogFolder,
  catalogId,
  catalogRevision,
  catalogTags,
  catalogTitle,
} from "./catalog-schema.ts";
import { reviewRpcInputs } from "./review-rpc-schema.ts";
import {
  createServiceRpcTransport,
  type ServiceRpcError,
} from "./service-rpc-transport.ts";

const jsonObject = z.custom<Readonly<Record<string, unknown>>>((value) => {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
});
const scopeArgs = z.strictObject({
  p_company_id: z.guid(),
  p_actor_id: z.guid(),
});
const accessArgs = {
  p_workspace_scope: z.string(),
  p_privileged: z.boolean(),
};
const versionIds = { p_document_id: z.string(), p_version_id: z.string() };
const versionArgs = {
  ...versionIds,
  p_media_type: z.string(),
  p_size_bytes: z.number().int(),
  p_content_sha256: z.string(),
  p_encrypted_payload: jsonObject,
};
const procedureInput = z.discriminatedUnion("procedure", [
  z.strictObject({
    procedure: z.literal("ensure_vault_company_key"),
    args: z.strictObject({ ...accessArgs, p_wrapped_key: jsonObject }),
  }),
  z.strictObject({
    procedure: z.literal("create_vault_document"),
    args: z.strictObject({
      ...versionArgs,
      ...accessArgs,
      p_title: z.string(),
      p_folder: z.string(),
    }),
  }),
  z.strictObject({
    procedure: z.literal("append_vault_document_version"),
    args: z.strictObject({ ...versionArgs, p_expected_version_id: z.string() }),
  }),
  z.strictObject({
    procedure: z.literal("read_vault_document_version"),
    args: z.strictObject({
      ...versionIds,
      p_purpose: z.enum(["view", "download"]),
    }),
  }),
  z.strictObject({
    procedure: z.literal("edit_vault_document_metadata"),
    args: z.strictObject({
      p_document_id: catalogId,
      p_expected_version_id: catalogId,
      p_expected_metadata_revision: catalogRevision,
      p_title: catalogTitle,
      p_folder: catalogFolder,
      p_tags: catalogTags,
    }),
  }),
  ...reviewRpcInputs,
]);

export type VaultRpcInput = z.input<typeof procedureInput>;
export type VaultRpcError = Exclude<ServiceRpcError, "serialization">;

type RpcFailure = { ok: false; error: VaultRpcError };
type StrictResultSchema<Shape extends z.ZodRawShape> = z.ZodObject<
  Shape,
  z.core.$strict
>;
export type VaultServiceRpc = <Shape extends z.ZodRawShape>(
  identity: Pick<VaultIdentity, "companyId" | "userId">,
  input: VaultRpcInput,
  resultSchema: StrictResultSchema<Shape>,
  signal: AbortSignal,
) => Promise<
  { ok: true; data: z.output<StrictResultSchema<Shape>> } | RpcFailure
>;

export function createCommitOnlyVaultServiceRpc(
  env: NodeJS.ProcessEnv = process.env,
  options?: { agent?: true },
): VaultServiceRpc | null {
  // The operator verifies the exact gateway used by the RPC transport.
  const gateway = env.AGENT_VAULT_COMMIT_ONLY_GATEWAY;
  if (!gateway || gateway !== env.NEXT_PUBLIC_SUPABASE_URL) return null;
  return createVaultServiceRpc(env, undefined, {
    ...options,
    checkTransactionPreference: true,
  });
}

export function createVaultServiceRpc(
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs?: number,
  options?: { checkTransactionPreference: boolean; agent?: true },
): VaultServiceRpc | null {
  const transport = createServiceRpcTransport(env, timeoutMs, options?.agent);
  if (!transport) return null;

  return async (identity, input, resultSchema, signal) => {
    const result = await transport(signal, () => {
      if (!(resultSchema instanceof z.ZodObject)) return null;
      const parsed = procedureInput.safeParse(input);
      const scope = scopeArgs.safeParse({
        p_company_id: identity.companyId,
        p_actor_id: identity.userId,
      });
      if (!parsed.success || !scope.success) return null;
      const { procedure, args } = parsed.data;
      return {
        procedure,
        args: { ...args, ...scope.data },
        decode: (value) => resultSchema.strict().safeParse(value),
        checkTransactionPreference:
          options?.checkTransactionPreference === true &&
          (procedure === "read_document_extraction_derivative" ||
            procedure === "read_document_term_decisions"),
      };
    });

    if (!result.ok)
      return {
        ok: false,
        error: result.error === "serialization" ? "unavailable" : result.error,
      };
    return result;
  };
}
