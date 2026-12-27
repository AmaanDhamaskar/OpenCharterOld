// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  parseProviderResult,
  providerOperationSchema,
  type ProviderOperationRef,
  type ProviderResult,
  type SigningProvider,
} from "./provider.ts";

function id(number: number): string {
  return "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
}

const companyId = id(1);
const unavailable = { state: "unavailable", retry: "stop" } as const;

function operation<Kind extends ProviderOperationRef["kind"]>(
  kind: Kind,
  number: number,
) {
  const ref = providerOperationSchema.parse({
    companyId,
    kind,
    operationId: id(number),
  });
  return { ...ref, kind };
}

function scenario(
  routing: "serial" | "parallel" | "secure-send",
  implementation: "built-in" | "external" = "built-in",
) {
  const purpose = routing === "secure-send" ? "share" : "send";
  const deliveries = [operation(purpose, 2), operation(purpose, 3)] as const;
  const revocation = operation("revoke", 4);
  const finalization = operation("finalize", 5);
  const operations = [...deliveries, revocation, finalization];
  const observations = new Map<string, ProviderResult>();
  const receipts = new Map<
    string,
    Extract<ProviderResult, { state: "committed" }>
  >();
  const confirmations = new Set<string>();
  const revocationDecisions = new Set<string>();
  const handoff: { state: "attempted" | "accepted" | "unknown" } = {
    state: "accepted",
  };
  let approved = true;
  let authority = true;
  let revoked = false;
  let deliveriesAttempted = 0;

  function resolve(ref: ProviderOperationRef) {
    if (implementation !== "built-in" || !authority) return undefined;
    return operations.find(
      (row) =>
        row.companyId === ref.companyId &&
        row.operationId === ref.operationId &&
        row.kind === ref.kind,
    );
  }

  function commit(ref: ProviderOperationRef) {
    const existing = receipts.get(ref.operationId);
    if (existing) return existing;
    const result = parseProviderResult("recoverReceipt", ref, {
      operation: ref,
      state: "committed",
      retry: "recover-only",
      receiptId: id(100 + receipts.size),
    });
    if (result?.state !== "committed") {
      throw new Error("Invalid fixture receipt");
    }
    receipts.set(ref.operationId, result);
    return result;
  }

  function commitHandoff(ref: (typeof deliveries)[number]) {
    const observation = observations.get(ref.operationId);
    if (
      !resolve(ref) ||
      !approved ||
      revoked ||
      observation?.state !== "accepted"
    ) {
      return unavailable;
    }
    return commit(ref);
  }

  function confirmSignature(ref: (typeof deliveries)[number]): boolean {
    if (!resolve(ref) || !approved || revoked || ref.kind !== "send") {
      return false;
    }
    if (!receipts.has(ref.operationId)) return false;
    confirmations.add(ref.operationId);
    return true;
  }

  const provider: SigningProvider = {
    async deliver(ref) {
      if (!resolve(ref) || !approved || revoked) return unavailable;
      if (
        routing === "serial" &&
        ref.operationId === deliveries[1].operationId &&
        !confirmations.has(deliveries[0].operationId)
      ) {
        return unavailable;
      }

      const existing =
        receipts.get(ref.operationId) ?? observations.get(ref.operationId);
      if (existing) return existing;
      deliveriesAttempted++;
      const result = parseProviderResult("deliver", ref, {
        operation: ref,
        state: handoff.state,
        retry: handoff.state === "unknown" ? "reconcile-first" : "lookup-only",
      });
      if (!result) throw new Error("Invalid fixture handoff");
      observations.set(ref.operationId, result);
      return result;
    },
    async getStatus(ref) {
      if (!resolve(ref)) return unavailable;
      return (
        receipts.get(ref.operationId) ??
        observations.get(ref.operationId) ??
        unavailable
      );
    },
    async revoke(ref) {
      const operation = resolve(ref);
      if (!operation || !revocationDecisions.has(operation.operationId)) {
        return unavailable;
      }
      const result = commit(ref);
      revoked = true;
      return result;
    },
    async finalize(ref) {
      if (!resolve(ref) || !approved || revoked || routing === "secure-send") {
        return unavailable;
      }
      if (!deliveries.every((ref) => confirmations.has(ref.operationId))) {
        return unavailable;
      }
      return commit(ref);
    },
    async recoverReceipt(ref) {
      if (!resolve(ref)) return unavailable;
      return receipts.get(ref.operationId) ?? unavailable;
    },
  };

  return {
    provider,
    deliveries,
    revocation,
    finalization,
    handoff,
    commitHandoff,
    confirmSignature,
    attempts: () => deliveriesAttempted,
    approveRevocation: () => {
      revocationDecisions.add(revocation.operationId);
    },
    withdrawRevocationApproval: () => {
      revocationDecisions.delete(revocation.operationId);
    },
    withdrawApproval: () => {
      approved = false;
    },
    removeAuthority: () => {
      authority = false;
    },
  };
}

describe("signing provider boundary", () => {
  it("waits for the preceding local signature in serial routing", async () => {
    const fixture = scenario("serial");
    const { provider, finalization, deliveries } = fixture;
    const [first, second] = deliveries;

    expect(await provider.deliver(second)).toEqual(unavailable);
    expect(await provider.deliver(first)).toMatchObject({ state: "accepted" });
    expect(fixture.confirmSignature(first)).toBe(false);
    expect(await provider.recoverReceipt(first)).toEqual(unavailable);
    expect(fixture.commitHandoff(first)).toMatchObject({ state: "committed" });
    expect(await provider.deliver(second)).toEqual(unavailable);
    expect(fixture.confirmSignature(first)).toBe(true);
    expect(await provider.deliver(second)).toMatchObject({ state: "accepted" });
    expect(fixture.commitHandoff(second)).toMatchObject({ state: "committed" });
    expect(await provider.finalize(finalization)).toEqual(unavailable);
    expect(fixture.confirmSignature(second)).toBe(true);
    expect(await provider.finalize(finalization)).toMatchObject({
      state: "committed",
    });
  });

  it("deduplicates parallel effects and recovers their receipts", async () => {
    const fixture = scenario("parallel");
    const { provider, finalization, deliveries } = fixture;
    const [first, second] = deliveries;

    const handoffs = await Promise.all([
      provider.deliver(first),
      provider.deliver(second),
      provider.deliver(first),
    ]);
    expect(handoffs.map((result) => result.state)).toEqual([
      "accepted",
      "accepted",
      "accepted",
    ]);
    expect(fixture.attempts()).toBe(2);
    const firstReceipt = fixture.commitHandoff(first);
    expect(await provider.recoverReceipt(first)).toEqual(firstReceipt);
    expect(await provider.recoverReceipt(second)).toEqual(unavailable);
    expect(await provider.deliver(first)).toEqual(firstReceipt);
    expect(fixture.attempts()).toBe(2);

    fixture.commitHandoff(second);
    expect(fixture.confirmSignature(second)).toBe(true);
    expect(await provider.finalize(finalization)).toEqual(unavailable);
    expect(fixture.confirmSignature(first)).toBe(true);
    const completions = await Promise.all([
      provider.finalize(finalization),
      provider.finalize(finalization),
    ]);
    expect(completions[0]).toMatchObject({ state: "committed" });
    expect(completions[1]).toEqual(completions[0]);
    expect(await provider.recoverReceipt(finalization)).toEqual(completions[0]);
  });

  it("keeps secure-send assignments viewer-only", async () => {
    const fixture = scenario("secure-send");
    const { provider, finalization, deliveries } = fixture;
    const [viewer] = deliveries;

    expect(await provider.deliver(viewer)).toMatchObject({
      state: "accepted",
      operation: { kind: "share" },
    });
    expect(fixture.commitHandoff(viewer)).toMatchObject({ state: "committed" });
    expect(fixture.confirmSignature(viewer)).toBe(false);
    expect(await provider.finalize(finalization)).toEqual(unavailable);
  });

  it("keeps attempted and unknown handoffs pending on replay", async () => {
    const statuses = [
      ["attempted", "lookup-only"],
      ["unknown", "reconcile-first"],
    ] as const;
    for (const [state, retry] of statuses) {
      const fixture = scenario("parallel");
      const { provider, deliveries } = fixture;
      const [first] = deliveries;
      fixture.handoff.state = state;

      const result = await provider.deliver(first);
      expect(parseProviderResult("deliver", first, result)).toEqual({
        operation: first,
        state,
        retry,
      });
      expect(await provider.getStatus(first)).toEqual(result);
      expect(await provider.recoverReceipt(first)).toEqual(unavailable);
      expect(fixture.commitHandoff(first)).toEqual(unavailable);
      expect(await provider.deliver(first)).toEqual(result);
      expect(fixture.attempts()).toBe(1);
    }
  });

  it("rechecks revocation and authority on replay", async () => {
    const fixture = scenario("parallel");
    const { provider, revocation, finalization, deliveries } = fixture;
    const [first, second] = deliveries;

    await provider.deliver(first);
    const deliveryReceipt = fixture.commitHandoff(first);
    fixture.approveRevocation();
    const revoked = await provider.revoke(revocation);
    expect(revoked).toMatchObject({ state: "committed" });
    expect(await provider.revoke(revocation)).toEqual(revoked);
    expect(await provider.deliver(first)).toEqual(unavailable);
    expect(await provider.deliver(second)).toEqual(unavailable);
    expect(await provider.finalize(finalization)).toEqual(unavailable);
    expect(await provider.recoverReceipt(first)).toEqual(deliveryReceipt);
    fixture.removeAuthority();
    expect(await provider.revoke(revocation)).toEqual(unavailable);
    expect(await provider.getStatus(first)).toEqual(unavailable);
    expect(await provider.recoverReceipt(first)).toEqual(unavailable);

    const retry = scenario("parallel");
    const [pending] = retry.deliveries;
    await retry.provider.deliver(pending);
    retry.withdrawApproval();
    expect(await retry.provider.deliver(pending)).toEqual(unavailable);
    expect(retry.commitHandoff(pending)).toEqual(unavailable);
    expect(retry.attempts()).toBe(1);
  });

  it("checks the revocation decision on first use and replay", async () => {
    const fixture = scenario("parallel");
    const { provider, revocation, deliveries } = fixture;
    const [first] = deliveries;

    expect(await provider.revoke(revocation)).toEqual(unavailable);
    expect(await provider.recoverReceipt(revocation)).toEqual(unavailable);
    expect(await provider.deliver(first)).toMatchObject({ state: "accepted" });

    fixture.withdrawApproval();
    fixture.approveRevocation();
    const receipt = await provider.revoke(revocation);
    expect(receipt).toMatchObject({ state: "committed" });
    expect(await provider.revoke(revocation)).toEqual(receipt);

    fixture.withdrawRevocationApproval();
    expect(await provider.revoke(revocation)).toEqual(unavailable);
    expect(await provider.recoverReceipt(revocation)).toEqual(receipt);
  });

  it("denies operations assigned to an unapproved provider", async () => {
    const fixture = scenario("parallel", "external");
    fixture.approveRevocation();
    const { provider, revocation, finalization, deliveries } = fixture;
    const [first] = deliveries;

    expect(await provider.deliver(first)).toEqual(unavailable);
    expect(await provider.getStatus(first)).toEqual(unavailable);
    expect(await provider.recoverReceipt(first)).toEqual(unavailable);
    expect(await provider.revoke(revocation)).toEqual(unavailable);
    expect(await provider.finalize(finalization)).toEqual(unavailable);
    expect(fixture.attempts()).toBe(0);
  });

  it.each([
    ["attempted", "lookup-only"],
    ["accepted", "lookup-only"],
    ["unknown", "reconcile-first"],
  ])("rejects %s status in receipt recovery", (state, retry) => {
    const ref = operation("send", 2);
    const result = { operation: ref, state, retry };

    expect(parseProviderResult("getStatus", ref, result)).toEqual(result);
    expect(parseProviderResult("recoverReceipt", ref, result)).toBeNull();
  });

  it("rejects mismatched operation receipts", async () => {
    const fixture = scenario("parallel");
    const { provider, deliveries } = fixture;
    const [first, second] = deliveries;
    await provider.deliver(first);
    const receipt = fixture.commitHandoff(first);

    expect(parseProviderResult("recoverReceipt", first, receipt)).toEqual(
      receipt,
    );
    expect(parseProviderResult("recoverReceipt", first, unavailable)).toEqual(
      unavailable,
    );
    expect(parseProviderResult("recoverReceipt", second, receipt)).toBeNull();
    const otherCompany = { ...first, companyId: id(20) };
    const share = { ...first, kind: "share" } as const;
    expect(
      parseProviderResult("recoverReceipt", otherCompany, receipt),
    ).toBeNull();
    expect(parseProviderResult("recoverReceipt", share, receipt)).toBeNull();
    expect(await provider.deliver(otherCompany)).toEqual(unavailable);
  });

  it("rejects extra fields and invalid outcomes", () => {
    const ref = operation("send", 2);
    const requestWithFlag = { ...ref, approved: true };
    expect(providerOperationSchema.safeParse(requestWithFlag).success).toBe(
      false,
    );
    const requestWithTarget = { ...ref, operationId: "/outbound" };
    expect(providerOperationSchema.safeParse(requestWithTarget).success).toBe(
      false,
    );
    const accepted = {
      operation: ref,
      state: "accepted",
      retry: "lookup-only",
    };
    const finalize = operation("finalize", 5);
    const invalidResults = [
      { ...accepted, signed: true },
      { ...accepted, operation: requestWithFlag },
      { ...accepted, retry: "recover-only" },
      { ...accepted, state: "committed" },
      { ...accepted, state: "signed" },
    ];
    for (const result of invalidResults) {
      expect(parseProviderResult("deliver", ref, result)).toBeNull();
    }
    const acceptedFinalization = { ...accepted, operation: finalize };
    const revoke = operation("revoke", 4);
    const acceptedRevocation = { ...accepted, operation: revoke };
    expect(
      parseProviderResult("finalize", finalize, acceptedFinalization),
    ).toBeNull();
    expect(
      parseProviderResult("revoke", revoke, acceptedRevocation),
    ).toBeNull();
  });
});
