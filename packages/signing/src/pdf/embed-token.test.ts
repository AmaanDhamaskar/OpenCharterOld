// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import { embedIssuedPdfSeal } from "./embed-token.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  createBlankSealReservation,
  encodeIssuedSealReservation,
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
  PDF_SEAL_TOKEN_LENGTH,
} from "./seal-reservation.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const modes = ["standard", "sealed"] as const;
const wrongHash = "0".repeat(64);
const decoy = Buffer.from(createBlankSealReservation()).toString("ascii");

// Small DER sequences used only as synthetic inputs at the validation boundary.
const syntheticDer = (value = 1) => Uint8Array.of(0x30, 3, 2, 1, value);

async function issue(value?: number) {
  const der = syntheticDer(value);
  const result = await encodeIssuedSealReservation(PDF_SEAL_PROFILE_V1, der);
  assert(result);
  return { ...result, der };
}

async function freeze(mode: (typeof modes)[number], marker = "A") {
  const document = await writer.PDFDocument.create({ updateMetadata: false });
  const page = document.addPage([72, 96]);
  const stream = document.context.stream(`% ${marker} /Contents ${decoy}\nq Q`);
  page.node.addContentStream(document.context.register(stream));

  return freezePdfBlankCandidate(writer, document, {
    mode,
    documentId: "00000000-0000-4000-8000-000000000001",
    documentVersionId: "00000000-0000-4000-8000-000000000002",
    reviewedPageCount: 1,
    remainingSetBytes: pdfProcessingLimits.bytesPerSet,
    remainingSetPages: pdfProcessingLimits.pagesPerSet,
  });
}

async function fixture(mode: (typeof modes)[number] = "standard") {
  const candidate = await freeze(mode);
  const issuer = await issue();
  return {
    candidate,
    issuer,
    expectation: {
      mode,
      remainingSetBytes: candidate.pdf.size,
      candidateByteLength: candidate.pdf.size,
      candidateFileSha256: candidate.coverage.fileSha256,
      coveredSha256: candidate.coverage.coveredSha256,
      profile: issuer.profile,
      tokenSha256: issuer.tokenSha256,
    },
  };
}

function sha256(...parts: Uint8Array[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest("hex");
}

function fixedError(code = "verification_failed") {
  return { name: "PdfSealEmbeddingError", code, message: code };
}

describe("embed the issued PDF seal", () => {
  it.each(modes)("changes only the token in %s mode", async (mode) => {
    const { candidate, issuer, expectation } = await fixture(mode);
    const original = new Uint8Array(await candidate.pdf.arrayBuffer());
    const { start, end } = candidate.coverage.reservation;
    expect(Buffer.from(original.subarray(0, start)).includes(decoy)).toBe(true);

    const result = await embedIssuedPdfSeal(
      candidate.pdf,
      issuer.token,
      issuer.der,
      expectation,
    );
    const final = new Uint8Array(await result.pdf.arrayBuffer());
    expect(result.pdf.size).toBe(candidate.pdf.size);
    expect(result.pdf.type).toBe("application/pdf");
    expect(end - start).toBe(PDF_SEAL_TOKEN_LENGTH);
    const prefix = final.subarray(0, start);
    const suffix = final.subarray(end);
    const token = final.subarray(start, end);
    expect(Buffer.compare(prefix, original.subarray(0, start))).toBe(0);
    expect(Buffer.compare(suffix, original.subarray(end))).toBe(0);
    expect(Buffer.compare(token, issuer.token)).toBe(0);
    expect(result.coveredSha256 === sha256(prefix, suffix)).toBe(true);
    expect(result.tokenSha256 === sha256(token)).toBe(true);
    expect(result.fileSha256 === sha256(final)).toBe(true);
    expect(result.fileSha256 === expectation.candidateFileSha256).toBe(false);
    const candidateAfter = new Uint8Array(await candidate.pdf.arrayBuffer());
    expect(Buffer.compare(candidateAfter, original)).toBe(0);

    final.fill(0);
    const reread = new Uint8Array(await result.pdf.arrayBuffer());
    expect(result.fileSha256 === sha256(reread)).toBe(true);
  });

  it("rejects a filled file with its own file hash", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const result = await embedIssuedPdfSeal(
      candidate.pdf,
      issuer.token,
      issuer.der,
      expectation,
    );

    await expect(
      embedIssuedPdfSeal(result.pdf, issuer.token, issuer.der, {
        ...expectation,
        candidateFileSha256: result.fileSha256,
      }),
    ).rejects.toMatchObject(fixedError());
  });

  it("checks each independently retained candidate binding", async () => {
    const { candidate, issuer, expectation } = await fixture();
    for (const change of [
      { coveredSha256: wrongHash },
      { candidateFileSha256: wrongHash },
      { candidateByteLength: candidate.pdf.size - 1 },
      { tokenSha256: wrongHash },
      { tokenSha256: issuer.tokenSha256.toUpperCase() },
      { profile: "pdf-seal-v2" },
    ]) {
      await expect(
        embedIssuedPdfSeal(candidate.pdf, issuer.token, issuer.der, {
          ...expectation,
          ...change,
        }),
      ).rejects.toMatchObject(fixedError());
    }
  });

  it("rejects a change to a covered stream byte", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const substitute = await freeze("standard", "B");
    expect(substitute.pdf.size).toBe(candidate.pdf.size);
    expect(substitute.coverage.reservation).toEqual(
      candidate.coverage.reservation,
    );

    await expect(
      embedIssuedPdfSeal(substitute.pdf, issuer.token, issuer.der, expectation),
    ).rejects.toMatchObject(fixedError());
    await expect(
      embedIssuedPdfSeal(substitute.pdf, issuer.token, issuer.der, {
        ...expectation,
        candidateFileSha256: substitute.coverage.fileSha256,
      }),
    ).rejects.toMatchObject(fixedError());
  });

  it("rejects a substituted token or DER", async () => {
    const { candidate, issuer, expectation } = await fixture("sealed");
    const substitute = await issue(2);
    for (const [token, der] of [
      [substitute.token, substitute.der],
      [substitute.token, issuer.der],
      [issuer.token, substitute.der],
      [createBlankSealReservation(), issuer.der],
    ]) {
      await expect(
        embedIssuedPdfSeal(candidate.pdf, token, der, expectation),
      ).rejects.toMatchObject(fixedError());
    }
  });

  it("copies mutable inputs before suspending", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const carrier = new Uint8Array(issuer.token.length + 2);
    carrier.set(issuer.token, 1);
    const token = carrier.subarray(1, -1);
    const der = issuer.der.slice();

    const pending = embedIssuedPdfSeal(candidate.pdf, token, der, expectation);
    token.fill(0);
    structuredClone(der.buffer, { transfer: [der.buffer] });
    expectation.tokenSha256 = wrongHash;

    const result = await pending;
    expect(result.tokenSha256 === issuer.tokenSha256).toBe(true);
    const output = new Uint8Array(await result.pdf.arrayBuffer());
    const { start, end } = candidate.coverage.reservation;
    expect(Buffer.compare(output.subarray(start, end), issuer.token)).toBe(0);
  });

  it("rejects invalid token or DER views", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const detached = issuer.token.slice();
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const shared = new Uint8Array(new SharedArrayBuffer(issuer.token.length));
    shared.set(issuer.token);
    const lowercase = issuer.token.slice();
    lowercase[3] = 0x61;

    for (const [token, der] of [
      [issuer.token.subarray(1), issuer.der],
      [new Uint8Array(PDF_SEAL_TOKEN_LENGTH + 1), issuer.der],
      [issuer.token, new Uint8Array(PDF_SEAL_DER_CAPACITY + 1)],
      [issuer.token, new Uint8Array(0)],
      [detached, issuer.der],
      [issuer.token, detached],
      [shared, issuer.der],
      [issuer.token, new DataView(issuer.der.buffer)],
      [lowercase, issuer.der],
    ]) {
      await expect(
        embedIssuedPdfSeal(candidate.pdf, token, der, expectation),
      ).rejects.toMatchObject(fixedError());
    }
  });

  it("rejects invalid PDF and non-Blob inputs", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const original = new Uint8Array(await candidate.pdf.arrayBuffer());
    original[0] = 0;
    for (const input of [
      new Blob([original]),
      original,
      Object.create(Blob.prototype),
    ]) {
      await expect(
        embedIssuedPdfSeal(input, issuer.token, issuer.der, {
          ...expectation,
          candidateFileSha256: sha256(original),
        }),
      ).rejects.toMatchObject(fixedError());
    }
  });

  it.each(modes)("checks %s limits before reading", async (mode) => {
    const { candidate, issuer, expectation } = await fixture(mode);
    const limit =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    const oversized = new Blob([new Uint8Array(limit + 1)]);
    Object.defineProperty(oversized, "size", { value: candidate.pdf.size });
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    try {
      await expect(
        embedIssuedPdfSeal(oversized, issuer.token, issuer.der, {
          ...expectation,
          remainingSetBytes: pdfProcessingLimits.bytesPerSet,
        }),
      ).rejects.toMatchObject(fixedError("processing_limit"));
      await expect(
        embedIssuedPdfSeal(candidate.pdf, issuer.token, issuer.der, {
          ...expectation,
          remainingSetBytes: candidate.pdf.size - 1,
        }),
      ).rejects.toMatchObject(fixedError("processing_limit"));
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it("reports a fixed digest failure", async () => {
    const { candidate, issuer, expectation } = await fixture();
    const digest = vi.spyOn(crypto.subtle, "digest");
    digest.mockRejectedValueOnce(new Error("synthetic platform details"));
    try {
      await expect(
        embedIssuedPdfSeal(
          candidate.pdf,
          issuer.token,
          issuer.der,
          expectation,
        ),
      ).rejects.toMatchObject(fixedError("processing_unavailable"));
    } finally {
      digest.mockRestore();
    }
  });
});
