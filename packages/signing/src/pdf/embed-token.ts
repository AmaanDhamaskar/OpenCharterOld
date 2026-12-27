// SPDX-License-Identifier: AGPL-3.0-or-later

import { snapshotPdfBytes } from "./bytes.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  PdfSealCoverageError,
  verifyCandidatePdfSealCoverage,
  verifyIssuedPdfSealCoverage,
} from "./seal-coverage.ts";
import {
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
  PDF_SEAL_TOKEN_LENGTH,
  verifyIssuedSealReservation,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

type EmbeddingExpectation = Readonly<{
  mode: "standard" | "sealed";
  remainingSetBytes: number;
  candidateByteLength: number;
  candidateFileSha256: string;
  coveredSha256: string;
  profile: string;
  tokenSha256: string;
}>;

type EmbeddedPdfSeal = Readonly<{
  pdf: Blob;
  coveredSha256: string;
  tokenSha256: string;
  fileSha256: string;
}>;

export class PdfSealEmbeddingError extends Error {
  readonly code: PdfSealCoverageError["code"];

  constructor(code: PdfSealEmbeddingError["code"]) {
    super(code);
    this.name = "PdfSealEmbeddingError";
    this.code = code;
  }
}

function verificationFailed(): never {
  throw new PdfSealEmbeddingError("verification_failed");
}

function isSha256(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 64 &&
    /^[0-9a-f]{64}$/.test(value)
  );
}

function blobSize(candidate: unknown): number {
  try {
    // Read the Blob's actual size without consulting instance properties.
    return Reflect.get(Blob.prototype, "size", candidate) as number;
  } catch {
    return verificationFailed();
  }
}

/** Embed receipt-bound bytes into the exact frozen T54 Blob in an isolated job. */
export async function embedIssuedPdfSeal(
  candidate: unknown,
  issuedToken: unknown,
  validatedDer: unknown,
  expectation: EmbeddingExpectation,
): Promise<EmbeddedPdfSeal> {
  let original: Uint8Array<ArrayBuffer> | undefined;
  let completed: Uint8Array<ArrayBuffer> | undefined;
  let token: Uint8Array<ArrayBuffer> | undefined;
  let der: Uint8Array<ArrayBuffer> | undefined;
  try {
    const {
      mode,
      remainingSetBytes,
      candidateByteLength,
      candidateFileSha256,
      coveredSha256,
      profile,
      tokenSha256,
    } = expectation;
    if (
      (mode !== "standard" && mode !== "sealed") ||
      !Number.isSafeInteger(remainingSetBytes) ||
      remainingSetBytes < 0 ||
      remainingSetBytes > pdfProcessingLimits.bytesPerSet ||
      profile !== PDF_SEAL_PROFILE_V1 ||
      !isSha256(candidateFileSha256) ||
      !isSha256(coveredSha256) ||
      !isSha256(tokenSha256)
    ) {
      verificationFailed();
    }

    const byteLength = blobSize(candidate);
    const artifactLimit =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    if (byteLength > Math.min(artifactLimit, remainingSetBytes)) {
      throw new PdfSealEmbeddingError("processing_limit");
    }
    if (
      !Number.isSafeInteger(byteLength) ||
      byteLength <= PDF_SEAL_TOKEN_LENGTH ||
      byteLength !== candidateByteLength
    ) {
      verificationFailed();
    }

    // Snapshot both bounded views before the first suspension.
    token = snapshotPdfBytes(
      issuedToken,
      PDF_SEAL_TOKEN_LENGTH,
      PDF_SEAL_TOKEN_LENGTH,
    );
    der = snapshotPdfBytes(validatedDer, 1, PDF_SEAL_DER_CAPACITY);
    if (
      !token ||
      !der ||
      !(await verifyIssuedSealReservation(profile, token, der, tokenSha256))
    ) {
      verificationFailed();
    }

    const snapshot = Blob.prototype.slice.call(candidate, 0, byteLength);
    original = new Uint8Array(await Blob.prototype.arrayBuffer.call(snapshot));
    if (original.length !== byteLength) {
      verificationFailed();
    }
    const blank = await verifyCandidatePdfSealCoverage(
      new PdfValueReader(original),
    );
    const { start, end } = blank.reservation;
    if (
      blank.fileSha256 !== candidateFileSha256 ||
      blank.coveredSha256 !== coveredSha256 ||
      end - start !== token.length
    ) {
      verificationFailed();
    }

    completed = original.slice();
    completed.set(token, start);
    const pdf = new Blob([completed], { type: "application/pdf" });
    completed.fill(0);
    completed = new Uint8Array(await pdf.arrayBuffer());

    const issuedReader = new PdfValueReader(completed);
    const issued = await verifyIssuedPdfSealCoverage(issuedReader, {
      profile,
      validatedDer: der,
      tokenSha256,
    });
    const sameRange = issued.byteRange.every(
      (value, index) => value === blank.byteRange[index],
    );
    if (
      completed.length !== byteLength ||
      issued.coveredSha256 !== coveredSha256 ||
      issued.tokenSha256 !== tokenSha256 ||
      issued.reservation.start !== start ||
      issued.reservation.end !== end ||
      !sameRange
    ) {
      verificationFailed();
    }
    for (let index = 0; index < byteLength; index += 1) {
      if (
        (index < start || index >= end) &&
        completed[index] !== original[index]
      ) {
        verificationFailed();
      }
    }

    return Object.freeze({
      pdf,
      coveredSha256: issued.coveredSha256,
      tokenSha256: issued.tokenSha256,
      fileSha256: issued.fileSha256,
    });
  } catch (error) {
    if (error instanceof PdfSealEmbeddingError) {
      throw error;
    }
    throw new PdfSealEmbeddingError(
      error instanceof PdfSealCoverageError
        ? error.code
        : "processing_unavailable",
    );
  } finally {
    original?.fill(0);
    completed?.fill(0);
    token?.fill(0);
    der?.fill(0);
  }
}
