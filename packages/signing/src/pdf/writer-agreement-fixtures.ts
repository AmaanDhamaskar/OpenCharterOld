// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import { embedIssuedPdfSeal, PdfSealEmbeddingError } from "./embed-token.ts";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  PdfSealCoverageError,
  verifyCandidatePdfSealCoverage,
  verifyIssuedPdfSealCoverage,
  type PdfSealCoverage,
} from "./seal-coverage.ts";
import {
  createBlankSealReservation,
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

// Use the checked CommonJS entry from M4-T53 and its synthetic two-pixel PNG.
const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEklEQVR4AQEHAPj/AOZBGQxQvgiWAlvRRt79AAAAAElFTkSuQmCC";
const marker = "% A /Type /Sig /ByteRange [ 0 0 0 0 ] /Contents ";
const decoy =
  marker + Buffer.from(createBlankSealReservation()).toString("ascii");
const streamText = decoy + "\n% " + " ".repeat(256) + "\nq Q";

type WriterCase = Readonly<{ pdf: Buffer; coverage: PdfSealCoverage | null }>;

export async function freezeWriterAgreementCandidate(
  mode: "standard" | "sealed",
  pageCount: number,
) {
  const document = await writer.PDFDocument.create({ updateMetadata: false });
  const image = await document.embedPng(png);
  const stream = document.context.register(document.context.stream(streamText));
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const page = document.addPage([72, 96]);
    page.drawImage(image, { x: 2, y: 4, width: 20, height: 10 });
  }

  const frozen = await freezePdfBlankCandidate(writer, document, {
    mode,
    documentId: "00000000-0000-4000-8000-000000000001",
    documentVersionId: "00000000-0000-4000-8000-000000000002",
    reviewedPageCount: pageCount,
    remainingSetBytes: pdfProcessingLimits.bytesPerSet,
    remainingSetPages: pdfProcessingLimits.pagesPerSet,
  });
  assert.equal(frozen.pageCount, pageCount);
  const pdf = Buffer.from(await frozen.pdf.arrayBuffer());
  const reader = new PdfValueReader(pdf);
  const layout = readPdfLayout(reader);
  const imageObject = layout.objects.get(image.ref.objectNumber);
  assert(imageObject?.stream && imageObject.value.kind === "dictionary");
  const subtype = imageObject.value.entries.get("Subtype")?.value;
  assert(subtype?.kind === "name" && subtype.name === "Image");
  const decoyObject = layout.objects.get(stream.objectNumber);
  assert(decoyObject?.stream);
  assert.equal(
    pdf.toString("ascii", decoyObject.stream.start, decoyObject.stream.end),
    streamText,
  );

  const coverage = await verifyCandidatePdfSealCoverage(reader);
  assert.deepEqual(coverage, frozen.coverage);
  assert(decoyObject.stream.end < coverage.reservation.start);
  return {
    frozen,
    pdf,
    coverage,
    decoyObject,
    markerStart: decoyObject.stream.start,
    layout,
  };
}

export function appendWriterAgreementRevision(
  pdf: Buffer,
  layout: ReturnType<typeof readPdfLayout>,
): Buffer {
  return Buffer.concat([
    pdf,
    Buffer.from(
      `\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size ${layout.objects.size + 1} ` +
        `/Root ${layout.root.objectNumber} 0 R /Prev ${layout.xrefStart} >>\n` +
        `startxref\n${pdf.length + 1}\n%%EOF\n`,
      "ascii",
    ),
  ]);
}

async function author(mode: "standard" | "sealed", pageCount: number) {
  const { frozen, pdf, coverage, decoyObject, markerStart, layout } =
    await freezeWriterAgreementCandidate(mode, pageCount);
  // These are synthetic DER sequences, used solely at the token layout boundary.
  const validatedDer = Uint8Array.of(0x30, 3, 2, 1, 0xaa + pageCount);
  const issuer = await encodeIssuedSealReservation(
    PDF_SEAL_PROFILE_V1,
    validatedDer,
  );
  assert(issuer);
  const receipt = {
    mode,
    remainingSetBytes: frozen.pdf.size,
    candidateByteLength: frozen.pdf.size,
    candidateFileSha256: frozen.coverage.fileSha256,
    coveredSha256: frozen.coverage.coveredSha256,
    profile: issuer.profile,
    tokenSha256: issuer.tokenSha256,
  };
  const signedLayout = {
    profile: issuer.profile,
    validatedDer,
    tokenSha256: issuer.tokenSha256,
  };
  const completed = await embedIssuedPdfSeal(
    frozen.pdf,
    issuer.token,
    validatedDer,
    receipt,
  );
  const filled = Buffer.from(await completed.pdf.arrayBuffer());
  const filledCoverage = await verifyIssuedPdfSealCoverage(
    new PdfValueReader(filled),
    signedLayout,
  );
  const { start, end } = coverage.reservation;
  assert.equal(
    filled.compare(issuer.token, 0, issuer.token.length, start, end),
    0,
  );
  assert(filled.subarray(0, start).equals(pdf.subarray(0, start)));
  assert(filled.subarray(end).equals(pdf.subarray(end)));
  assert(Buffer.from(await frozen.pdf.arrayBuffer()).equals(pdf));
  assert.deepEqual(filledCoverage, {
    ...coverage,
    coveredSha256: completed.coveredSha256,
    tokenSha256: completed.tokenSha256,
    fileSha256: completed.fileSha256,
  });

  return {
    candidate: { pdf, coverage },
    filled: { pdf: filled, coverage: filledCoverage },
    decoyObject,
    markerStart,
    issuer,
    layout,
    receipt,
    signedLayout,
  };
}

async function rejected(
  pdf: Buffer,
  issued?: Parameters<typeof verifyIssuedPdfSealCoverage>[1],
): Promise<WriterCase> {
  const reader = new PdfValueReader(pdf);
  await assert.rejects(
    issued
      ? verifyIssuedPdfSealCoverage(reader, issued)
      : verifyCandidatePdfSealCoverage(reader),
    (error: unknown) =>
      error instanceof PdfSealCoverageError &&
      error.code === "verification_failed",
  );
  return { pdf, coverage: null };
}

export async function authoredAgreementCases(): Promise<
  Record<string, WriterCase>
> {
  const single = await author("standard", 1);
  const multi = await author("sealed", 3);
  const {
    candidate,
    filled,
    decoyObject,
    markerStart,
    issuer,
    layout,
    receipt,
    signedLayout,
  } = single;

  // A same-length change in the opaque stream is still a different snapshot.
  const changed = Buffer.from(candidate.pdf);
  changed[markerStart + 2] = 0x42;
  const changedCoverage = await verifyCandidatePdfSealCoverage(
    new PdfValueReader(changed),
  );
  assert.notEqual(
    changedCoverage.coveredSha256,
    candidate.coverage.coveredSha256,
  );
  await assert.rejects(
    embedIssuedPdfSeal(
      new Blob([changed]),
      issuer.token,
      signedLayout.validatedDer,
      receipt,
    ),
    (error: unknown) =>
      error instanceof PdfSealEmbeddingError &&
      error.code === "verification_failed",
  );

  // Change a hex digit's case while preserving its decoded value and position.
  const corrupted = Buffer.from(filled.pdf);
  const alpha = corrupted.indexOf(0x41, filled.coverage.reservation.start);
  assert(
    alpha > filled.coverage.reservation.start &&
      alpha < filled.coverage.reservation.end,
  );
  corrupted[alpha] = 0x61;

  const revision = appendWriterAgreementRevision(candidate.pdf, layout);

  // Turn the decoy's indexed object into a second serialized signature dictionary.
  // Keep its object offsets and the original seal's range intact.
  const second = Buffer.from(candidate.pdf);
  const { start, end } = candidate.coverage.signature;
  const duplicate = candidate.pdf.subarray(start, end);
  const bodyEnd = decoyObject.end - "endobj".length;
  assert(duplicate.length < bodyEnd - decoyObject.value.start);
  second.fill(0x20, decoyObject.value.start, bodyEnd - 1);
  second[bodyEnd - 1] = 0x0a;
  duplicate.copy(second, decoyObject.value.start);
  readPdfLayout(new PdfValueReader(second));

  return {
    "single candidate": candidate,
    "single filled": filled,
    "multi candidate": multi.candidate,
    "multi filled": multi.filled,
    "wrong measured facts": {
      pdf: candidate.pdf,
      coverage: {
        ...candidate.coverage,
        fieldObjectNumber: candidate.coverage.catalogObjectNumber,
      },
    },
    "stale candidate evidence": {
      pdf: filled.pdf,
      coverage: candidate.coverage,
    },
    "changed covered bytes": { pdf: changed, coverage: candidate.coverage },
    "corrupt token spelling": await rejected(corrupted, signedLayout),
    "extra revision": await rejected(revision),
    "second signature": await rejected(second),
    truncation: await rejected(candidate.pdf.subarray(0, -9)),
  };
}
