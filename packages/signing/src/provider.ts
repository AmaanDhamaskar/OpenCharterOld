// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const idSchema = z.string().length(36).regex(uuidPattern);
const operationScopeSchema = z.strictObject({
  companyId: idSchema,
  operationId: idSchema.brand<"SigningProviderOperationId">(),
});

const deliveryOperationSchema = operationScopeSchema.extend({
  kind: z.enum(["send", "share"]),
});
const revocationOperationSchema = operationScopeSchema.extend({
  kind: z.literal("revoke"),
});
const finalizationOperationSchema = operationScopeSchema.extend({
  kind: z.literal("finalize"),
});

export const providerOperationSchema = z.union([
  deliveryOperationSchema,
  revocationOperationSchema,
  finalizationOperationSchema,
]);

export type ProviderOperationRef = Readonly<
  z.infer<typeof providerOperationSchema>
>;

const pendingResultSchema = z.strictObject({
  operation: providerOperationSchema,
});
const receiptResults = [
  z.strictObject({
    operation: providerOperationSchema,
    state: z.literal("committed"),
    retry: z.literal("recover-only"),
    receiptId: idSchema.brand<"SigningProviderReceiptId">(),
  }),
  z.strictObject({
    state: z.literal("unavailable"),
    retry: z.literal("stop"),
  }),
] as const;
const effectResults = [
  pendingResultSchema.extend({
    state: z.literal("attempted"),
    retry: z.literal("lookup-only"),
  }),
  pendingResultSchema.extend({
    state: z.literal("unknown"),
    retry: z.literal("reconcile-first"),
  }),
  ...receiptResults,
] as const;

const receiptResultSchema = z.discriminatedUnion("state", receiptResults);
const effectResultSchema = z.discriminatedUnion("state", effectResults);
const providerResultSchema = z.discriminatedUnion("state", [
  z.strictObject({
    operation: deliveryOperationSchema,
    state: z.literal("accepted"),
    retry: z.literal("lookup-only"),
  }),
  ...effectResults,
]);

export type ProviderResult = z.infer<typeof providerResultSchema>;
type EffectResult = z.infer<typeof effectResultSchema>;
type ReceiptResult = z.infer<typeof receiptResultSchema>;

/**
 * Internal adapter for recorded operations. Each call resolves the exact operation under the
 * authenticated service scope. Each effect, including a retry, rechecks the stored approval,
 * live authority and eligibility at the effect boundary. References and results confer no
 * authority. The local service owns guest consent, signatures, evidence and linked decisions.
 */
export interface SigningProvider {
  /** Hand off one recipient's approved send or share. Reconcile an ambiguous attempt first. */
  deliver(
    operation: Readonly<z.infer<typeof deliveryOperationSchema>>,
  ): Promise<ProviderResult>;

  /** Read the exact operation under current access without repeating its effect. */
  getStatus(operation: ProviderOperationRef): Promise<ProviderResult>;

  /** Apply the separately approved revocation once and stop outstanding access. */
  revoke(
    operation: Readonly<z.infer<typeof revocationOperationSchema>>,
  ): Promise<EffectResult>;

  /** Finalize only the reviewed set backed by the required local confirmations. */
  finalize(
    operation: Readonly<z.infer<typeof finalizationOperationSchema>>,
  ): Promise<EffectResult>;

  /** Read an already committed local receipt under current access, without retrying the effect. */
  recoverReceipt(operation: ProviderOperationRef): Promise<ReceiptResult>;
}

type ProviderMethod = keyof SigningProvider;
type MethodResult<Method extends ProviderMethod> = Awaited<
  ReturnType<SigningProvider[Method]>
>;

const resultSchemas: {
  [Method in ProviderMethod]: z.ZodType<MethodResult<Method>>;
} = {
  deliver: providerResultSchema,
  getStatus: providerResultSchema,
  revoke: effectResultSchema,
  finalize: effectResultSchema,
  recoverReceipt: receiptResultSchema,
};

/**
 * Validate a response for the invoked method and bind it to the requested operation.
 * A committed result carries a receipt reference to resolve in the trusted store.
 */
export function parseProviderResult<Method extends ProviderMethod>(
  method: Method,
  operation: Parameters<SigningProvider[Method]>[0],
  input: unknown,
): MethodResult<Method> | null {
  const parsed = resultSchemas[method].safeParse(input);
  if (!parsed.success) return null;

  const result = parsed.data;
  if (result.state === "unavailable") return result;

  const reported = result.operation;
  if (
    reported.companyId !== operation.companyId ||
    reported.operationId !== operation.operationId ||
    reported.kind !== operation.kind
  ) {
    return null;
  }

  return result;
}
