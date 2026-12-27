// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import {
  computeConsentCommitment,
  verifyConsentCommitment,
} from "./consent-commitment.ts";

function id(index: number): string {
  return "cc660000-0000-4000-8000-" + index.toString(16).padStart(12, "0");
}

// Hashes of the documented ASCII lines with an independent SHA-256 implementation.
const standardVector = Buffer.from(
  "3225fecb8d43227f54e974e47138b58f57d274a6b865bacb863bbeda5d97785e",
  "hex",
);
const sealedVector = Buffer.from(
  "754afce51f04ec8ba062f5b13aa40d3034f90a0ecaa625371260cea1faf15257",
  "hex",
);
const invalid = { success: false, code: "invalid_input" };
const mismatch = { success: false, code: "commitment_mismatch" };

function standardFixture() {
  return {
    companyId: id(1),
    approvalId: id(2),
    subjectId: id(3),
    approvalRevisionId: id(4),
    approvalRevisionNumber: 17,
    sourceMode: "standard" as const,
    sourceCount: 2,
    requiredDirectors: [
      {
        appointmentId: id(5),
        appointmentUpdatedAt: "2027-12-29T12:03:04.010203+00:00",
        personId: id(6),
      },
      {
        appointmentId: id(7),
        appointmentUpdatedAt: "2028-02-29T00:00:00Z",
        personId: id(8),
      },
    ],
    sources: [
      {
        documentId: id(9),
        documentVersionId: id(10),
        sourceMode: "standard" as const,
      },
      {
        documentId: id(11),
        documentVersionId: id(12),
        sourceMode: "standard" as const,
      },
    ],
  };
}

function sealedFixture() {
  const standard = standardFixture();
  return {
    ...standard,
    sourceMode: "sealed" as const,
    sources: [
      {
        ...standard.sources[0],
        sourceMode: "sealed" as const,
        sealedUploadId: id(13),
        sealedArtifactVersionId: id(14),
        sealedContentBinding: Uint8Array.from({ length: 32 }, (_, i) => i),
      },
      {
        ...standard.sources[1],
        sourceMode: "sealed" as const,
        sealedUploadId: id(15),
        sealedArtifactVersionId: id(16),
        sealedContentBinding: new Uint8Array(32).fill(0xa5),
      },
    ],
  };
}

describe("Governance consent commitment", () => {
  it("matches independent compatibility vectors for both source modes", () => {
    const standard = standardFixture();
    const sealed = sealedFixture();
    expect(computeConsentCommitment(standard)).toEqual({
      success: true,
      commitment: standardVector,
    });
    expect(computeConsentCommitment(sealed)).toEqual({
      success: true,
      commitment: sealedVector,
    });
    expect(verifyConsentCommitment(standard, standardVector)).toEqual({
      success: true,
    });
    expect(verifyConsentCommitment(sealed, sealedVector)).toEqual({
      success: true,
    });
    expect(verifyConsentCommitment(sealed, standardVector)).toEqual(mismatch);
  });

  it("ignores set order and equivalent UTC spelling", () => {
    for (const [fixture, vector] of [
      [standardFixture, standardVector],
      [sealedFixture, sealedVector],
    ] as const) {
      const input = fixture();
      input.requiredDirectors[0].appointmentUpdatedAt =
        "2027-12-29T12:03:04.010203Z";
      input.requiredDirectors[1].appointmentUpdatedAt =
        "2028-02-29T00:00:00.00+00:00";
      input.requiredDirectors.reverse();
      input.sources.reverse();
      expect(verifyConsentCommitment(input, vector)).toEqual({ success: true });
      expect(input.requiredDirectors[0].appointmentId).toBe(id(7));
      expect(input.sources[0].documentId).toBe(id(11));
    }
  });

  it.each([
    { companyId: id(31) },
    { approvalId: id(31) },
    { subjectId: id(31) },
    { approvalRevisionId: id(31) },
    { approvalRevisionNumber: 18 },
  ])("rejects a changed revision identity", (edit) => {
    const changed = { ...standardFixture(), ...edit };
    expect(verifyConsentCommitment(changed, standardVector)).toEqual(mismatch);
  });

  it.each([
    { subjectId: id(2) },
    { approvalRevisionId: id(2) },
    { approvalRevisionId: id(3) },
  ])("rejects aliased approval, subject and revision IDs", (edit) => {
    const input = { ...standardFixture(), ...edit };
    expect(computeConsentCommitment(input)).toEqual(invalid);
    expect(verifyConsentCommitment(input, standardVector)).toEqual(invalid);
  });

  it.each([
    { appointmentId: id(31) },
    { appointmentUpdatedAt: "2027-12-29T12:03:04.010204Z" },
    { personId: id(31) },
  ])("binds every director field, including the final microsecond", (edit) => {
    const input = standardFixture();
    Object.assign(input.requiredDirectors[0], edit);
    expect(verifyConsentCommitment(input, standardVector)).toEqual(mismatch);
  });

  it.each([{ documentId: id(31) }, { documentVersionId: id(31) }])(
    "binds each part of the Vault pair",
    (edit) => {
      const input = standardFixture();
      Object.assign(input.sources[0], edit);
      expect(verifyConsentCommitment(input, standardVector)).toEqual(mismatch);
    },
  );

  it.each([
    { documentId: id(31) },
    { documentVersionId: id(31) },
    { sealedUploadId: id(31) },
    { sealedArtifactVersionId: id(31) },
    { sealedContentBinding: new Uint8Array(32).fill(0x7f) },
  ])("binds every field of the authenticated sealed source", (edit) => {
    const input = sealedFixture();
    Object.assign(input.sources[0], edit);
    expect(verifyConsentCommitment(input, sealedVector)).toEqual(mismatch);
  });

  it("binds source count and requires the full declared set", () => {
    const input = standardFixture();
    input.sources.pop();
    expect(verifyConsentCommitment(input, standardVector)).toEqual(invalid);
    input.sourceCount = 1;
    expect(verifyConsentCommitment(input, standardVector)).toEqual(mismatch);

    const source = input.sources[0];
    for (let i = 1; i < 8; i += 1) {
      input.sources.push({
        ...source,
        documentId: id(100 + i),
        documentVersionId: id(200 + i),
      });
    }
    input.sourceCount = 8;
    expect(computeConsentCommitment(input).success).toBe(true);
    expect(computeConsentCommitment({ ...input, sourceCount: 9 })).toEqual(
      invalid,
    );
    input.sources.push({ ...source, documentId: id(120) });
    expect(computeConsentCommitment(input)).toEqual(invalid);
    const empty = { ...input, sources: [], sourceCount: 0 };
    expect(computeConsentCommitment(empty)).toEqual(invalid);
  });

  it.each(["appointmentId", "personId"] as const)(
    "rejects repeated director %s",
    (key) => {
      const input = standardFixture();
      input.requiredDirectors[1][key] = input.requiredDirectors[0][key];
      expect(computeConsentCommitment(input)).toEqual(invalid);
    },
  );

  it.each([
    "documentId",
    "documentVersionId",
    "sealedUploadId",
    "sealedArtifactVersionId",
    "sealedContentBinding",
  ] as const)("rejects repeated sealed source %s", (key) => {
    const input = sealedFixture();
    input.sources[1] = { ...input.sources[1], [key]: input.sources[0][key] };
    expect(computeConsentCommitment(input)).toEqual(invalid);
  });

  it("rejects a repeated Vault source and aliased sealed identities", () => {
    const standard = standardFixture();
    standard.sources[1].documentId = standard.sources[0].documentId;
    expect(computeConsentCommitment(standard)).toEqual(invalid);

    const sealed = sealedFixture();
    const source = sealed.sources[0];
    source.sealedArtifactVersionId = source.sealedUploadId;
    expect(computeConsentCommitment(sealed)).toEqual(invalid);
  });

  it.each([
    "2027-12-29T12:03:04.0102031Z",
    "2027-12-29T12:03:04.010203+01:00",
    "2027-02-29T12:03:04Z",
    "2027-12-29T24:03:04Z",
    "2027-12-29T12:03:60Z",
    "0000-12-29T12:03:04Z",
    "2027-12-29T12:03Z",
    "2027-12-29T12:03:04Z\n",
  ])("rejects invalid appointment timestamp %s", (appointmentUpdatedAt) => {
    const input = standardFixture();
    input.requiredDirectors[0].appointmentUpdatedAt = appointmentUpdatedAt;
    expect(computeConsentCommitment(input)).toEqual(invalid);
  });

  it.each([
    { companyId: id(1).toUpperCase() },
    { companyId: id(1) + "\n" + id(2) },
    { approvalRevisionNumber: "17" },
    { approvalRevisionNumber: 17.5 },
    { approvalRevisionNumber: 0 },
    { approvalRevisionNumber: 2_147_483_648 },
    { version: 2 },
    { sourceMode: "unknown" },
    { requiredDirectors: new Array(2) },
  ])("rejects malformed identities, numbers and projections", (edit) => {
    expect(computeConsentCommitment({ ...standardFixture(), ...edit })).toEqual(
      invalid,
    );
  });

  it("rejects mixed modes, plaintext and plaintext digests", () => {
    const input = sealedFixture();
    const mixed = { ...input, sources: standardFixture().sources };
    expect(computeConsentCommitment(mixed)).toEqual(invalid);
    for (const edit of [
      { plaintext: Uint8Array.of(0x25) },
      { plaintextDigest: new Uint8Array(32) },
      { sealedContentBinding: "00".repeat(32) },
      { sealedContentBinding: new Uint8Array(31) },
    ]) {
      const sources = [{ ...input.sources[0], ...edit }, input.sources[1]];
      expect(computeConsentCommitment({ ...input, sources })).toEqual(invalid);
    }
  });

  it("rejects accessors, inheritance, proxies and extra keys", () => {
    const input = standardFixture();
    const getter = vi.fn(() => input.approvalId);
    const accessor = Object.defineProperty({ ...input }, "approvalId", {
      get: getter,
    });
    const inherited: unknown = Object.create(input);
    const trap = vi.fn(() => []);
    const proxy = new Proxy(input, { ownKeys: trap });
    const sources = Object.assign(input.sources.slice(), { [Symbol()]: true });
    for (const value of [accessor, inherited, proxy, { ...input, sources }]) {
      expect(computeConsentCommitment(value)).toEqual(invalid);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(trap).not.toHaveBeenCalled();
  });

  it("rejects nonprimitive scalar fields through both helpers", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const standard = standardFixture();
    const sealed = sealedFixture();
    const inputs = [
      { ...standard, approvalId: proxy },
      { ...standard, approvalRevisionNumber: proxy },
      {
        ...standard,
        requiredDirectors: [
          { ...standard.requiredDirectors[0], appointmentUpdatedAt: proxy },
          standard.requiredDirectors[1],
        ],
      },
      {
        ...standard,
        sources: [
          { ...standard.sources[0], documentVersionId: proxy },
          standard.sources[1],
        ],
      },
      {
        ...sealed,
        sources: [
          { ...sealed.sources[0], sealedArtifactVersionId: proxy },
          sealed.sources[1],
        ],
      },
    ];
    for (const input of inputs) {
      const expected =
        input.sourceMode === "sealed" ? sealedVector : standardVector;
      expect(computeConsentCommitment(input)).toEqual(invalid);
      expect(verifyConsentCommitment(input, expected)).toEqual(invalid);
    }
  });

  it("uses an independent digest and returns owned bytes", () => {
    const input = sealedFixture();
    const result = computeConsentCommitment(input);
    if (!result.success) {
      throw new Error("Synthetic fixture failed validation.");
    }
    input.sources[0].sealedContentBinding[31] ^= 1;
    expect(result.commitment).toEqual(sealedVector);
    expect(verifyConsentCommitment(input, sealedVector)).toEqual(mismatch);

    result.commitment.fill(0);
    expect(verifyConsentCommitment(sealedFixture(), sealedVector)).toEqual({
      success: true,
    });
    expect(verifyConsentCommitment(sealedFixture(), result.commitment)).toEqual(
      mismatch,
    );
    const short = sealedVector.subarray(1);
    expect(verifyConsentCommitment(sealedFixture(), short)).toEqual(invalid);
  });

  it("checks exact byte spans and rejects shared or detached views", () => {
    const input = sealedFixture();
    const backing = new Uint8Array(34);
    backing.set(sealedVector, 1);
    expect(verifyConsentCommitment(input, backing.subarray(1, 33))).toEqual({
      success: true,
    });

    const shared = new Uint8Array(new SharedArrayBuffer(32));
    shared.set(sealedVector);
    const buffer = new ArrayBuffer(32);
    const detached = new Uint8Array(buffer);
    structuredClone(buffer, { transfer: [buffer] });
    const [first, second] = input.sources;
    for (const view of [shared, detached]) {
      expect(verifyConsentCommitment(input, view)).toEqual(invalid);
      const sources = [{ ...first, sealedContentBinding: view }, second];
      expect(computeConsentCommitment({ ...input, sources })).toEqual(invalid);
    }
  });
});
