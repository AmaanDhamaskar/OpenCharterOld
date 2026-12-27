// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  BitString,
  Integer,
  Null,
  ObjectIdentifier,
  OctetString,
  Sequence,
  UTCTime,
  Utf8String,
  fromBER,
  fromDER,
} from "asn1js";
import {
  AlgorithmIdentifier,
  Attribute,
  AttributeTypeAndValue,
  Certificate,
  ContentInfo,
  CryptoEngine,
  EncapsulatedContentInfo,
  GeneralName,
  IssuerAndSerialNumber,
  PublicKeyInfo,
  RelativeDistinguishedNames,
  SignedAndUnsignedAttributes,
  SignedData,
  SignerInfo,
  Time,
} from "pkijs";
import { describe, expect, it, vi } from "vitest";
import { PDF_SEAL_DER_CAPACITY } from "./seal-reservation.ts";

const sha256 = "2.16.840.1.101.3.4.2.1";
const rsa = "1.2.840.113549.1.1.1";
const sha256WithRsa = "1.2.840.113549.1.1.11";
const contentType = "1.2.840.113549.1.9.3";
const messageDigest = "1.2.840.113549.1.9.4";
const signingTime = "1.2.840.113549.1.9.5";
const signingCertificateV2 = "1.2.840.113549.1.9.16.2.47";
const fixtureTime = new Date("2026-01-02T00:00:00Z");
const coveredBytes = new TextEncoder().encode("Synthetic detached content");
const bounds = {
  maxDepth: 24,
  maxNodes: 512,
  maxContentLength: PDF_SEAL_DER_CAPACITY,
};

const require = createRequire(import.meta.url);

function installedVersion(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")).version;
}

// The modulus is fabricated public data and the two signatures are zero-filled.
// The certificate tests parsing and public-key import only.
function makeSyntheticCertificate(): Certificate {
  const name = new RelativeDistinguishedNames({
    typesAndValues: [
      new AttributeTypeAndValue({
        type: "2.5.4.3",
        value: new Utf8String({ value: "Synthetic CMS fixture" }),
      }),
    ],
  });
  const modulus = new Uint8Array(385).fill(0xa7, 1);
  const publicKey = new Sequence({
    value: [
      new Integer({ valueHex: modulus.buffer }),
      new Integer({ value: 65537 }),
    ],
  });
  const signatureAlgorithm = new AlgorithmIdentifier({
    algorithmId: sha256WithRsa,
    algorithmParams: new Null(),
  });

  return new Certificate({
    version: 2,
    serialNumber: new Integer({ value: 1 }),
    signature: signatureAlgorithm,
    issuer: name,
    subject: name,
    notBefore: new Time({ value: fixtureTime }),
    notAfter: new Time({ value: new Date("2026-01-03T00:00:00Z") }),
    subjectPublicKeyInfo: new PublicKeyInfo({
      algorithm: new AlgorithmIdentifier({
        algorithmId: rsa,
        algorithmParams: new Null(),
      }),
      subjectPublicKey: new BitString({ valueHex: publicKey.toBER() }),
    }),
    signatureAlgorithm,
    signatureValue: new BitString({ valueHex: new ArrayBuffer(384) }),
  });
}

async function makeDetachedFixture(): Promise<Uint8Array<ArrayBuffer>> {
  const certificateDer = makeSyntheticCertificate().toSchema(true).toBER();
  const certificate = Certificate.fromBER(certificateDer);
  const certificateHash = await crypto.subtle.digest("SHA-256", certificateDer);
  const contentHash = await crypto.subtle.digest("SHA-256", coveredBytes);
  const issuerSerial = new Sequence({
    value: [
      new Sequence({
        value: [
          new GeneralName({ type: 4, value: certificate.issuer }).toSchema(),
        ],
      }),
      certificate.serialNumber,
    ],
  });
  const identifier = new Sequence({
    value: [new OctetString({ valueHex: certificateHash }), issuerSerial],
  });
  const certificateBinding = new Sequence({
    value: [new Sequence({ value: [identifier] })],
  });
  const attributes = [
    new Attribute({
      type: contentType,
      values: [new ObjectIdentifier({ value: ContentInfo.DATA })],
    }),
    new Attribute({
      type: messageDigest,
      values: [new OctetString({ valueHex: contentHash })],
    }),
    new Attribute({
      type: signingTime,
      values: [new UTCTime({ valueDate: fixtureTime })],
    }),
    new Attribute({
      type: signingCertificateV2,
      values: [certificateBinding],
    }),
  ];
  const digestAlgorithm = new AlgorithmIdentifier({ algorithmId: sha256 });
  const fixture = new SignedData({
    version: 1,
    digestAlgorithms: [digestAlgorithm],
    encapContentInfo: new EncapsulatedContentInfo({
      eContentType: ContentInfo.DATA,
    }),
    certificates: [certificate],
    signerInfos: [
      new SignerInfo({
        version: 1,
        sid: new IssuerAndSerialNumber({
          issuer: certificate.issuer,
          serialNumber: certificate.serialNumber,
        }),
        digestAlgorithm,
        signatureAlgorithm: new AlgorithmIdentifier({
          algorithmId: rsa,
          algorithmParams: new Null(),
        }),
        signedAttrs: new SignedAndUnsignedAttributes({
          type: 0,
          attributes,
        }),
        signature: new OctetString({ valueHex: new ArrayBuffer(384) }),
      }),
    ],
  });
  const outer = new ContentInfo({
    contentType: ContentInfo.SIGNED_DATA,
    content: fixture.toSchema(true),
  });
  return new Uint8Array(outer.toSchema().toBER());
}

function readFixture(bytes: Uint8Array<ArrayBuffer>): SignedData {
  if (bytes.byteLength === 0 || bytes.byteLength > PDF_SEAL_DER_CAPACITY) {
    throw new Error("Invalid synthetic CMS");
  }
  try {
    const parsed = fromDER(bytes, bounds);
    if (parsed.offset === bytes.byteLength) {
      const info = new ContentInfo({ schema: parsed.result });
      if (info.contentType === ContentInfo.SIGNED_DATA) {
        return new SignedData({ schema: info.content });
      }
    }
  } catch {
    // Keep decoder diagnostics out of test output.
  }
  throw new Error("Invalid synthetic CMS");
}

async function verifyFixture(
  fixture: SignedData,
  covered: Uint8Array<ArrayBuffer>,
  engine: CryptoEngine,
): Promise<"rejected" | "invalid signature" | "unexpected success"> {
  const data = covered.slice().buffer;
  const verified = await fixture
    .verify({ signer: 0, data, checkChain: false }, engine)
    .catch(() => undefined);
  if (verified === false) {
    return "invalid signature";
  }
  return verified === undefined ? "rejected" : "unexpected success";
}

describe("browser CMS development inputs", () => {
  it("loads the exact public ESM modules with the same ASN.1 peer", () => {
    const pkijs = require.resolve("pkijs/package.json");
    const asn1js = require.resolve("asn1js/package.json");
    expect(installedVersion(pkijs)).toBe("4.0.1");
    expect(installedVersion(asn1js)).toBe("4.1.0");
    expect(createRequire(pkijs).resolve("asn1js/package.json") === asn1js).toBe(
      true,
    );
  });

  it("reaches Web Crypto with a bounded, invalid CMS", async () => {
    const fixture = readFixture(await makeDetachedFixture());
    expect(fixture.encapContentInfo.eContentType).toBe(ContentInfo.DATA);
    expect(fixture.encapContentInfo.eContent === undefined).toBe(true);
    expect(fixture.signerInfos.length).toBe(1);
    expect(fixture.certificates?.length).toBe(1);
    const signer = fixture.signerInfos[0];
    expect(signer.sid instanceof IssuerAndSerialNumber).toBe(true);
    expect(signer.digestAlgorithm.algorithmId).toBe(sha256);
    expect(signer.signatureAlgorithm.algorithmId).toBe(rsa);
    expect(
      signer.signedAttrs?.attributes.map((attr) => attr.type).sort(),
    ).toEqual(
      [contentType, messageDigest, signingTime, signingCertificateV2].sort(),
    );

    const engine = new CryptoEngine({ name: "webcrypto", crypto });
    const verify = vi.spyOn(engine, "verify");
    expect(await verifyFixture(fixture, coveredBytes, engine)).toBe(
      "invalid signature",
    );
    expect(verify.mock.calls.length).toBe(1);
    verify.mockClear();
    const changed = coveredBytes.slice();
    changed[0] ^= 1;
    expect(await verifyFixture(fixture, changed, engine)).toBe("rejected");
    expect(verify.mock.calls.length).toBe(0);
  });

  it("rejects malformed DER and exhausted input budgets", async () => {
    const valid = await makeDetachedFixture();
    const trailing = new Uint8Array(valid.byteLength + 1);
    trailing.set(valid);
    const indefinite = Uint8Array.of(0x30, 0x80, 0x05, 0x00, 0x00, 0x00);
    expect(fromBER(indefinite).offset).toBe(indefinite.byteLength);
    expect(fromDER(indefinite, bounds).offset).toBe(-1);
    expect(fromDER(valid, { ...bounds, maxDepth: 1 }).offset).toBe(-1);
    expect(fromDER(valid, { ...bounds, maxNodes: 2 }).offset).toBe(-1);
    for (const bytes of [
      valid.subarray(0, -1),
      trailing,
      indefinite,
      new Uint8Array(PDF_SEAL_DER_CAPACITY + 1),
    ]) {
      expect(() => readFixture(bytes)).toThrow("Invalid synthetic CMS");
    }
  });
});
