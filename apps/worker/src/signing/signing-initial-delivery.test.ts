// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { fixture as invitationFixture } from "../../../../packages/signing/src/delivery/invitation-issuer.fixture.ts";
import { createInitialInvitationIssuer } from "../../../../packages/signing/src/delivery/invitation-issuer.ts";
import { retainFirstCode } from "./signing-initial-code.fixture.ts";
import {
  deliveryFixture,
  type Controls,
} from "./signing-initial-delivery.fixture.ts";
import { makeCertificate } from "./signing-smtp-loopback-fixture.ts";

let certificate: ReturnType<typeof makeCertificate>;
beforeAll(() => {
  certificate = makeCertificate();
}, 6_000);
afterAll(() => {
  certificate?.key.fill(0);
});
beforeEach(() => {
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 17).toString("base64"));
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function invitation(purpose: "sign" | "view", controls: Controls = {}) {
  const data = invitationFixture(purpose);
  const evidence = deliveryFixture(certificate, controls);
  const issuer = createInitialInvitationIssuer(
    data.adapters,
    data.worker,
    evidence.adapters,
  );
  const cancellation = new AbortController();
  expect(await issuer.issue(data.issueRef, cancellation.signal)).toBe(
    "retained",
  );
  const { companyId, operationId } = data.operation;
  expect(
    (await issuer.consume(
      companyId,
      operationId,
      data.dispatchRef,
      cancellation.signal,
    )) === "unavailable",
  ).toBe(true);
  expect(data.acceptDispatch.mock.calls.length).toBe(0);
  const invoke = () =>
    issuer.deliver(
      companyId,
      operationId,
      evidence.channel,
      evidence.cancellation,
    );
  const status = await invoke();
  await evidence.finishTransport();
  expect((await invoke()) === "unavailable").toBe(true);
  expect(data.acceptDispatch.mock.calls.length).toBe(0);
  expect(evidence.cleared()).toBe(true);
  issuer.dispose();
  return { status, evidence, companyId, keyVersion: data.worker.keyVersion };
}

async function code(
  purpose: "sign" | "view",
  controls: Controls = {},
  input?: Parameters<typeof retainFirstCode>[1],
) {
  let evidence: ReturnType<typeof deliveryFixture> | undefined;
  const verifyCode = (value: string): boolean => redemption.matchesCode(value);
  const redemption = await retainFirstCode(purpose, input, {
    configureDelivery(readOrigin) {
      evidence = deliveryFixture(
        certificate,
        { ...controls, verifyCode },
        readOrigin,
      );
      return evidence.adapters;
    },
  });
  const held = redemption.held;
  const fixture = evidence;
  if (!held || !fixture) {
    throw new Error("Original code did not reach custody.");
  }
  expect(Object.keys(held).sort()).toEqual(["deliver", "original"]);
  expect(Object.keys(redemption.response ?? {}).sort()).toEqual([
    "expiresAt",
    "tab",
  ]);
  const invoke = () => held.deliver(fixture.channel, fixture.cancellation);
  const status = await invoke();
  await fixture.finishTransport();
  expect((await invoke()) === "unavailable").toBe(true);
  expect(fixture.cleared()).toBe(true);
  return { status, evidence: fixture };
}

function acceptance(evidence: ReturnType<typeof deliveryFixture>) {
  expect(evidence.counts).toEqual({
    writes: 1,
    renewals: 3,
    handoff: 1,
    material: 1,
    checked: 2,
    submits: 1,
    connections: 1,
    messages: 1,
    matched: 1,
    historicalReads: 1,
    providerReads: 1,
  });
  expect(evidence.history()).toEqual(["accepted"]);
  expect(evidence.attestations()).toEqual([
    { status: "accepted", evidence: "exact" },
  ]);
}

describe("first signing delivery against the original dispatch", () => {
  it.each(["sign", "view"] as const)(
    "delivers the original invitation and code for %s over isolated TLS",
    async (purpose) => {
      let value: string | undefined;
      let issuanceId: string | undefined;
      const initial = await invitation(purpose, {
        marker: "lost",
        loseSettlement: true,
        useInvitation(credential, id) {
          value = credential;
          issuanceId = id;
        },
      });
      expect(initial.status).toBe("accepted");
      acceptance(initial.evidence);
      if (!value || !issuanceId) {
        throw new Error("Missing synthetic invitation.");
      }
      const firstCode = await code(
        purpose,
        { marker: "lost", loseSettlement: true },
        {
          value,
          issuanceId,
          companyId: initial.companyId,
          keyVersion: initial.keyVersion,
        },
      );
      expect(firstCode.status).toBe("accepted");
      acceptance(firstCode.evidence);
    },
  );

  it.each([
    { marker: "rollback", writes: 1, renewals: 0 },
    { marker: "absent", writes: 1, renewals: 1 },
    { fault: "reuse-marker-connection", writes: 1, renewals: 1 },
    { fault: "expire-after-marker", writes: 1, renewals: 1 },
    { fault: "wrong-credential", writes: 0, renewals: 0 },
    { fault: "cancel-at-write", writes: 0, renewals: 0 },
  ] as const)("discards both unqualified slots for %j", async (test) => {
    for (const issue of [invitation, code]) {
      const { status, evidence } = await issue("sign", test);
      expect(status).toBe("unavailable");
      expect(evidence.counts).toMatchObject({
        writes: test.writes,
        renewals: test.renewals,
        handoff: 0,
        material: 0,
        connections: 0,
      });
      expect(evidence.history()).toEqual([]);
    }
  });

  it("rejects a code whose locked flow was replaced", async () => {
    const { status, evidence } = await code("view", { fault: "wrong-flow" });
    expect(status).toBe("unavailable");
    expect(evidence.counts.writes).toBe(0);
    expect(evidence.counts.handoff).toBe(0);
  });

  it.each(["crossed-code-recipient", "crossed-code-decision"] as const)(
    "rejects %s within the same company",
    async (fault) => {
      const { status, evidence } = await code("view", { fault });
      expect(status).toBe("unavailable");
      expect(evidence.counts).toMatchObject({
        writes: 0,
        handoff: 0,
        material: 0,
        connections: 0,
      });
      expect(evidence.history()).toEqual([]);
    },
  );

  it.each(["abort-stalled-authentication", "revoke-stalled-marker"] as const)(
    "closes both original deliveries during %s",
    async (fault) => {
      for (const issue of [invitation, code]) {
        const { status, evidence } = await issue("sign", { fault });
        expect(status).toBe("unavailable");
        expect(evidence.cancellationListeners()).toBe(2);
        expect(evidence.counts).toMatchObject({
          writes: 0,
          handoff: 0,
          material: 0,
          connections: 0,
        });
        expect(evidence.history()).toEqual([]);
      }
    },
  );

  it.each([invitation, code])(
    "denies transfer before handoff authentication for %p",
    async (issue) => {
      const { status, evidence } = await issue("view", {
        fault: "probe-unauthenticated-handoff",
      });
      expect(status).toBe("unavailable");
      expect(evidence.unauthenticatedTransferDenied()).toBe(true);
      expect(evidence.counts).toMatchObject({
        writes: 1,
        handoff: 1,
        material: 0,
        connections: 0,
      });
      expect(evidence.history()).toEqual(["failed"]);
    },
  );

  it.each([
    "abort-stalled-handoff",
    "throw-at-handoff",
    "reject-at-handoff",
  ] as const)(
    "settles one independently checked unknown after %s",
    async (fault) => {
      for (const issue of [invitation, code]) {
        const { status, evidence } = await issue("sign", { fault });
        expect(status).toBe("unknown");
        expect(evidence.counts).toMatchObject({
          writes: 1,
          handoff: 1,
          material: 0,
          connections: 0,
          historicalReads: 1,
          providerReads: 0,
        });
        expect(evidence.history()).toEqual(["unknown"]);
      }
    },
  );

  it.each([
    "crossed-handoff-evidence",
    "changing-handoff-evidence",
    "malformed-handoff-evidence",
  ] as const)("attests fixed uncertainty for %s", async (fault) => {
    for (const issue of [invitation, code]) {
      const { status, evidence } = await issue("sign", { fault });
      expect(status).toBe("unknown");
      expect(evidence.attestations()).toEqual([
        { status: "unknown", evidence: "none" },
      ]);
      expect(evidence.history()).toEqual(["unknown"]);
      expect(evidence.receipts()).toBe(0);
      expect(evidence.counts).toMatchObject({
        handoff: 1,
        historicalReads: 1,
        providerReads: 0,
      });
    }
  });

  it("keeps crossed late acceptance outside both settlements", async () => {
    for (const issue of [invitation, code]) {
      const { status, evidence } = await issue("view", {
        fault: "crossed-late-evidence",
      });
      expect(status).toBe("unknown");
      expect(evidence.attestations()).toEqual([
        { status: "unknown", evidence: "exact" },
      ]);
      expect(evidence.history()).toEqual(["unknown"]);
      expect(evidence.receipts()).toBe(0);
      expect(evidence.counts).toMatchObject({
        handoff: 1,
        historicalReads: 1,
        providerReads: 0,
      });
    }
  });

  it("keeps ambiguous T176 issuance outside delivery custody", async () => {
    const evidence = deliveryFixture(certificate, {});
    const redemption = await retainFirstCode("view", undefined, {
      lostCommit: true,
      configureDelivery: () => evidence.adapters,
    });
    expect(redemption.response === "unavailable").toBe(true);
    expect(redemption.held === undefined).toBe(true);
  });

  it.each(["expire", "retire"] as const)(
    "withholds T176 proofs when registration can %s the original observation",
    async (beforeRelease) => {
      const evidence = deliveryFixture(certificate, {});
      const redemption = await retainFirstCode("sign", undefined, {
        beforeRelease,
        configureDelivery: () => evidence.adapters,
        onRegister(delivery) {
          expect(Object.keys(delivery).sort()).toEqual(["deliver", "original"]);
          return delivery.deliver(evidence.channel, evidence.cancellation);
        },
      });
      expect(redemption.response === "unavailable").toBe(true);
      expect(redemption.beforeRelease === "unavailable").toBe(true);
      const held = redemption.held;
      if (!held) throw new Error("Synthetic code was never registered.");
      expect(
        (await held.deliver(evidence.channel, evidence.cancellation)) ===
          "unavailable",
      ).toBe(true);
      expect(evidence.counts).toMatchObject({
        writes: 0,
        handoff: 0,
        material: 0,
      });
    },
  );

  it.each([
    { fault: "wrong-mailbox", material: 0, submits: 0 },
    { fault: "supersede-before-mail", material: 0, submits: 0 },
    { fault: "cancel-at-connect", material: 1, submits: 1 },
  ] as const)("refuses to connect after %j", async (test) => {
    const { status, evidence } = await code("view", test);
    expect(status).toBe("unavailable");
    expect(evidence.counts).toMatchObject({
      writes: 1,
      handoff: 1,
      material: test.material,
      submits: test.submits,
      connections: 0,
      messages: 0,
      providerReads: 0,
    });
    expect(evidence.history()).toEqual(["failed"]);
  });

  it("keeps an expired connection unknown without sending DATA", async () => {
    const { status, evidence } = await invitation("view", {
      fault: "expire-at-data",
    });
    expect(status).toBe("unknown");
    expect(evidence.counts).toMatchObject({
      handoff: 1,
      material: 1,
      connections: 1,
      messages: 0,
      providerReads: 0,
    });
    expect(evidence.history()).toEqual(["unknown"]);
  });

  it.each(["sign", "view"] as const)(
    "retains late acceptance for %s after revoked access and lost settlement",
    async (purpose) => {
      const { status, evidence } = await code(purpose, {
        fault: "late-after-revocation",
        loseSettlement: true,
      });
      expect(status).toBe("unknown");
      expect(evidence.history()).toEqual(["unknown", "accepted"]);
      expect(evidence.counts).toMatchObject({
        writes: 1,
        handoff: 1,
        material: 1,
        submits: 1,
        connections: 1,
        messages: 1,
        matched: 1,
        historicalReads: 2,
        providerReads: 0,
      });
    },
  );

  it.each([
    ["accepted", "delay-accepted-handoff"],
    ["unknown", "delay-late-handoff"],
  ] as const)(
    "reconciles a delayed %s T281 result after returning unknown",
    async (terminal, fault) => {
      for (const issue of [invitation, code]) {
        const { status, evidence } = await issue("sign", {
          fault,
          loseSettlement: true,
        });
        expect(status).toBe("unknown");
        expect(evidence.cleared()).toBe(true);
        expect(evidence.history()).toEqual(["unknown"]);
        expect(evidence.counts.historicalReads).toBe(1);
        expect(evidence.terminalStatus()).toBe(terminal);

        evidence.releaseHandoff();
        await vi.waitFor(() => {
          expect(evidence.history()).toEqual(["unknown", "accepted"]);
          expect(evidence.counts.historicalReads).toBe(2);
        });
        expect(evidence.counts).toMatchObject({
          writes: 1,
          handoff: 1,
          material: 1,
          submits: 1,
          connections: 1,
          messages: 1,
          matched: 1,
          providerReads: 0,
        });
      }
    },
  );

  it("reconciles delayed T281 denial without custody transfer", async () => {
    for (const issue of [invitation, code]) {
      const { status, evidence } = await issue("view", {
        fault: "delay-denied-handoff",
        loseSettlement: true,
      });
      expect(status).toBe("unknown");
      expect(evidence.terminalStatus()).toBe("denied");
      expect(evidence.history()).toEqual(["unknown"]);
      expect(evidence.attestations()).toEqual([
        { status: "unknown", evidence: "none" },
      ]);
      expect(evidence.counts.historicalReads).toBe(1);

      evidence.releaseHandoff();
      await vi.waitFor(() => {
        expect(evidence.history()).toEqual(["unknown", "failed"]);
        expect(evidence.counts.historicalReads).toBe(2);
      });
      expect(evidence.attestations()).toEqual([
        { status: "unknown", evidence: "none" },
        { status: "failed", evidence: "exact" },
      ]);
      expect(evidence.receipts()).toBe(0);
      expect(evidence.counts).toMatchObject({
        writes: 1,
        handoff: 1,
        material: 0,
        submits: 0,
        connections: 0,
        messages: 0,
        providerReads: 0,
      });
    }
  });

  it("retains uncertainty after the relay loses its final response", async () => {
    const { status, evidence } = await invitation("sign", {
      fault: "lose-final-reply",
    });
    expect(status).toBe("unknown");
    expect(evidence.history()).toEqual(["unknown"]);
    expect(evidence.counts).toMatchObject({
      handoff: 1,
      connections: 1,
      messages: 1,
      matched: 1,
      providerReads: 0,
    });
  }, 10_000);

  it("keeps late acceptance private if uncertainty rolled back", async () => {
    const { status, evidence } = await code("sign", {
      fault: "late-after-revocation",
      rollbackSettlement: true,
    });
    expect(status).toBe("unknown");
    expect(evidence.history()).toEqual([]);
    expect(evidence.counts).toMatchObject({
      connections: 1,
      messages: 1,
      historicalReads: 1,
      providerReads: 0,
    });
  });

  it.each([
    {
      controls: { fault: "crossed-journal" },
      providerReads: 0,
      retained: true,
    },
    { controls: { fault: "crossed-fence" }, providerReads: 0, retained: true },
    {
      controls: { fault: "missing-provider-access" },
      providerReads: 1,
      retained: true,
    },
    {
      controls: { rollbackSettlement: true },
      providerReads: 0,
      retained: false,
    },
  ] as const)(
    "requires exact, independently checked committed evidence for %j",
    async (test) => {
      const { status, evidence } = await invitation("sign", test.controls);
      expect(status).toBe("unknown");
      expect(evidence.counts).toMatchObject({
        writes: 1,
        handoff: 1,
        connections: 1,
        messages: 1,
        historicalReads: 1,
        providerReads: test.providerReads,
      });
      expect(evidence.history()).toEqual(test.retained ? ["accepted"] : []);
    },
  );
});
