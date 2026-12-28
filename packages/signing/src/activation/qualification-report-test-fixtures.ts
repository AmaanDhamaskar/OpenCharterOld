// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from "node:crypto";
import type { KeyObject } from "node:crypto";

export function sha256(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export const runtimeSha256 = sha256(
  "opencharter:document-seal:runtime:openssl-3.5.10:" +
    "809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03:native-static-default-v1",
);
export const policySha256 = sha256(
  "opencharter:document-seal:qualification-policy:pkcs12-t24-v1:x509-t25-v1:cms-t37-v1:lifetime-capacity-t107-v1",
);
export const bundleSha256 = sha256("Synthetic protected bundle.");
export const otherSha256 = sha256("A different commitment.");

function hex(value: string) {
  return Buffer.from(value, "hex");
}

export function integer(value: bigint | number, bytes: number) {
  const bits = BigInt.asUintN(bytes * 8, BigInt(value));
  return hex(bits.toString(16).padStart(bytes * 2, "0"));
}

function tlv(tag: number, ...fields: Buffer[]) {
  const body = Buffer.concat(fields);
  const length = body.length;
  const size =
    length < 128
      ? Buffer.from([length])
      : length <= 255
        ? Buffer.from([0x81, length])
        : Buffer.concat([Buffer.from([0x82]), integer(length, 2)]);
  return Buffer.concat([Buffer.from([tag]), size, body]);
}

function name(commonName: string, tag = 0x0c) {
  return tlv(
    0x30,
    tlv(0x31, tlv(0x30, hex("0603550403"), tlv(tag, Buffer.from(commonName)))),
  );
}

function fixtureTime(year: number) {
  return tlv(0x17, Buffer.from(String(year).slice(2) + "0101000000Z"));
}

function keyId(key: KeyObject) {
  return hex(sha256(key.export({ type: "spki", format: "der" })));
}

type IssueCertificate = {
  serial: number;
  subject: string | Buffer;
  issuer: string | Buffer;
  publicKey: KeyObject;
  issuerKey: KeyObject;
  ca: boolean;
  years: readonly [number, number];
  subjectKeyId?: Buffer;
};

function issueCertificate({
  serial,
  subject,
  issuer,
  publicKey,
  issuerKey,
  ca,
  years: [start, end],
  subjectKeyId = keyId(publicKey),
}: IssueCertificate) {
  const signatureAlgorithm = hex("300d06092a864886f70d01010b0500");
  const basicConstraints = ca ? hex("30030101ff") : hex("3000");
  const keyUsage = ca ? hex("03020204") : hex("03020780");
  const extensions = tlv(
    0xa3,
    tlv(
      0x30,
      tlv(0x30, hex("0603551d130101ff"), tlv(0x04, basicConstraints)),
      tlv(0x30, hex("0603551d0f0101ff"), tlv(0x04, keyUsage)),
      tlv(0x30, hex("0603551d0e"), tlv(0x04, tlv(0x04, subjectKeyId))),
      tlv(
        0x30,
        hex("0603551d23"),
        tlv(0x04, tlv(0x30, tlv(0x80, keyId(createPublicKey(issuerKey))))),
      ),
    ),
  );
  const tbs = tlv(
    0x30,
    hex("a003020102"),
    tlv(0x02, integer(serial, 1)),
    signatureAlgorithm,
    typeof issuer === "string" ? name(issuer) : issuer,
    tlv(0x30, fixtureTime(start), fixtureTime(end)),
    typeof subject === "string" ? name(subject) : subject,
    publicKey.export({ type: "spki", format: "der" }),
    extensions,
  );
  const signature = sign("sha256", tbs, issuerKey);
  return {
    der: tlv(0x30, tbs, signatureAlgorithm, tlv(0x03, hex("00"), signature)),
    window: [
      BigInt(Date.UTC(start, 0, 1)) / 1000n,
      BigInt(Date.UTC(end, 0, 1)) / 1000n,
    ] as const,
  };
}

export type CertificateFixture = ReturnType<typeof issueCertificate>;

export function generateCertificates() {
  const rootKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const intermediateKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const leafKeys = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const root = issueCertificate({
    serial: 1,
    subject: "Synthetic root",
    issuer: "Synthetic root",
    publicKey: rootKeys.publicKey,
    issuerKey: rootKeys.privateKey,
    ca: true,
    years: [1967, 2030],
  });
  const intermediate = issueCertificate({
    serial: 2,
    subject: "Synthetic intermediate",
    issuer: "Synthetic root",
    publicKey: intermediateKeys.publicKey,
    issuerKey: rootKeys.privateKey,
    ca: true,
    years: [1970, 2027],
  });
  const leafTemplate = {
    subject: "Synthetic leaf",
    publicKey: leafKeys.publicKey,
    ca: false,
    years: [1968, 2028],
  } as const;
  const leaf = issueCertificate({
    ...leafTemplate,
    serial: 3,
    issuer: "Synthetic intermediate",
    issuerKey: intermediateKeys.privateKey,
  });
  const selfSigned = issueCertificate({
    ...leafTemplate,
    serial: 4,
    issuer: "Synthetic leaf",
    issuerKey: leafKeys.privateKey,
  });
  const crossed = issueCertificate({
    serial: 5,
    subjectKeyId: keyId(intermediateKeys.publicKey),
    subject: "Synthetic intermediate",
    issuer: "Synthetic root",
    publicKey: rootKeys.publicKey,
    issuerKey: rootKeys.privateKey,
    ca: true,
    years: [1970, 2027],
  });
  const selfSignedEquivalentNames = issueCertificate({
    ...leafTemplate,
    serial: 6,
    subject: name("  SYNTHETIC  LEAF ", 0x13),
    issuer: "synthetic leaf",
    issuerKey: leafKeys.privateKey,
  });
  const twinKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const issuerTwin = issueCertificate({
    serial: 7,
    subject: "synthetic ROOT",
    issuer: "Synthetic intermediate",
    publicKey: twinKeys.publicKey,
    issuerKey: intermediateKeys.privateKey,
    ca: true,
    years: [1970, 2027],
  });
  const leafWithCompetingIssuers = issueCertificate({
    ...leafTemplate,
    serial: 8,
    issuer: "Synthetic root",
    issuerKey: twinKeys.privateKey,
  });
  const spki = tlv(
    0x30,
    hex("300d06092a864886f70d0101010500"),
    tlv(
      0x03,
      hex("00"),
      leafKeys.publicKey.export({ type: "pkcs1", format: "der" }),
    ),
  );
  return {
    leaf,
    intermediate,
    root,
    selfSigned,
    crossed,
    selfSignedEquivalentNames,
    competingIssuerPath: [
      leafWithCompetingIssuers,
      issuerTwin,
      intermediate,
      root,
    ],
    keySha256: sha256(spki),
  };
}

type ReportFixture = {
  certificates: readonly CertificateFixture[];
  keySha256: string;
  time: bigint;
  capacity: number;
  bundle: string;
  runtime: string;
  policy: string;
};

const reportDomain = "opencharter:document-seal:qualification-report:v1\0";
const setDomain = "opencharter:document-seal:certificate-set:v1\0";

export const reportOffsets = {
  time: reportDomain.length,
  profile: reportDomain.length + 8,
  outcome: reportDomain.length + 9,
  capacity: reportDomain.length + 10,
  leaf: reportDomain.length + 14 + 32,
  set: reportDomain.length + 14 + 5 * 32,
  setDomain: reportDomain.length + 14 + 6 * 32,
  count: reportDomain.length + 14 + 6 * 32 + setDomain.length,
};

export function encodeReport({
  certificates,
  keySha256,
  time = 0n,
  capacity = 4096,
  bundle = bundleSha256,
  runtime = runtimeSha256,
  policy = policySha256,
}: Pick<ReportFixture, "certificates" | "keySha256"> & Partial<ReportFixture>) {
  const certificateSet = Buffer.concat([
    Buffer.from(setDomain, "ascii"),
    integer(certificates.length, 1),
    ...certificates.flatMap(({ der }) => [integer(der.length, 4), der]),
  ]);
  return Buffer.concat([
    Buffer.from(reportDomain, "ascii"),
    integer(time, 8),
    integer(1, 1),
    integer(1, 1),
    integer(capacity, 4),
    hex(bundle),
    hex(sha256(certificates[0]?.der ?? Buffer.alloc(0))),
    hex(keySha256),
    hex(runtime),
    hex(policy),
    hex(sha256(certificateSet)),
    certificateSet,
    ...certificates.flatMap(({ window }) =>
      window.map((seconds) => integer(seconds, 8)),
    ),
  ]);
}
