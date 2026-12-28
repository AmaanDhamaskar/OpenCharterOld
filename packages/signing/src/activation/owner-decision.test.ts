// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { createOwnerDecision, readOwnerDecision } from "./owner-decision.ts";

const common = {
  domain: "opencharter:document-seal:owner-decision",
  formatVersion: "1",
  purpose: "document-seal",
  deploymentId: "10000000-0000-0000-0000-000000000001",
  companyId: "20000000-0000-0000-0000-000000000002",
  ownerId: "fixture_owner",
  ownerKeySha256: "a".repeat(64),
  approvalProfile: "ed25519-software-v1",
  operationId: "30000000-0000-4000-8000-000000000003",
  decidedAtMs: "1800000000123",
  notBeforeMs: "1800000000000",
  notAfterMs: "1800000060000",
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
  ...common,
  ...candidate,
  operation: "setup",
  reason: "initial-setup",
  expectedGeneration: "0",
  nextGeneration: "1",
};
const replacement = {
  ...setup,
  leafPinSha256: "f".repeat(64),
  operation: "replace",
  reason: "planned-rotation",
  expectedGeneration: "3",
  nextGeneration: "4",
  replacedVersion: "2",
};
const revocation = {
  ...common,
  operation: "revoke",
  reason: "suspected-compromise",
  expectedGeneration: "4",
  nextGeneration: "5",
  targetVersion: "1",
  targetLeafPinSha256: candidate.leafPinSha256,
};
const reactivation = {
  ...setup,
  operation: "reactivate",
  reason: "resume-issuance",
  expectedGeneration: "3",
  nextGeneration: "4",
};
const retirement = {
  ...revocation,
  operation: "retire",
  reason: "service-closure",
};

// Expected bytes are literal and independent of the production serializer.
const setupVector = [
  "{",
  '"approvalProfile":"ed25519-software-v1",',
  '"bundleSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",',
  '"candidateExpiresAtMs":"1800000200000",',
  '"certificateSetSha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",',
  '"companyId":"20000000-0000-0000-0000-000000000002",',
  '"decidedAtMs":"1800000000123",',
  '"deploymentId":"10000000-0000-0000-0000-000000000001",',
  '"domain":"opencharter:document-seal:owner-decision",',
  '"expectedGeneration":"0",',
  '"formatVersion":"1",',
  '"leafPinSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",',
  '"nextGeneration":"1",',
  '"notAfterMs":"1800000060000",',
  '"notBeforeMs":"1800000000000",',
  '"operation":"setup",',
  '"operationId":"30000000-0000-4000-8000-000000000003",',
  '"ownerId":"fixture_owner",',
  '"ownerKeySha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",',
  '"purpose":"document-seal",',
  '"qualificationReportSha256":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",',
  '"reason":"initial-setup",',
  '"sealProfile":"pdf-seal-v1"',
  "}",
].join("");
const replacementVector = [
  "{",
  '"approvalProfile":"ed25519-software-v1",',
  '"bundleSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",',
  '"candidateExpiresAtMs":"1800000200000",',
  '"certificateSetSha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",',
  '"companyId":"20000000-0000-0000-0000-000000000002",',
  '"decidedAtMs":"1800000000123",',
  '"deploymentId":"10000000-0000-0000-0000-000000000001",',
  '"domain":"opencharter:document-seal:owner-decision",',
  '"expectedGeneration":"3",',
  '"formatVersion":"1",',
  '"leafPinSha256":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",',
  '"nextGeneration":"4",',
  '"notAfterMs":"1800000060000",',
  '"notBeforeMs":"1800000000000",',
  '"operation":"replace",',
  '"operationId":"30000000-0000-4000-8000-000000000003",',
  '"ownerId":"fixture_owner",',
  '"ownerKeySha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",',
  '"purpose":"document-seal",',
  '"qualificationReportSha256":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",',
  '"reason":"planned-rotation",',
  '"replacedVersion":"2",',
  '"sealProfile":"pdf-seal-v1"',
  "}",
].join("");
const revocationVector = [
  "{",
  '"approvalProfile":"ed25519-software-v1",',
  '"companyId":"20000000-0000-0000-0000-000000000002",',
  '"decidedAtMs":"1800000000123",',
  '"deploymentId":"10000000-0000-0000-0000-000000000001",',
  '"domain":"opencharter:document-seal:owner-decision",',
  '"expectedGeneration":"4",',
  '"formatVersion":"1",',
  '"nextGeneration":"5",',
  '"notAfterMs":"1800000060000",',
  '"notBeforeMs":"1800000000000",',
  '"operation":"revoke",',
  '"operationId":"30000000-0000-4000-8000-000000000003",',
  '"ownerId":"fixture_owner",',
  '"ownerKeySha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",',
  '"purpose":"document-seal",',
  '"reason":"suspected-compromise",',
  '"targetLeafPinSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",',
  '"targetVersion":"1"',
  "}",
].join("");

const failure = "Invalid owner certificate decision.";

describe("owner certificate decision", () => {
  it("matches the exact setup, replacement, and inactive revocation bytes", () => {
    for (const [input, text] of [
      [setup, setupVector],
      [replacement, replacementVector],
      [revocation, revocationVector],
    ] as const) {
      expect(createOwnerDecision(input).canonicalText).toBe(text);
      expect(readOwnerDecision(Buffer.from(text)).decision).toEqual(input);
    }
  });

  it("round trips reactivation and retirement as distinct operations", () => {
    for (const input of [reactivation, retirement]) {
      const { canonicalText } = createOwnerDecision(input);
      expect(readOwnerDecision(Buffer.from(canonicalText)).decision).toEqual(
        input,
      );
    }
  });

  it("binds every replaceable identity and commitment field", () => {
    const substitutions = {
      companyId: "20000000-0000-0000-0000-000000000019",
      deploymentId: "10000000-0000-0000-0000-000000000019",
      ownerId: "another_owner",
      ownerKeySha256: "f".repeat(64),
      approvalProfile: "ed25519-hardware-v1",
      operationId: "30000000-0000-4000-8000-000000000019",
      decidedAtMs: "1800000000124",
      notBeforeMs: "1800000000001",
      notAfterMs: "1800000060001",
      leafPinSha256: "1".repeat(64),
      candidateExpiresAtMs: "1800000201000",
      bundleSha256: "2".repeat(64),
      certificateSetSha256: "3".repeat(64),
      qualificationReportSha256: "4".repeat(64),
    };

    for (const [field, value] of Object.entries(substitutions)) {
      const changed = createOwnerDecision({ ...setup, [field]: value });
      expect(changed.canonicalText).not.toBe(setupVector);
      expect(
        Object.getOwnPropertyDescriptor(changed.decision, field)?.value,
      ).toBe(value);
    }
    for (const patch of [
      { replacedVersion: "1" },
      { expectedGeneration: "4", nextGeneration: "5" },
      { reason: "policy-change" },
    ]) {
      expect(
        createOwnerDecision({ ...replacement, ...patch }).canonicalText,
      ).not.toBe(replacementVector);
    }
    for (const patch of [
      { targetVersion: "2" },
      { targetLeafPinSha256: "5".repeat(64) },
    ]) {
      expect(
        createOwnerDecision({ ...revocation, ...patch }).canonicalText,
      ).not.toBe(revocationVector);
    }
  });

  it("requires canonical bytes without aliases, duplicate keys, or framing", () => {
    const malformed = [
      "",
      " ".repeat(1281),
      `${setupVector}\n`,
      `${setupVector}\0`,
      `${setupVector}{}`,
      `\ufeff${setupVector}`,
      setupVector.replace("fixture_owner", "fixturé_owner"),
      setupVector.replace("fixture_owner", "fixture_\\u006fwner"),
      setupVector.replace('"formatVersion":"1"', '"formatVersion":1'),
      setupVector.replace('"operation":"setup"', '"operation":"unknown"'),
      setupVector.replace('"operation":"setup"', '"operation":"revoke"'),
      setupVector.replace('"purpose":"document-seal",', ""),
      setupVector.replace("{", '{"operation":"setup",'),
      setupVector.replace("{", '{"operation":"replace",'),
      setupVector.replace("{", '{"__proto__":"discard",'),
      setupVector.replace("{", '{"authority":"owner",'),
      setupVector.slice(0, -1),
      JSON.stringify(setup),
    ];
    for (const text of malformed) {
      expect(() => readOwnerDecision(Buffer.from(text))).toThrow(failure);
    }
    const highBit = Buffer.from(setupVector);
    highBit[0] |= 0x80;
    expect(() => readOwnerDecision(highBit)).toThrow(failure);
    expect(() => readOwnerDecision(setupVector)).toThrow(failure);
    const shared = new Uint8Array(new SharedArrayBuffer(setupVector.length));
    shared.set(Buffer.from(setupVector));
    expect(() => readOwnerDecision(shared)).toThrow(failure);
  });

  it("rejects out of range or conflicting data before encoding", () => {
    const badInputs = [
      { ...setup, deploymentId: "00000000-0000-0000-0000-000000000000" },
      { ...setup, companyId: "AAAAAAAA-0000-0000-0000-000000000000" },
      { ...setup, operationId: common.deploymentId },
      { ...setup, ownerId: "x".repeat(33) },
      { ...setup, ownerId: "fixture_owner\n" },
      { ...setup, ownerKeySha256: "A".repeat(64) },
      { ...setup, bundleSha256: "c".repeat(63) },
      { ...setup, domain: "document-seal" },
      { ...setup, purpose: "document-send" },
      { ...setup, formatVersion: "2" },
      { ...setup, sealProfile: "pdf-seal-v2" },
      { ...setup, approvalProfile: "caller-asserted" },
      { ...setup, reason: "expiry" },
      { ...setup, ownerConfirmed: "true" },
      { ...setup, passphrase: "synthetic-marker" },
      { ...setup, qualificationReportSha256: undefined },
      { ...setup, expectedGeneration: "1", nextGeneration: "2" },
      { ...setup, nextGeneration: "01" },
      { ...setup, nextGeneration: "+1" },
      { ...setup, nextGeneration: 1 },
      { ...reactivation, expectedGeneration: "0", nextGeneration: "1" },
      { ...replacement, replacedVersion: "0" },
      { ...replacement, replacedVersion: "4" },
      { ...replacement, targetVersion: "2" },
      { ...retirement, targetVersion: "0" },
      { ...revocation, targetVersion: "5" },
      { ...revocation, leafPinSha256: candidate.leafPinSha256 },
      { ...revocation, nextGeneration: "4" },
      {
        ...revocation,
        expectedGeneration: "9223372036854775807",
        nextGeneration: "9223372036854775808",
      },
      { ...setup, decidedAtMs: "1799999999999" },
      { ...setup, decidedAtMs: setup.notAfterMs },
      { ...setup, notAfterMs: "1800086400001" },
      { ...setup, notAfterMs: setup.notBeforeMs },
      { ...setup, notBeforeMs: "1e3" },
      { ...setup, notBeforeMs: "-1" },
      { ...revocation, notAfterMs: "253402300800000" },
      { ...setup, candidateExpiresAtMs: "1800000059000" },
      { ...setup, candidateExpiresAtMs: "1800000200001" },
      { ...setup, candidateExpiresAtMs: "253402300800000" },
    ];
    for (const input of badInputs) {
      expect(() => createOwnerDecision(input)).toThrow(failure);
    }
  });

  it("keeps millisecond and generation limits exact", () => {
    const atLimits = {
      ...replacement,
      expectedGeneration: "9223372036854775806",
      nextGeneration: "9223372036854775807",
      replacedVersion: "9223372036854775805",
      ownerId: "a".repeat(32),
      decidedAtMs: "1800000000000",
      notBeforeMs: "1800000000000",
      notAfterMs: "1800086400000",
      candidateExpiresAtMs: "1800086400000",
    };
    const { canonicalText } = createOwnerDecision(atLimits);
    expect(readOwnerDecision(Buffer.from(canonicalText)).decision).toEqual(
      atLimits,
    );
    const finalTime = {
      ...revocation,
      decidedAtMs: "253402300799998",
      notBeforeMs: "253402300799998",
      notAfterMs: "253402300799999",
    };
    expect(createOwnerDecision(finalTime).decision).toEqual(finalTime);
  });

  it("does not read accessors or retain input aliases", () => {
    const local = { ...setup };
    const record = createOwnerDecision(local);
    local.leafPinSha256 = "0".repeat(64);
    const framed = Buffer.from(`x${setupVector}y`);
    const read = readOwnerDecision(framed.subarray(1, -1));
    framed.fill(0);
    for (const snapshot of [record, read]) {
      expect(snapshot.canonicalText).toBe(setupVector);
      expect(snapshot.decision).toMatchObject({
        leafPinSha256: setup.leafPinSha256,
      });
      expect(Reflect.set(snapshot, "canonicalText", "changed")).toBe(false);
      expect(Reflect.set(snapshot.decision, "ownerId", "changed")).toBe(false);
    }
    let called = false;
    const getter = Object.defineProperty({ ...setup }, "ownerId", {
      get() {
        called = true;
        return setup.ownerId;
      },
    });
    const proxy = new Proxy(setup, {
      ownKeys() {
        called = true;
        return Reflect.ownKeys(setup);
      },
    });
    for (const input of [
      getter,
      proxy,
      Object.create(setup),
      { ...setup, [Symbol("extra")]: "x" },
      Object.defineProperty({ ...setup }, "hidden", { value: "x" }),
    ]) {
      expect(() => createOwnerDecision(input)).toThrow(new Error(failure));
    }
    expect(called).toBe(false);
  });
});
