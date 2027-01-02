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
  const issuer = createInitialInvitationIssuer(data.adapters, data.worker);
  const cancellation = new AbortController();
  expect(await issuer.issue(data.issueRef, cancellation.signal)).toBe(
    "retained",
  );
  const { companyId, operationId } = data.operation;
  let evidence: ReturnType<typeof deliveryFixture> | undefined;
  const invoke = async () =>
    issuer.deliver(
      companyId,
      operationId,
      cancellation.signal,
      async (custody) => {
        evidence = deliveryFixture(custody, certificate, controls);
        return evidence.deliver();
      },
    );
  const status = await invoke();
  if (!evidence) throw new Error("Original invitation did not reach delivery.");
  expect(await invoke()).toBe("unavailable");
  expect(data.acceptDispatch).toHaveBeenCalledTimes(0);
  expect(evidence.cleared()).toBe(true);
  issuer.dispose();
  return { status, evidence, companyId, keyVersion: data.worker.keyVersion };
}

async function code(
  purpose: "sign" | "view",
  controls: Controls = {},
  input?: Parameters<typeof retainFirstCode>[1],
) {
  const redemption = await retainFirstCode(purpose, input);
  if (!redemption.held) throw new Error("Original code did not reach custody.");
  expect(Object.keys(redemption.response ?? {}).sort()).toEqual([
    "expiresAt",
    "tab",
  ]);
  const evidence = deliveryFixture(redemption.held, certificate, {
    ...controls,
    verifyCode: redemption.matchesCode,
  });
  const status = await evidence.deliver();
  expect(await evidence.deliver()).toBe("unavailable");
  expect(evidence.cleared()).toBe(true);
  return { status, evidence };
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

  it("keeps ambiguous T176 issuance outside delivery custody", async () => {
    const redemption = await retainFirstCode("view", undefined, {
      lostCommit: true,
    });
    expect(redemption.response).toBe("unavailable");
    expect(redemption.held).toBeUndefined();
  });

  it.each(["expire", "retire"] as const)(
    "withholds T176 proofs when registration can %s the original observation",
    async (beforeRelease) => {
      const redemption = await retainFirstCode("sign", undefined, {
        beforeRelease,
      });
      expect(redemption.response).toBe("unavailable");
      const custody = redemption.held;
      if (!custody) throw new Error("Synthetic code was never registered.");
      expect(custody.invalidation.aborted).toBe(true);
      const evidence = deliveryFixture(custody, certificate, {});
      expect(await evidence.deliver()).toBe("unavailable");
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
