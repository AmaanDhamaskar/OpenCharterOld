// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, createPublicKey, X509Certificate } from "node:crypto";
import {
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
} from "../pdf/seal-reservation.ts";
import { snapshotBytes } from "./bytes.ts";
import { certificateNames } from "./certificate-names.ts";
import {
  certificateSetProfile,
  certificateSetSha256,
} from "./certificate-set.ts";
import type { OwnerDecision } from "./owner-decision.ts";

const reportDomain = Buffer.from(
  "opencharter:document-seal:qualification-report:v1\0",
  "ascii",
);
const setDomain = Buffer.from(certificateSetProfile.domain, "ascii");
const maxReportBytes = 66_048;
const maxTimeSeconds = 253_402_300_799n;
const minCertificateSeconds = -62_167_219_200n;
const millisecondsPerSecond = 1_000n;
const runtimeIdentity = sha256(
  "opencharter:document-seal:runtime:openssl-3.5.10:" +
    "809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03:native-static-default-v1",
);
const policyIdentity = sha256(
  "opencharter:document-seal:qualification-policy:pkcs12-t24-v1:x509-t25-v1:cms-t37-v1:lifetime-capacity-t107-v1",
);

type OwnerCandidate = Readonly<
  Pick<
    Extract<OwnerDecision, { operation: "setup" }>,
    | "leafPinSha256"
    | "candidateExpiresAtMs"
    | "sealProfile"
    | "bundleSha256"
    | "certificateSetSha256"
    | "qualificationReportSha256"
  >
>;

type CertificateWindow = Readonly<{
  notBeforeSeconds: bigint;
  notAfterSeconds: bigint;
}>;

declare const checkedReport: unique symbol;
export type CheckedSealQualificationReport = Readonly<{
  ownerCandidate: OwnerCandidate;
  qualifiedAtMs: bigint;
  keyIdentitySha256: string;
  runtimeSha256: string;
  policySha256: string;
  cmsDerUpperBound: number;
  windows: readonly CertificateWindow[];
  [checkedReport]: true;
}>;

const checkedReports = new WeakSet<CheckedSealQualificationReport>();

function sha256(input: Buffer | string) {
  return createHash("sha256").update(input).digest("hex");
}

function deny(): never {
  throw new TypeError();
}

function checkPath(path: readonly X509Certificate[]) {
  const names = path.map((certificate) => certificateNames(certificate.raw));
  const root = path[path.length - 1];
  const rootNames = names[names.length - 1];
  if (
    rootNames.issuer !== rootNames.subject ||
    (path.length > 1 && !root.checkIssued(root)) ||
    !root.verify(root.publicKey)
  ) {
    deny();
  }

  for (let index = 0; index < path.length - 1; index++) {
    const child = path[index];
    const issuer = path[index + 1];
    const childNames = names[index];
    if (
      childNames.issuer === childNames.subject ||
      childNames.issuer !== names[index + 1].subject ||
      names.some(
        (other, candidate) =>
          candidate > 0 &&
          candidate !== index + 1 &&
          childNames.issuer === other.subject,
      ) ||
      !child.checkIssued(issuer) ||
      !child.verify(issuer.publicKey)
    ) {
      deny();
    }
  }
}

function canonicalRsaIdentity(leaf: X509Certificate) {
  const key = leaf.publicKey;
  const details = key.asymmetricKeyDetails;
  if (
    key.asymmetricKeyType !== "rsa" ||
    details?.modulusLength === undefined ||
    details.modulusLength < 3072 ||
    details.modulusLength > 4096 ||
    details.publicExponent !== 65537n
  ) {
    deny();
  }
  const { n, e } = key.export({ format: "jwk" });
  const canonical = createPublicKey({
    key: { kty: "RSA", n, e },
    format: "jwk",
  });
  return sha256(canonical.export({ type: "spki", format: "der" }));
}

/** Check exact version-1 bytes against independently authenticated evidence. */
export function readSealQualificationReport(
  input: unknown,
  expectedReportSha256: unknown,
  expectedRuntimeSha256: unknown,
  expectedPolicySha256: unknown,
): CheckedSealQualificationReport | null {
  try {
    const bytes = snapshotBytes(input, maxReportBytes);
    const reportSha256 = sha256(bytes);
    if (
      expectedReportSha256 !== reportSha256 ||
      expectedRuntimeSha256 !== runtimeIdentity ||
      expectedPolicySha256 !== policyIdentity
    ) {
      return null;
    }

    let offset = 0;
    function take(length: number) {
      const end = offset + length;
      if (end > bytes.length) {
        deny();
      }
      const field = bytes.subarray(offset, end);
      offset = end;
      return field;
    }
    if (!take(reportDomain.length).equals(reportDomain)) {
      return null;
    }
    const qualifiedAtMs = take(8).readBigUInt64BE();
    const evaluationSeconds = qualifiedAtMs / millisecondsPerSecond;
    const profile = take(1)[0];
    const outcome = take(1)[0];
    const cmsDerUpperBound = take(4).readUInt32BE();
    if (
      evaluationSeconds > maxTimeSeconds ||
      qualifiedAtMs % millisecondsPerSecond !== 0n ||
      profile !== 1 ||
      outcome !== 1 ||
      cmsDerUpperBound < 1 ||
      cmsDerUpperBound > PDF_SEAL_DER_CAPACITY
    ) {
      return null;
    }
    const bundleSha256 = take(32).toString("hex");
    const leafPinSha256 = take(32).toString("hex");
    const keyIdentitySha256 = take(32).toString("hex");
    const runtimeSha256 = take(32).toString("hex");
    const policySha256 = take(32).toString("hex");
    const setSha256 = take(32).toString("hex");
    if (
      runtimeSha256 !== expectedRuntimeSha256 ||
      policySha256 !== expectedPolicySha256 ||
      !take(setDomain.length).equals(setDomain)
    ) {
      return null;
    }

    const count = take(1)[0];
    if (count < 1 || count > certificateSetProfile.maxCertificates) {
      return null;
    }
    const certificates: Buffer[] = [];
    let remainingDer = certificateSetProfile.maxDerBytes;
    for (let index = 0; index < count; index++) {
      const length = take(4).readUInt32BE();
      if (length === 0 || length > remainingDer) {
        deny();
      }
      certificates.push(take(length));
      remainingDer -= length;
    }
    if (
      bytes.length - offset !== count * 16 ||
      certificateSetSha256(certificates) !== setSha256 ||
      sha256(certificates[0]) !== leafPinSha256
    ) {
      return null;
    }

    const path: X509Certificate[] = [];
    const windows = certificates.map((der, index) => {
      const notBeforeSeconds = take(8).readBigInt64BE();
      const notAfterSeconds = take(8).readBigInt64BE();
      if (
        notBeforeSeconds < minCertificateSeconds ||
        notBeforeSeconds > evaluationSeconds ||
        notAfterSeconds <= evaluationSeconds ||
        notAfterSeconds > maxTimeSeconds
      ) {
        deny();
      }
      const cert = new X509Certificate(der);
      const expectedCa = index > 0;
      const startMs = Number(notBeforeSeconds * millisecondsPerSecond);
      const endMs = Number(notAfterSeconds * millisecondsPerSecond);
      if (
        !cert.raw.equals(der) ||
        cert.ca !== expectedCa ||
        cert.validFromDate.getTime() !== startMs ||
        cert.validToDate.getTime() !== endMs
      ) {
        deny();
      }
      path.push(cert);
      return Object.freeze({ notBeforeSeconds, notAfterSeconds });
    });
    checkPath(path);
    if (canonicalRsaIdentity(path[0]) !== keyIdentitySha256) {
      return null;
    }

    const ownerCandidate: OwnerCandidate = Object.freeze({
      leafPinSha256,
      candidateExpiresAtMs: (
        windows[0].notAfterSeconds * millisecondsPerSecond
      ).toString(),
      sealProfile: PDF_SEAL_PROFILE_V1,
      bundleSha256,
      certificateSetSha256: setSha256,
      qualificationReportSha256: reportSha256,
    });
    const result = Object.freeze({
      ownerCandidate,
      qualifiedAtMs,
      keyIdentitySha256,
      runtimeSha256,
      policySha256,
      cmsDerUpperBound,
      windows: Object.freeze(windows),
    }) as CheckedSealQualificationReport;
    checkedReports.add(result);
    return result;
  } catch {
    return null;
  }
}

/** Recognize a report checked by the reader in this process. */
export function isCheckedSealQualificationReport(
  input: unknown,
): input is CheckedSealQualificationReport {
  return checkedReports.has(input as CheckedSealQualificationReport);
}

/** Compare candidate facts only. The caller binds the fresh time and attempt. */
export function compareSealQualificationReports(
  retained: unknown,
  fresh: unknown,
) {
  if (
    retained === fresh ||
    !isCheckedSealQualificationReport(retained) ||
    !isCheckedSealQualificationReport(fresh)
  ) {
    return null;
  }
  const approved = retained.ownerCandidate;
  const staged = fresh.ownerCandidate;
  if (
    approved.leafPinSha256 !== staged.leafPinSha256 ||
    approved.candidateExpiresAtMs !== staged.candidateExpiresAtMs ||
    approved.sealProfile !== staged.sealProfile ||
    approved.bundleSha256 !== staged.bundleSha256 ||
    approved.certificateSetSha256 !== staged.certificateSetSha256 ||
    retained.keyIdentitySha256 !== fresh.keyIdentitySha256 ||
    retained.runtimeSha256 !== fresh.runtimeSha256 ||
    retained.policySha256 !== fresh.policySha256 ||
    retained.cmsDerUpperBound !== fresh.cmsDerUpperBound ||
    retained.windows.length !== fresh.windows.length ||
    !retained.windows.every(
      (window, index) =>
        window.notBeforeSeconds === fresh.windows[index].notBeforeSeconds &&
        window.notAfterSeconds === fresh.windows[index].notAfterSeconds,
    )
  ) {
    return null;
  }

  return Object.freeze({
    retained,
    freshQualifiedAtMs: fresh.qualifiedAtMs,
    freshQualificationReportSha256: staged.qualificationReportSha256,
  });
}
