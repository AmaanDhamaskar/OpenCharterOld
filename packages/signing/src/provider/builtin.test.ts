// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import {
  providerOperationSchema,
  type ProviderOperationRef,
} from "../provider.ts";
import {
  createBuiltinSigningProvider,
  type AuthenticatedProviderScope,
} from "./builtin.ts";

const id = (n: number) =>
  `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const companyId = id(1);
const unavailable = { state: "unavailable", retry: "stop" };

function reference<Kind extends ProviderOperationRef["kind"]>(
  kind: Kind,
  n: number,
) {
  const parsed = providerOperationSchema.parse({
    kind,
    companyId,
    operationId: id(n),
  });
  return { ...parsed, kind };
}

function unknown(operation: ProviderOperationRef) {
  return { operation, state: "unknown", retry: "reconcile-first" };
}

function fixture() {
  const scope: AuthenticatedProviderScope = {
    lane: "provider-effect",
    companyId,
    principalId: id(2),
    accessId: id(3),
  };
  const send = reference("send", 10);
  const share = reference("share", 11);
  const revoke = reference("revoke", 12);
  const finalize = reference("finalize", 13);
  const operations = [send, share, revoke, finalize];
  const decisions = new Map(operations.map((ref) => [ref.operationId, 1]));
  const requiredSlots = ["first", "second"];
  const signatures = new Set<string>();
  const dispatches: ProviderOperationRef["kind"][] = [];
  const store = {
    readAccess: { ...scope },
    recipientRevoked: false,
    loseRelayReply: false,
    loseFinalizeReply: false,
    publishedSlots: [] as string[],
  };
  const attempts = new Set<string>();
  const receipts = new Map<string, ReturnType<typeof commit>>();

  function commit(operation: ProviderOperationRef, receiptId: string) {
    return { operation, receiptId, state: "committed", retry: "recover-only" };
  }

  function find(
    binding: AuthenticatedProviderScope,
    operation: ProviderOperationRef,
  ) {
    const access = store.readAccess;
    if (
      binding.lane !== access.lane ||
      binding.companyId !== access.companyId ||
      binding.principalId !== access.principalId ||
      binding.accessId !== access.accessId
    ) {
      return;
    }
    return operations.find(
      (ref) =>
        ref.companyId === operation.companyId &&
        ref.operationId === operation.operationId &&
        ref.kind === operation.kind,
    );
  }

  function execute(
    binding: AuthenticatedProviderScope,
    operation: ProviderOperationRef,
  ) {
    const recorded = find(binding, operation);
    if (!recorded || decisions.get(recorded.operationId) !== 1) {
      return unavailable;
    }

    if (store.recipientRevoked && recorded.kind === "send") return unavailable;
    const existing = receipts.get(recorded.operationId);
    if (existing) return existing;
    if (attempts.has(recorded.operationId)) return unknown(recorded);
    if (
      recorded.kind === "finalize" &&
      !requiredSlots.every((slot) => signatures.has(slot))
    ) {
      return unavailable;
    }

    attempts.add(recorded.operationId);
    dispatches.push(recorded.kind);
    if (recorded.kind === "send" && store.loseRelayReply) {
      return unknown(recorded);
    }
    if (recorded.kind === "revoke") store.recipientRevoked = true;
    if (recorded.kind === "finalize") {
      store.publishedSlots = [...requiredSlots];
    }
    const receipt = commit(recorded, id(100 + receipts.size));
    receipts.set(recorded.operationId, receipt);
    if (recorded.kind === "finalize" && store.loseFinalizeReply) {
      throw new Error("Synthetic response loss after commit");
    }
    if (recorded.kind === "send" || recorded.kind === "share") {
      return { operation: recorded, state: "accepted", retry: "lookup-only" };
    }
    return receipt;
  }

  async function recover(
    binding: AuthenticatedProviderScope,
    operation: ProviderOperationRef,
  ) {
    const recorded = find(binding, operation);
    return (recorded && receipts.get(recorded.operationId)) ?? unavailable;
  }

  async function effect(
    binding: AuthenticatedProviderScope,
    operation: ProviderOperationRef,
  ): Promise<unknown> {
    return execute(binding, operation);
  }

  const commands = {
    send: vi.fn(effect),
    share: vi.fn(effect),
    revoke: vi.fn(effect),
    finalize: vi.fn(effect),
    getStatus: vi.fn(
      async (
        binding: AuthenticatedProviderScope,
        operation: ProviderOperationRef,
      ) => {
        const recorded = find(binding, operation);
        if (!recorded) return unavailable;
        return (
          receipts.get(recorded.operationId) ??
          (attempts.has(recorded.operationId) ? unknown(recorded) : unavailable)
        );
      },
    ),
    recoverReceipt: vi.fn(recover),
  };
  const verify = vi.fn(
    async (
      binding: AuthenticatedProviderScope,
      operation: ProviderOperationRef,
      receiptId: string | null,
    ): Promise<unknown> => {
      const recorded = find(binding, operation);
      const receipt = recorded && receipts.get(recorded.operationId);
      if (!receipt || (receiptId !== null && receipt.receiptId !== receiptId)) {
        return null;
      }
      return { scope: { ...store.readAccess }, receipt };
    },
  );

  function bind(binding = scope) {
    const provider = createBuiltinSigningProvider(
      "builtin",
      binding,
      commands,
      verify,
    );
    if (!provider) throw new Error("Invalid synthetic signing setup");
    return provider;
  }

  return {
    bind,
    commands,
    decisions,
    dispatches,
    finalize,
    receipts,
    revoke,
    scope,
    send,
    share,
    signatures,
    store,
    verify,
  };
}

describe("built-in signing provider", () => {
  it.each([undefined, null, "external", { name: "builtin" }])(
    "refuses unapproved configuration before accessing private bindings (%j)",
    (selection) => {
      const { commands, scope, verify } = fixture();
      const inspect = vi.fn(() => {
        throw new Error("Private binding was inspected");
      });
      expect(
        createBuiltinSigningProvider(
          selection,
          new Proxy(scope, { getPrototypeOf: inspect }),
          new Proxy(commands, { get: inspect }),
          verify,
        ),
      ).toBeNull();
      expect(inspect).not.toHaveBeenCalled();
      expect(verify).not.toHaveBeenCalled();
    },
  );

  it("rejects a crossed tenant, wrong kind, and non-data fields before routing", async () => {
    const { bind, commands, dispatches, send, share, verify } = fixture();
    const provider = bind();
    const getter = vi.fn(() => send.kind);
    const crossed = { ...send, companyId: id(8) };
    const withGetter = {
      ...send,
      get kind() {
        return getter();
      },
    };
    const withHidden = Object.defineProperty({ ...send }, "approval", {
      value: true,
    });
    const withRecipient = { ...send, recipient: "fixture" };
    const withSymbol = { ...send, [Symbol("approval")]: true };

    expect(await provider.deliver(crossed)).toEqual(unavailable);
    expect(await provider.deliver(withRecipient)).toEqual(unavailable);
    expect(await provider.getStatus(withGetter)).toEqual(unavailable);
    expect(await provider.getStatus(withHidden)).toEqual(unavailable);
    expect(await provider.getStatus(withSymbol)).toEqual(unavailable);
    expect(await provider.recoverReceipt(crossed)).toEqual(unavailable);
    expect(await provider.revoke(send as never)).toEqual(unavailable);
    expect(await provider.finalize(share as never)).toEqual(unavailable);
    expect(getter).not.toHaveBeenCalled();
    for (const command of Object.values(commands)) {
      expect(command).not.toHaveBeenCalled();
    }
    expect(verify).not.toHaveBeenCalled();
    expect(dispatches).toEqual([]);
  });

  it("chooses the persisted send or share command and verifies both handoffs", async () => {
    const f = fixture();
    const provider = f.bind();

    for (const ref of [f.send, f.share]) {
      expect(await provider.deliver(ref)).toEqual({
        operation: ref,
        state: "accepted",
        retry: "lookup-only",
      });
      const receipt = f.receipts.get(ref.operationId);
      expect(await provider.getStatus(ref)).toEqual(receipt);
      expect(await provider.recoverReceipt(ref)).toEqual(receipt);
      expect(f.verify).toHaveBeenCalledWith(f.scope, ref, null);
      expect(f.verify).toHaveBeenCalledWith(f.scope, ref, receipt?.receiptId);
    }
    expect(f.commands.send).toHaveBeenCalledExactlyOnceWith(f.scope, f.send);
    expect(f.commands.share).toHaveBeenCalledExactlyOnceWith(f.scope, f.share);
    expect(f.commands.getStatus).toHaveBeenCalledTimes(2);
    expect(f.commands.recoverReceipt).toHaveBeenCalledTimes(2);
    expect(f.commands.revoke).not.toHaveBeenCalled();
    expect(f.commands.finalize).not.toHaveBeenCalled();
    expect(f.dispatches).toEqual(["send", "share"]);
  });

  it("keeps an uncertain handoff pending through read-only lookup and explicit replay", async () => {
    const f = fixture();
    f.store.loseRelayReply = true;
    const provider = f.bind();

    const results = await Promise.all([
      provider.deliver(f.send),
      provider.deliver(f.send),
    ]);
    expect(results).toEqual([unknown(f.send), unknown(f.send)]);
    expect(await provider.getStatus(f.send)).toEqual(unknown(f.send));
    expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    expect(f.commands.send).toHaveBeenCalledTimes(2);
    expect(f.commands.share).not.toHaveBeenCalled();
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.dispatches).toEqual(["send"]);
  });

  it("requires current decisions for revocation and preserves historical receipts", async () => {
    const f = fixture();
    const provider = f.bind();
    expect(
      await f.bind({ ...f.scope, principalId: id(8) }).deliver(f.send),
    ).toEqual(unavailable);
    f.decisions.delete(f.revoke.operationId);
    expect(await provider.revoke(f.revoke)).toEqual(unavailable);
    expect(f.store.recipientRevoked).toBe(false);

    await provider.deliver(f.send);
    f.decisions.set(f.revoke.operationId, 1);
    expect(await provider.revoke(f.revoke)).toMatchObject({
      state: "committed",
    });
    expect(f.store.recipientRevoked).toBe(true);
    expect(await provider.deliver(f.send)).toEqual(unavailable);

    f.decisions.set(f.revoke.operationId, 2);
    expect(await provider.revoke(f.revoke)).toEqual(unavailable);
    expect(await provider.recoverReceipt(f.send)).toMatchObject({
      state: "committed",
    });
    f.store.readAccess.accessId = id(9);
    expect(await provider.getStatus(f.send)).toEqual(unavailable);
    expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    expect(f.dispatches).toEqual(["send", "revoke"]);
  });

  it("commits the full confirmed set once and recovers after response loss", async () => {
    const f = fixture();
    const provider = f.bind();
    f.signatures.add("first");
    expect(await provider.finalize(f.finalize)).toEqual(unavailable);
    expect(f.store.publishedSlots).toEqual([]);
    expect(f.receipts.size).toBe(0);

    f.signatures.add("second");
    f.decisions.set(f.finalize.operationId, 2);
    expect(await provider.finalize(f.finalize)).toEqual(unavailable);
    f.decisions.set(f.finalize.operationId, 1);
    f.store.loseFinalizeReply = true;
    expect(await provider.finalize(f.finalize)).toEqual(unknown(f.finalize));
    expect(f.store.publishedSlots).toEqual(["first", "second"]);
    const committed = f.receipts.get(f.finalize.operationId);
    expect(await provider.recoverReceipt(f.finalize)).toEqual(committed);
    expect(await provider.getStatus(f.finalize)).toEqual(committed);
    expect(f.commands.finalize).toHaveBeenCalledTimes(3);
    expect(f.receipts.size).toBe(1);
    expect(f.dispatches).toEqual(["finalize"]);
  });

  it("holds a snapshot of the operation and of the authenticated binding", async () => {
    const f = fixture();
    const mutableScope = { ...f.scope };
    const mutableInput = { ...f.send };
    const execute = f.commands.send.getMockImplementation();
    if (!execute) throw new Error("Invalid synthetic handler");
    f.commands.send.mockImplementationOnce(async (binding, operation) => {
      await Promise.resolve();
      expect(Reflect.set(operation, "kind", "share")).toBe(false);
      expect(binding).toEqual(f.scope);
      return execute(binding, operation);
    });
    const provider = f.bind(mutableScope);
    const execution = provider.deliver(mutableInput);
    mutableScope.companyId = id(8);
    mutableInput.operationId = f.share.operationId;

    expect(await execution).toMatchObject({
      operation: f.send,
      state: "accepted",
    });
    expect(f.verify).toHaveBeenCalledExactlyOnceWith(f.scope, f.send, null);
    expect(f.dispatches).toEqual(["send"]);
  });

  it("withholds any success when independent receipt evidence is absent", async () => {
    const f = fixture();
    const provider = f.bind();
    f.verify.mockResolvedValueOnce(null);
    expect(await provider.deliver(f.send)).toEqual(unknown(f.send));
    f.verify.mockResolvedValueOnce(null);
    expect(await provider.getStatus(f.send)).toEqual(unavailable);
    f.verify.mockResolvedValueOnce(null);
    expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    expect(f.dispatches).toEqual(["send"]);
  });

  it("binds every receipt to its exact ID, operation, principal and live access version", async () => {
    const f = fixture();
    const provider = f.bind();
    await provider.deliver(f.send);
    const receipt = f.receipts.get(f.send.operationId);
    if (!receipt) throw new Error("Missing synthetic receipt");

    const evidence = { scope: f.scope, receipt };
    const mismatches = [
      { ...evidence, receipt: { ...receipt, receiptId: id(99) } },
      { ...evidence, receipt: { ...receipt, operation: f.share } },
      {
        ...evidence,
        receipt: { ...receipt, operation: { ...f.send, kind: "share" } },
      },
      {
        ...evidence,
        receipt: { ...receipt, operation: { ...f.send, companyId: id(8) } },
      },
      { ...evidence, scope: { ...f.scope, principalId: id(8) } },
      { ...evidence, scope: { ...f.scope, accessId: id(8) } },
      { ...evidence, scope: { ...f.scope, companyId: id(8) } },
    ];
    for (const mismatch of mismatches) {
      f.verify.mockResolvedValueOnce(mismatch);
      expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    }

    const verify = f.verify.getMockImplementation();
    if (!verify) throw new Error("Invalid synthetic receipt reader");
    f.verify.mockImplementationOnce(async (...args) => {
      f.store.readAccess.accessId = id(8);
      return verify(...args);
    });
    expect(await provider.getStatus(f.send)).toEqual(unavailable);
    expect(f.dispatches).toEqual(["send"]);
  });

  it("redacts invalid or failed replies and never retries a command internally", async () => {
    const f = fixture();
    const provider = f.bind();
    const execute = f.commands.send.getMockImplementation();
    if (!execute) throw new Error("Invalid synthetic handler");
    f.commands.send.mockImplementationOnce(async (binding, operation) => {
      await execute(binding, operation);
      return {
        operation,
        state: "accepted",
        retry: "lookup-only",
        privateDetail: "synthetic private detail",
      };
    });
    expect(await provider.deliver(f.send)).toEqual(unknown(f.send));
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.commands.send).toHaveBeenCalledTimes(1);

    f.commands.share.mockResolvedValueOnce({
      operation: f.send,
      state: "accepted",
      retry: "lookup-only",
    });
    expect(await provider.deliver(f.share)).toEqual(unknown(f.share));
    f.commands.revoke.mockResolvedValueOnce({
      operation: f.revoke,
      state: "accepted",
      retry: "lookup-only",
    });
    expect(await provider.revoke(f.revoke)).toEqual(unknown(f.revoke));
    f.commands.recoverReceipt.mockResolvedValueOnce(unknown(f.send));
    expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    f.commands.getStatus.mockRejectedValueOnce(new Error("Synthetic detail"));
    expect(await provider.getStatus(f.send)).toEqual(unavailable);

    f.verify.mockRejectedValueOnce(new Error("Synthetic private detail"));
    expect(await provider.recoverReceipt(f.send)).toEqual(unavailable);
    expect(await provider.recoverReceipt(f.send)).toEqual(
      f.receipts.get(f.send.operationId),
    );
    expect(f.commands.send).toHaveBeenCalledTimes(1);
    expect(f.dispatches).toEqual(["send"]);
  });
});
