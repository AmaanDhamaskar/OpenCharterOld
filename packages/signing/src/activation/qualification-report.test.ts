// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  bundleSha256,
  encodeReport,
  generateCertificates,
  integer,
  otherSha256,
  policySha256,
  reportOffsets,
  runtimeSha256,
  sha256,
} from "./qualification-report-test-fixtures.ts";
import {
  compareSealQualificationReports,
  readSealQualificationReport,
} from "./qualification-report.ts";

let certs: ReturnType<typeof generateCertificates>;
let path: Parameters<typeof encodeReport>[0]["certificates"];

beforeAll(() => {
  certs = generateCertificates();
  path = [certs.leaf, certs.intermediate, certs.root];
});

function report(options: Partial<Parameters<typeof encodeReport>[0]> = {}) {
  return encodeReport({
    certificates: path,
    keySha256: certs.keySha256,
    ...options,
  });
}

function checked(bytes: Buffer) {
  return readSealQualificationReport(
    bytes,
    sha256(bytes),
    runtimeSha256,
    policySha256,
  );
}

describe("readSealQualificationReport", () => {
  it("projects only exact candidate facts from an ordered certificate path", () => {
    const bytes = report();
    const result = checked(bytes);
    expect(result).toEqual({
      ownerCandidate: {
        leafPinSha256: sha256(certs.leaf.der),
        candidateExpiresAtMs: (certs.leaf.window[1] * 1000n).toString(),
        sealProfile: "pdf-seal-v1",
        bundleSha256,
        certificateSetSha256: bytes
          .subarray(reportOffsets.set, reportOffsets.setDomain)
          .toString("hex"),
        qualificationReportSha256: sha256(bytes),
      },
      keyIdentitySha256: certs.keySha256,
      runtimeSha256,
      policySha256,
      qualifiedAtMs: 0n,
      cmsDerUpperBound: 4096,
      windows: path.map(({ window: [notBeforeSeconds, notAfterSeconds] }) => ({
        notBeforeSeconds,
        notAfterSeconds,
      })),
    });
    expect(result?.windows[0].notBeforeSeconds).toBe(-63_158_400n);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result?.ownerCandidate)).toBe(true);
    expect(Object.isFrozen(result?.windows)).toBe(true);
    expect(result?.windows.every(Object.isFrozen)).toBe(true);
  });

  it("accepts a self-signed leaf and keeps the same public key identity across reissuance", () => {
    const result = checked(report({ certificates: [certs.selfSigned] }));
    expect(result?.keyIdentitySha256).toBe(certs.keySha256);
    expect(result?.ownerCandidate.leafPinSha256).toBe(
      sha256(certs.selfSigned.der),
    );
    expect(result?.windows).toHaveLength(1);
    const extraCertificate = report({
      certificates: [certs.selfSigned, certs.root],
    });
    expect(checked(extraCertificate)).toBeNull();
  });

  it("accepts a self-signed leaf whose names have equivalent T25 encodings", () => {
    const fixture = certs.selfSignedEquivalentNames;
    const leaf = new X509Certificate(fixture.der);
    expect(leaf.subject).not.toBe(leaf.issuer);
    expect(leaf.verify(leaf.publicKey)).toBe(true);
    const result = checked(report({ certificates: [fixture] }));
    expect(result?.ownerCandidate.leafPinSha256).toBe(sha256(fixture.der));
  });

  it("rejects competing T25 issuer names even when key identifiers pick one", () => {
    const certificates = certs.competingIssuerPath;
    const path = certificates.map(({ der }) => new X509Certificate(der));
    for (let index = 0; index < path.length - 1; index++) {
      const child = path[index];
      const issuer = path[index + 1];
      expect(child.checkIssued(issuer)).toBe(true);
      expect(child.verify(issuer.publicKey)).toBe(true);
    }
    expect(path[0].checkIssued(path[path.length - 1])).toBe(false);
    expect(checked(report({ certificates }))).toBeNull();
  });

  it("requires the report commitment and the known runtime and policy pins", () => {
    const bytes = report();
    const digest = sha256(bytes);
    for (const [commitment, runtime, policy] of [
      [otherSha256, runtimeSha256, policySha256],
      [digest + "\n", runtimeSha256, policySha256],
      [digest, undefined, policySha256],
      [digest, runtimeSha256, undefined],
    ]) {
      expect(
        readSealQualificationReport(bytes, commitment, runtime, policy),
      ).toBeNull();
    }
    for (const [runtime, policy] of [
      [otherSha256, policySha256],
      [runtimeSha256, otherSha256],
    ]) {
      const unknownProfile = report({ runtime, policy });
      expect(checked(unknownProfile)).toBeNull();
      expect(
        readSealQualificationReport(
          unknownProfile,
          sha256(unknownProfile),
          runtime,
          policy,
        ),
      ).toBeNull();
    }
  });

  it("rejects crossed, duplicate, reordered and incomplete paths despite recomputed commitments", () => {
    for (const certificates of [
      [certs.leaf, certs.crossed, certs.root],
      [certs.leaf, certs.intermediate, certs.intermediate, certs.root],
      [certs.leaf, certs.root, certs.intermediate],
      [certs.leaf, certs.root],
      [certs.leaf, certs.intermediate],
      [certs.leaf],
      [certs.root],
      [],
      Array.from({ length: 9 }, () => certs.leaf),
    ]) {
      expect(checked(report({ certificates }))).toBeNull();
    }
  });

  it("requires the platform's exact certificate bytes and every validity observation", () => {
    for (const der of [
      Buffer.concat([certs.intermediate.der, Buffer.from([0])]),
      Buffer.from(
        "-----BEGIN CERTIFICATE-----\n" +
          certs.intermediate.der.toString("base64") +
          "\n-----END CERTIFICATE-----\n",
      ),
      Buffer.from([0x30, 0x00]),
      Buffer.alloc(0),
    ]) {
      const altered = { ...certs.intermediate, der };
      const bytes = report({ certificates: [certs.leaf, altered, certs.root] });
      expect(checked(bytes)).toBeNull();
    }
    const oversizedLeaf = { ...certs.leaf, der: Buffer.alloc(65_537) };
    expect(checked(report({ certificates: [oversizedLeaf] }))).toBeNull();
    for (const window of [
      [certs.intermediate.window[0] - 1n, certs.intermediate.window[1]],
      [certs.intermediate.window[0], certs.intermediate.window[1] + 1n],
      [-62_167_219_201n, certs.intermediate.window[1]],
      [certs.intermediate.window[0], 253_402_300_800n],
      [0n, 0n],
    ] as const) {
      const altered = { ...certs.intermediate, window };
      const bytes = report({ certificates: [certs.leaf, altered, certs.root] });
      expect(checked(bytes)).toBeNull();
    }
    expect(checked(report({ keySha256: otherSha256 }))).toBeNull();
  });

  it("separately checks leaf and certificate set commitments under a recomputed report digest", () => {
    for (const offset of [reportOffsets.leaf, reportOffsets.set]) {
      const bytes = report();
      Buffer.from(otherSha256, "hex").copy(bytes, offset);
      expect(checked(bytes)).toBeNull();
    }
  });

  it("enforces inclusive start and exclusive end at exact whole seconds", () => {
    const end = certs.intermediate.window[1] * 1000n;
    expect(certs.intermediate.window[0]).toBe(0n);
    expect(checked(report({ time: 0n }))).not.toBeNull();
    expect(checked(report({ time: end - 1000n }))).not.toBeNull();
    expect(checked(report({ time: end }))).toBeNull();
    expect(checked(report({ time: end - 1n }))).toBeNull();
    expect(checked(report({ time: -1000n }))).toBeNull();
    expect(checked(report({ time: 253_402_300_800_000n }))).toBeNull();
  });

  it("rejects malformed domains, fields, bounds and exact lengths", () => {
    const original = report();
    for (const [offset, replacement] of [
      [0, integer(0, 1)],
      [reportOffsets.profile, integer(2, 1)],
      [reportOffsets.outcome, integer(0, 1)],
      [reportOffsets.setDomain, integer(0, 1)],
      [reportOffsets.count, integer(255, 1)],
      [reportOffsets.count + 1, integer(0xffffffff, 4)],
    ] as const) {
      const corrupt = Buffer.from(original);
      replacement.copy(corrupt, offset);
      expect(checked(corrupt)).toBeNull();
    }
    for (const bytes of [
      original.subarray(0, reportOffsets.capacity),
      original.subarray(0, original.length - 16),
      original.subarray(0, original.length - 1),
      Buffer.concat([original, Buffer.from([0])]),
      Buffer.alloc(66_049),
      Buffer.alloc(0),
    ]) {
      expect(checked(bytes)).toBeNull();
    }
    expect(checked(report({ capacity: 0 }))).toBeNull();
    expect(checked(report({ capacity: 32_769 }))).toBeNull();
    for (const capacity of [1, 32_768]) {
      expect(checked(report({ capacity }))?.cmsDerUpperBound).toBe(capacity);
    }
  });

  it("owns the exact input view and returns a fixed denial for unsupported input", () => {
    class HostileView extends Uint8Array {
      override get byteLength(): number {
        throw new Error("Do not read view properties");
      }
    }
    const source = report();
    const wrapped = new ArrayBuffer(source.length + 2);
    const view = new HostileView(wrapped, 1, source.length);
    view.set(source);
    const digest = sha256(source);
    const result = readSealQualificationReport(
      view,
      digest,
      runtimeSha256,
      policySha256,
    );
    view.fill(0);
    expect(result?.ownerCandidate.qualificationReportSha256).toBe(digest);
    expect(result?.ownerCandidate.leafPinSha256).toBe(sha256(certs.leaf.der));
    const shared = new Uint8Array(new SharedArrayBuffer(source.length));
    shared.set(source);
    for (const input of [
      view,
      new Proxy(source, {}),
      shared,
      source.buffer,
      null,
    ]) {
      expect(
        readSealQualificationReport(input, digest, runtimeSha256, policySha256),
      ).toBeNull();
    }
  });
});

describe("compareSealQualificationReports", () => {
  it("retains the original T103 candidate and preserves the independently checked fresh time and digest", () => {
    const original = report();
    const replacement = report({ time: 1000n });
    const retained = checked(original);
    const fresh = checked(replacement);
    const result = compareSealQualificationReports(retained, fresh);
    expect(result).toEqual({
      retained,
      freshQualifiedAtMs: 1000n,
      freshQualificationReportSha256: sha256(replacement),
    });
    expect(result?.retained.ownerCandidate.qualificationReportSha256).toBe(
      sha256(original),
    );
    expect(result?.retained.qualifiedAtMs).toBe(0n);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("compares candidate facts without authenticating freshness or the attempt", () => {
    const same = checked(report());
    const independentlyChecked = checked(report());
    expect(
      compareSealQualificationReports(same, independentlyChecked),
    ).not.toBeNull();
    expect(compareSealQualificationReports(same, same)).toBeNull();
    expect(compareSealQualificationReports({ ...same }, same)).toBeNull();
    expect(compareSealQualificationReports(same, new Proxy({}, {}))).toBeNull();
    for (const other of [
      report({ bundle: otherSha256 }),
      report({ capacity: 4097 }),
      report({ certificates: [certs.selfSigned] }),
    ]) {
      const fresh = checked(other);
      expect(fresh).not.toBeNull();
      expect(compareSealQualificationReports(same, fresh)).toBeNull();
    }
  });
});
