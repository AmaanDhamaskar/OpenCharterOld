// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOwnerDecision } from "./owner-decision.ts";
import { createOwnerDecisionVerifier } from "./owner-verification.ts";

const identity = {
  deploymentId: "10000000-0000-0000-0000-000000000001",
  companyId: "20000000-0000-0000-0000-000000000002",
  purpose: "document-seal",
  ownerId: "fixture_owner",
  approvalProfile: "ed25519-software-v1",
};
const candidate = {
  leafPinSha256: "b".repeat(64),
  candidateExpiresAtMs: "1800000200000",
  sealProfile: "pdf-seal-v1",
  bundleSha256: "c".repeat(64),
  certificateSetSha256: "d".repeat(64),
  qualificationReportSha256: "e".repeat(64),
};
const setup = {
  ...candidate,
  operation: "setup",
  reason: "initial-setup",
  expectedGeneration: "0",
  nextGeneration: "1",
};
const historical = {
  expectedGeneration: "4",
  nextGeneration: "5",
  targetVersion: "2",
  targetLeafPinSha256: "f".repeat(64),
};

function fixtureCall<T>(run: () => T): T {
  try {
    return run();
  } catch {
    throw new Error("Fixture operation threw unexpectedly.");
  }
}

function requireAccepted<T>(result: T | null): T {
  if (result === null) {
    throw new Error("Fixture operation was denied.");
  }
  return result;
}

function fixture() {
  const { privateKey, publicKey } = fixtureCall(() =>
    generateKeyPairSync("ed25519"),
  );
  const ownerPublicKeySpkiDer = fixtureCall(() =>
    publicKey.export({ format: "der", type: "spki" }),
  );
  const ownerKeySha256 = createHash("sha256")
    .update(ownerPublicKeySpkiDer)
    .digest("hex");
  const provisioning = { ...identity, ownerPublicKeySpkiDer };
  const verifier = requireAccepted(
    fixtureCall(() => createOwnerDecisionVerifier(provisioning)),
  );

  const signBytes = (bytes: Uint8Array) =>
    fixtureCall(() => sign(null, bytes, privateKey));
  function approval(
    operation: Record<string, string> = setup,
    overrides: Record<string, string> = {},
  ) {
    const { canonicalText } = fixtureCall(() =>
      createOwnerDecision({
        ...identity,
        domain: "opencharter:document-seal:owner-decision",
        formatVersion: "1",
        ownerKeySha256,
        operationId: "30000000-0000-4000-8000-000000000003",
        decidedAtMs: "1800000000123",
        notBeforeMs: "1800000000000",
        notAfterMs: "1800000060000",
        ...operation,
        ...overrides,
      }),
    );
    const bytes = Buffer.from(canonicalText, "ascii");
    return { bytes, signature: signBytes(bytes), canonicalText };
  }

  return {
    provisioning,
    approval,
    signBytes,
    verify: (bytes: unknown, signature: unknown) =>
      fixtureCall(() => verifier(bytes, signature)),
  };
}

describe("offline owner decision verification", () => {
  it("returns the exact immutable record for each canonical operation", () => {
    const owner = fixture();
    const operations: Record<string, string>[] = [
      setup,
      {
        ...candidate,
        operation: "reactivate",
        reason: "resume-issuance",
        expectedGeneration: "3",
        nextGeneration: "4",
      },
      {
        ...candidate,
        operation: "replace",
        reason: "planned-rotation",
        expectedGeneration: "3",
        nextGeneration: "4",
        replacedVersion: "2",
      },
      { ...historical, operation: "retire", reason: "service-closure" },
      { ...historical, operation: "revoke", reason: "suspected-compromise" },
    ];
    for (const operation of operations) {
      const { bytes, signature, canonicalText } = owner.approval(operation);
      const result = requireAccepted(owner.verify(bytes, signature));
      expect(result.canonicalText === canonicalText).toBe(true);
      expect(result.decision.operation === operation.operation).toBe(true);
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.decision)).toBe(true);
    }
  });

  it("denies wrong signers and altered decisions or signatures", () => {
    const owner = fixture();
    const other = fixture();
    const { bytes, signature } = owner.approval();
    const changed = owner.approval(setup, { bundleSha256: "f".repeat(64) });
    const otherApproval = other.approval();
    const changedSignature = Buffer.from(signature);
    changedSignature[0] ^= 1;
    const digest = createHash("sha256").update(bytes).digest();
    for (const [data, proof] of [
      [bytes, other.signBytes(bytes)],
      [otherApproval.bytes, otherApproval.signature],
      [changed.bytes, signature],
      [bytes, changedSignature],
      [bytes, owner.signBytes(digest)],
    ]) {
      expect(owner.verify(data, proof) === null).toBe(true);
    }
    const otherVerifier = requireAccepted(
      fixtureCall(() => createOwnerDecisionVerifier(other.provisioning)),
    );
    const otherResult = fixtureCall(() => otherVerifier(bytes, signature));
    expect(otherResult === null).toBe(true);
  });

  it("denies signed identity changes and cross-scope replay", () => {
    const owner = fixture();
    const { bytes, signature } = owner.approval();
    const identityChanges: Record<string, string>[] = [
      { deploymentId: "10000000-0000-0000-0000-000000000099" },
      { companyId: "20000000-0000-0000-0000-000000000099" },
      { ownerId: "other_owner" },
    ];
    for (const patch of identityChanges) {
      const changed = owner.approval(setup, patch);
      const result = owner.verify(changed.bytes, changed.signature);
      expect(result === null).toBe(true);
      const otherScope = requireAccepted(
        fixtureCall(() =>
          createOwnerDecisionVerifier({ ...owner.provisioning, ...patch }),
        ),
      );
      const replay = fixtureCall(() => otherScope(bytes, signature));
      expect(replay === null).toBe(true);
    }

    const changedKeyId = owner.approval(setup, {
      ownerKeySha256: "0".repeat(64),
    });
    const result = owner.verify(changedKeyId.bytes, changedKeyId.signature);
    expect(result === null).toBe(true);
  });

  it("denies other purposes and approval profiles", () => {
    const owner = fixture();
    const { canonicalText } = owner.approval();
    const wrongPurpose = Buffer.from(
      canonicalText.replace('"purpose":"document-seal"', '"purpose":"send"'),
      "ascii",
    );
    expect(
      owner.verify(wrongPurpose, owner.signBytes(wrongPurpose)) === null,
    ).toBe(true);
    const hardware = owner.approval(setup, {
      approvalProfile: "ed25519-hardware-v1",
    });
    const result = owner.verify(hardware.bytes, hardware.signature);
    expect(result === null).toBe(true);
    for (const patch of [
      { approvalProfile: "ed25519-hardware-v1" },
      { approvalProfile: "unknown" },
      { purpose: "send" },
      { companyId: "00000000-0000-0000-0000-000000000000" },
    ]) {
      expect(
        fixtureCall(() =>
          createOwnerDecisionVerifier({ ...owner.provisioning, ...patch }),
        ) === null,
      ).toBe(true);
    }
  });

  it("denies malformed keys and alternate key algorithms or encodings", () => {
    const { provisioning } = fixture();
    const der = provisioning.ownerPublicKeySpkiDer;
    const { publicKey: otherAlgorithm } = fixtureCall(() =>
      generateKeyPairSync("x25519"),
    );
    const otherDer = fixtureCall(() =>
      otherAlgorithm.export({ format: "der", type: "spki" }),
    );
    const malformed = Buffer.from(der);
    malformed[11] = 1;
    const shared = new Uint8Array(new SharedArrayBuffer(der.length));
    shared.set(der);
    for (const key of [
      malformed,
      der.subarray(0, -1),
      der.subarray(12),
      Buffer.concat([der, Buffer.of(0)]),
      der.toString("base64"),
      shared,
      otherDer,
      otherAlgorithm,
    ]) {
      expect(
        fixtureCall(() =>
          createOwnerDecisionVerifier({
            ...provisioning,
            ownerPublicKeySpkiDer: key,
          }),
        ) === null,
      ).toBe(true);
    }
  });

  it("denies malformed byte inputs with the same fixed result", () => {
    const owner = fixture();
    const { bytes, signature, canonicalText } = owner.approval();
    const noncanonical = Buffer.from(canonicalText + "\n", "ascii");
    const sharedDecision = new Uint8Array(new SharedArrayBuffer(bytes.length));
    sharedDecision.set(bytes);
    const sharedSignature = new Uint8Array(
      new SharedArrayBuffer(signature.length),
    );
    sharedSignature.set(signature);
    for (const [data, proof] of [
      [noncanonical, owner.signBytes(noncanonical)],
      [canonicalText, signature],
      [Buffer.alloc(1281), signature],
      [sharedDecision, signature],
      [bytes, sharedSignature],
      [bytes, new Uint16Array(32)],
      [bytes, signature.toString("hex")],
      [bytes, signature.subarray(1)],
      [bytes, Buffer.concat([signature, Buffer.of(0)])],
    ]) {
      expect(owner.verify(data, proof) === null).toBe(true);
    }
  });

  it("keeps the provisioned and verified snapshots immutable", () => {
    const owner = fixture();
    const { bytes, signature, canonicalText } = owner.approval();
    const decisionCarrier = Buffer.concat([Buffer.of(0), bytes, Buffer.of(0)]);
    const signatureCarrier = Buffer.concat([
      Buffer.of(0),
      signature,
      Buffer.of(0),
    ]);
    owner.provisioning.ownerId = "other_owner";
    owner.provisioning.ownerPublicKeySpkiDer.fill(0);
    const decisionView = decisionCarrier.subarray(1, -1);
    const signatureView = signatureCarrier.subarray(1, -1);
    const result = requireAccepted(owner.verify(decisionView, signatureView));
    decisionCarrier.fill(0);
    signatureCarrier.fill(0);

    expect(result.canonicalText === canonicalText).toBe(true);
    expect(result.decision.ownerId === identity.ownerId).toBe(true);
    expect(Reflect.set(result.decision, "ownerId", "other_owner")).toBe(false);
    expect(Reflect.set(result, "canonicalText", "")).toBe(false);
    expect(owner.verify(decisionView, signature) === null).toBe(true);
    expect(owner.verify(bytes, signatureView) === null).toBe(true);
    expect(owner.verify(bytes, signature) !== null).toBe(true);
  });

  it("denies proxies and accessors without reading caller code", () => {
    const owner = fixture();
    const { bytes, signature } = owner.approval();
    let called = false;
    const getter = Object.defineProperty({ ...owner.provisioning }, "ownerId", {
      get() {
        called = true;
        return identity.ownerId;
      },
    });
    const proxy = new Proxy(owner.provisioning, {
      ownKeys() {
        called = true;
        return Reflect.ownKeys(owner.provisioning);
      },
    });
    for (const input of [getter, proxy, { ...owner.provisioning, bytes }]) {
      const result = fixtureCall(() => createOwnerDecisionVerifier(input));
      expect(result === null).toBe(true);
    }
    expect(owner.verify(new Proxy(bytes, {}), signature) === null).toBe(true);
    expect(owner.verify(bytes, new Proxy(signature, {})) === null).toBe(true);
    expect(called).toBe(false);
  });
});
