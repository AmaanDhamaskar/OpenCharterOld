// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  parseProviderResult,
  providerOperationSchema,
  type ProviderOperationRef,
  type ProviderResult,
  type SigningProvider,
} from "../provider.ts";

const scopeId = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const scopeSchema = z.strictObject({
  lane: z.literal("provider-effect"),
  companyId: scopeId,
  principalId: scopeId,
  accessId: scopeId,
});
const evidenceSchema = z.strictObject({
  scope: z.unknown(),
  receipt: z.unknown(),
});

/** Supplied by the private host after authentication. Access IDs bind one grant version. */
export type AuthenticatedProviderScope = Readonly<z.infer<typeof scopeSchema>>;

type Method = keyof SigningProvider;
type OperationFor<M extends Method> = Parameters<SigningProvider[M]>[0];
type ResultFor<M extends Method> = Awaited<ReturnType<SigningProvider[M]>>;
type Committed = Extract<ProviderResult, { state: "committed" }>;

type ScopedCommand<Operation extends ProviderOperationRef> = (
  scope: AuthenticatedProviderScope,
  operation: Operation,
) => Promise<unknown>;

/**
 * Fixed T88 commands. Effects independently resolve current decisions and exact persisted
 * inputs, fence the attempt and recover existing outcomes before any dispatch. The read
 * commands check current read access and never issue credentials, claim work or repeat effects.
 */
export type BuiltinSigningCommands = Readonly<{
  send: ScopedCommand<OperationFor<"deliver">>;
  share: ScopedCommand<OperationFor<"deliver">>;
  revoke: ScopedCommand<OperationFor<"revoke">>;
  finalize: ScopedCommand<OperationFor<"finalize">>;
  getStatus: ScopedCommand<ProviderOperationRef>;
  recoverReceipt: ScopedCommand<ProviderOperationRef>;
}>;

/**
 * An independent scoped read of committed local state. Check current access in that read
 * and resolve the full immutable identity of the operation. Return only { scope, receipt }
 * for matching evidence. A null receipt ID requests lookup by exact operation identity.
 */
export type ReadCommittedReceipt = (
  scope: AuthenticatedProviderScope,
  operation: ProviderOperationRef,
  receiptId: Committed["receiptId"] | null,
) => Promise<unknown>;

const unavailable = Object.freeze({ state: "unavailable", retry: "stop" });

function copyRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;

  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;

    const descriptors = Object.getOwnPropertyDescriptors(value);
    const copy: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (typeof key !== "string" || Object.hasOwn(Object.prototype, key)) {
        return null;
      }
      const descriptor = descriptors[key];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
        return null;
      }
      copy[key] = descriptor.value;
    }
    return copy;
  } catch {
    return null;
  }
}

function copyReply(value: unknown): unknown {
  const reply = copyRecord(value);
  if (reply && Object.hasOwn(reply, "operation")) {
    reply.operation = copyRecord(reply.operation);
  }
  return reply;
}

function reconcile(operation: ProviderOperationRef) {
  return { operation, state: "unknown", retry: "reconcile-first" } as const;
}

export function createBuiltinSigningProvider(
  configuredProvider: unknown,
  authenticatedScope: AuthenticatedProviderScope,
  commands: BuiltinSigningCommands,
  readCommittedReceipt: ReadCommittedReceipt,
): SigningProvider | null {
  if (configuredProvider !== "builtin") return null;

  const parsedScope = scopeSchema.safeParse(copyRecord(authenticatedScope));
  if (!parsedScope.success) return null;

  const scope = Object.freeze(parsedScope.data);
  const {
    send,
    share,
    revoke,
    finalize,
    getStatus,
    recoverReceipt: recover,
  } = commands;

  function resolveOperation(input: unknown): ProviderOperationRef | null {
    const parsed = providerOperationSchema.safeParse(copyRecord(input));
    if (!parsed.success || parsed.data.companyId !== scope.companyId) {
      return null;
    }

    return Object.freeze(parsed.data);
  }

  async function verifyReceipt(
    operation: ProviderOperationRef,
    receiptId: Committed["receiptId"] | null,
  ): Promise<boolean> {
    const evidence = evidenceSchema.safeParse(
      copyRecord(await readCommittedReceipt(scope, operation, receiptId)),
    );
    if (!evidence.success) return false;

    const binding = scopeSchema.safeParse(copyRecord(evidence.data.scope));
    if (
      !binding.success ||
      binding.data.companyId !== scope.companyId ||
      binding.data.principalId !== scope.principalId ||
      binding.data.accessId !== scope.accessId
    ) {
      return false;
    }

    const receipt = parseProviderResult(
      "recoverReceipt",
      operation,
      copyReply(evidence.data.receipt),
    );
    return (
      receipt?.state === "committed" &&
      (receiptId === null || receipt.receiptId === receiptId)
    );
  }

  async function run<M extends Method>(
    method: M,
    operation: OperationFor<M>,
    command: ScopedCommand<OperationFor<M>>,
    onUncertainty: () => ResultFor<M>,
  ): Promise<ResultFor<M>> {
    try {
      const result = parseProviderResult(
        method,
        operation,
        copyReply(await command(scope, operation)),
      );
      if (!result) return onUncertainty();

      if (result.state === "accepted" || result.state === "committed") {
        const receiptId =
          result.state === "committed" ? result.receiptId : null;
        if (!(await verifyReceipt(operation, receiptId))) {
          return onUncertainty();
        }
      }

      return result;
    } catch {
      return onUncertainty();
    }
  }

  return {
    async deliver(input) {
      const operation = resolveOperation(input);
      if (operation?.kind !== "send" && operation?.kind !== "share") {
        return unavailable;
      }

      const command = operation.kind === "send" ? send : share;
      return run("deliver", operation, command, () => reconcile(operation));
    },
    async getStatus(input) {
      const operation = resolveOperation(input);
      if (!operation) return unavailable;
      return run("getStatus", operation, getStatus, () => unavailable);
    },
    async revoke(input) {
      const operation = resolveOperation(input);
      if (operation?.kind !== "revoke") return unavailable;
      return run("revoke", operation, revoke, () => reconcile(operation));
    },
    async finalize(input) {
      const operation = resolveOperation(input);
      if (operation?.kind !== "finalize") return unavailable;
      return run("finalize", operation, finalize, () => reconcile(operation));
    },
    async recoverReceipt(input) {
      const operation = resolveOperation(input);
      if (!operation) return unavailable;
      return run("recoverReceipt", operation, recover, () => unavailable);
    },
  };
}
