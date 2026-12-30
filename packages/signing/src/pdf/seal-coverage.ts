// SPDX-License-Identifier: AGPL-3.0-or-later

import { PdfLayoutError } from "./layout-syntax.ts";
import { readPdfSealLocation, type PdfSealLocation } from "./seal-location.ts";
import {
  createBlankSealReservation,
  PDF_SEAL_TOKEN_LENGTH,
  verifyIssuedSealReservation,
} from "./seal-reservation.ts";
import { PdfValueError, type PdfValueReader } from "./values.ts";

const failureCodes = {
  verification: "verification_failed",
  limit: "processing_limit",
  unavailable: "processing_unavailable",
} as const;

export class PdfSealCoverageError extends Error {
  readonly code: (typeof failureCodes)[keyof typeof failureCodes];

  constructor(code: PdfSealCoverageError["code"]) {
    super(code);
    this.name = "PdfSealCoverageError";
    this.code = code;
  }
}

export type PdfSealCoverage = PdfSealLocation &
  Readonly<{
    coveredSha256: string;
    tokenSha256: string;
    fileSha256: string;
  }>;

type IssuedExpectation = Readonly<{
  profile: unknown;
  validatedDer: unknown;
  tokenSha256: unknown;
}>;

type SealExpectation = {
  kind: "candidate" | "issued";
  evidence?: IssuedExpectation;
};

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function measureCoverage(
  reader: PdfValueReader,
  expectation: SealExpectation,
  signal?: AbortSignal,
  requireCurrent?: () => void,
  expectedObjects?: number,
): Promise<PdfSealCoverage> {
  let token: Uint8Array<ArrayBuffer> | undefined;
  let file: Uint8Array<ArrayBuffer> | undefined;
  const clear = () => {
    token?.fill(0);
    file?.fill(0);
  };
  const checkpoint = () => {
    signal?.throwIfAborted();
    requireCurrent?.();
  };
  try {
    checkpoint();
    signal?.addEventListener("abort", clear, { once: true });
    const location = readPdfSealLocation(reader, expectedObjects);
    const { start, end } = location.reservation;

    token = reader.copyBytes(start, end);
    let tokenSha256: string;
    if (expectation.kind === "candidate") {
      const blank = createBlankSealReservation();
      if (!token.every((byte, index) => byte === blank[index])) {
        throw new PdfSealCoverageError(failureCodes.verification);
      }
      tokenSha256 = await sha256(token);
    } else {
      const evidence = expectation.evidence;
      const expected = evidence?.tokenSha256;
      if (
        !evidence ||
        typeof expected !== "string" ||
        !(await verifyIssuedSealReservation(
          evidence.profile,
          token,
          evidence.validatedDer,
          expected,
        ))
      ) {
        throw new PdfSealCoverageError(failureCodes.verification);
      }
      tokenSha256 = expected;
    }

    checkpoint();
    // Use only the reader's original snapshot and respect its per-copy limit.
    file = new Uint8Array(reader.byteLength);
    for (
      let offset = 0;
      offset < file.length;
      offset += PDF_SEAL_TOKEN_LENGTH
    ) {
      const limit = Math.min(offset + PDF_SEAL_TOKEN_LENGTH, file.length);
      const chunk = reader.copyBytes(offset, limit);
      file.set(chunk, offset);
      chunk.fill(0);
    }

    const fileSha256 = await sha256(file);
    checkpoint();
    // Compact the copy in place after hashing the complete original file.
    file.copyWithin(start, end);
    const covered = file.subarray(0, file.length - (end - start));
    const coveredSha256 = await sha256(covered);
    checkpoint();
    return { ...location, coveredSha256, tokenSha256, fileSha256 };
  } catch (error) {
    if (error instanceof PdfSealCoverageError) {
      throw error;
    }
    if (error instanceof PdfLayoutError || error instanceof PdfValueError) {
      throw new PdfSealCoverageError(
        error.code === "pdf_layout_limit" || error.code === "pdf_value_limit"
          ? failureCodes.limit
          : failureCodes.verification,
      );
    }
    throw new PdfSealCoverageError(failureCodes.unavailable);
  } finally {
    signal?.removeEventListener("abort", clear);
    clear();
  }
}

/** Measure a frozen authoring candidate with the canonical blank reservation. */
export function verifyCandidatePdfSealCoverage(
  reader: PdfValueReader,
  signal?: AbortSignal,
  requireCurrent?: () => void,
  expectedObjects?: number,
): Promise<PdfSealCoverage> {
  return measureCoverage(
    reader,
    { kind: "candidate" },
    signal,
    requireCurrent,
    expectedObjects,
  );
}

/** Measure an issued file against independently validated DER and trusted evidence. */
export function verifyIssuedPdfSealCoverage(
  reader: PdfValueReader,
  expectation: IssuedExpectation,
): Promise<PdfSealCoverage> {
  return measureCoverage(reader, { kind: "issued", evidence: expectation });
}
