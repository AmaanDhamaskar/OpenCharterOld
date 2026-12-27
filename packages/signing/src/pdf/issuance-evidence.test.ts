// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import { embedIssuedPdfSeal } from "./embed-token.ts";
import { matchPdfIssuanceEvidence } from "./issuance-evidence.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { verifyIssuedPdfSealCoverage } from "./seal-coverage.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const modes = ["standard", "sealed"] as const;
const projectionNames = ["selection", "receipt", "completion", "file"] as const;

type Mode = (typeof modes)[number];
type ProjectionName = (typeof projectionNames)[number];
type Measurements = {
  coveredSha256: string;
  tokenSha256: string;
  fileSha256: string;
};

function id(value: number): string {
  return `00000000-0000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

const slot = {
  companyId: id(10),
  envelopeId: id(11),
  reviewRevisionId: id(12),
  finalizationId: id(13),
  documentSlot: 1,
  documentId: id(14),
  sourceVersionId: id(15),
};
const historicalLeaf = "a".repeat(64);
const rotatedLeaf = "b".repeat(64);
const syntheticMeasurements: Measurements = {
  coveredSha256: "c".repeat(64),
  tokenSha256: "d".repeat(64),
  fileSha256: "e".repeat(64),
};

function projections(
  mode: Mode,
  measurements = syntheticMeasurements,
  slotIdentity = slot,
) {
  const { coveredSha256, tokenSha256, fileSha256 } = measurements;
  const seal = {
    profile: PDF_SEAL_PROFILE_V1,
    leafFingerprintSha256: historicalLeaf,
  };
  const issuance = {
    mode,
    ...slotIdentity,
    ...seal,
    manifestSha256: "f".repeat(64),
  };
  const artifact = { artifactVersionId: id(16) };
  const file = {
    mode,
    ...artifact,
    ...seal,
    coveredSha256,
    tokenSha256,
    fileSha256,
  };
  if (mode === "standard") {
    return {
      selection: { ...issuance, ...artifact },
      receipt: { ...issuance, coveredSha256, tokenSha256 },
      completion: { ...issuance, ...artifact, fileSha256 },
      file,
    };
  }

  const receipt = { issuanceReceiptId: id(17) };
  const release = {
    ...receipt,
    ciphertextVersionId: id(18),
    purpose: "final-output",
    resourceId: id(19),
    revision: 2,
  };
  return {
    selection: { ...issuance, ...artifact, ...release },
    receipt: { ...issuance, ...receipt, coveredSha256, tokenSha256 },
    completion: { ...issuance, ...artifact, ...release, fileSha256 },
    file: { ...file, ...slotIdentity, ...release },
  };
}

function verify(evidence: Record<ProjectionName, unknown>) {
  return matchPdfIssuanceEvidence(
    evidence.selection,
    evidence.receipt,
    evidence.completion,
    evidence.file,
  );
}

function denies(evidence: Record<ProjectionName, unknown>) {
  assert.throws(() => verify(evidence), {
    name: "PdfIssuanceEvidenceError",
    code: "verification_failed",
    message: "verification_failed",
  });
}

async function freeze(mode: Mode) {
  const document = await writer.PDFDocument.create({ updateMetadata: false });
  document.addPage([72, 96]);
  return freezePdfBlankCandidate(writer, document, {
    mode,
    documentId: slot.documentId,
    documentVersionId: slot.sourceVersionId,
    reviewedPageCount: 1,
    remainingSetBytes: pdfProcessingLimits.bytesPerSet,
    remainingSetPages: pdfProcessingLimits.pagesPerSet,
  });
}

async function complete(
  mode: Mode,
  candidate: Awaited<ReturnType<typeof freeze>>,
  value: number,
) {
  // Structurally encoded DER at the test boundary. These sequences are synthetic.
  const der = Uint8Array.of(0x30, 3, 2, 1, value);
  const issued = await encodeIssuedSealReservation(PDF_SEAL_PROFILE_V1, der);
  assert(issued);
  const result = await embedIssuedPdfSeal(candidate.pdf, issued.token, der, {
    mode,
    remainingSetBytes: candidate.pdf.size,
    candidateByteLength: candidate.pdf.size,
    candidateFileSha256: candidate.coverage.fileSha256,
    coveredSha256: candidate.coverage.coveredSha256,
    profile: issued.profile,
    tokenSha256: issued.tokenSha256,
  });
  const file = new Uint8Array(await result.pdf.arrayBuffer());
  return verifyIssuedPdfSealCoverage(new PdfValueReader(file), {
    profile: issued.profile,
    validatedDer: der,
    tokenSha256: issued.tokenSha256,
  });
}

describe.each(modes)("%s PDF issuance evidence", (mode) => {
  it("matches only the exact token from one candidate", async () => {
    const candidate = await freeze(mode);
    const original = await complete(mode, candidate, 1);
    const substitute = await complete(mode, candidate, 2);
    const authorized = projections(mode, original);
    const alternate = projections(mode, substitute);

    const result = verify(authorized);
    expect(result).toEqual({ issuanceBinding: "match", wholeFile: "match" });
    expect(Object.isFrozen(result)).toBe(true);
    expect(verify(alternate)).toEqual(result);
    expect(substitute.byteRange).toEqual(original.byteRange);
    expect(substitute.reservation).toEqual(original.reservation);
    expect(substitute.coveredSha256 === original.coveredSha256).toBe(true);
    expect(substitute.tokenSha256 === original.tokenSha256).toBe(false);
    expect(substitute.fileSha256 === original.fileSha256).toBe(false);
    expect(alternate.file.leafFingerprintSha256).toBe(
      authorized.file.leafFingerprintSha256,
    );

    denies({
      ...authorized,
      file: alternate.file,
      completion: {
        ...authorized.completion,
        fileSha256: substitute.fileSha256,
      },
    });
  });

  it("matches the historical pin after certificate rotation", () => {
    const authorized = projections(mode);
    const newIssuance = {
      ...authorized,
      selection: {
        ...authorized.selection,
        leafFingerprintSha256: rotatedLeaf,
      },
      receipt: { ...authorized.receipt, leafFingerprintSha256: rotatedLeaf },
      completion: {
        ...authorized.completion,
        leafFingerprintSha256: rotatedLeaf,
      },
      file: { ...authorized.file, leafFingerprintSha256: rotatedLeaf },
    };
    expect(verify(newIssuance).issuanceBinding).toBe("match");
    expect(verify(authorized).issuanceBinding).toBe("match");
    denies({ ...authorized, file: newIssuance.file });
    denies({ ...authorized, receipt: newIssuance.receipt });
  });

  it("checks every binding and requires complete evidence", () => {
    const authorized = projections(mode);
    for (const name of projectionNames) {
      denies({ ...authorized, [name]: undefined });
      for (const [field, value] of Object.entries(authorized[name])) {
        let different: string | number = id(99);
        if (typeof value === "number") {
          different = value + 1;
        } else if (value.length === 64) {
          different = "0".repeat(64);
        } else if (field === "mode") {
          different = mode === "standard" ? "sealed" : "standard";
        } else if (field === "profile") {
          different = "pdf-seal-v2";
        } else if (field === "purpose") {
          different = "seal-candidate";
        }
        denies({
          ...authorized,
          [name]: { ...authorized[name], [field]: different },
        });

        const partial: Record<string, unknown> = { ...authorized[name] };
        delete partial[field];
        denies({ ...authorized, [name]: partial });
      }
    }
  });

  it("rejects valid evidence for a different slot or envelope", () => {
    const authorized = projections(mode);
    const measured = {
      ...syntheticMeasurements,
      coveredSha256: "1".repeat(64),
      fileSha256: "2".repeat(64),
    };
    for (const scope of [
      { ...slot, documentSlot: 2, documentId: id(20), sourceVersionId: id(21) },
      { ...slot, envelopeId: id(22) },
    ]) {
      const other = projections(mode, measured, scope);
      expect(verify(other).issuanceBinding).toBe("match");
      denies({ ...other, selection: authorized.selection });
      denies({
        ...authorized,
        receipt: other.receipt,
        completion: other.completion,
      });
      denies({
        ...authorized,
        completion: {
          ...authorized.completion,
          fileSha256: other.file.fileSha256,
        },
        file: other.file,
      });
    }
  });
});

it.each(["receipt", "completion", "file"] as const)(
  "rejects a sealed %s in standard issuance evidence",
  (name) => {
    const standard = projections("standard");
    const sealed = projections("sealed");
    const match = { issuanceBinding: "match", wholeFile: "match" };

    expect(verify(standard)).toEqual(match);
    expect(verify(sealed)).toEqual(match);
    denies({ ...standard, [name]: sealed[name] });
  },
);

it("rejects malformed projections with a fixed error", () => {
  const authorized = projections("sealed");
  let reads = 0;
  const accessor = {
    ...authorized.selection,
    get companyId() {
      reads += 1;
      return slot.companyId;
    },
  };
  for (const selection of [
    null,
    [authorized.selection],
    Object.create({ ...authorized.selection }),
    Object.defineProperty({ ...authorized.selection }, "extra", { value: 1 }),
    { ...authorized.selection, [Symbol("extra")]: 1 },
    { ...authorized.selection, extra: 1 },
    { ...authorized.selection, companyId: slot.companyId.toUpperCase() },
    { ...authorized.selection, companyId: `${slot.companyId}\n` },
    { ...authorized.selection, manifestSha256: "a".repeat(65_536) },
    { ...authorized.selection, manifestSha256: "A".repeat(64) },
    { ...authorized.selection, documentSlot: 0 },
    { ...authorized.selection, documentSlot: 1.5 },
    {
      ...authorized.selection,
      documentSlot: pdfProcessingLimits.documents + 1,
    },
    { ...authorized.selection, revision: 0 },
    { ...authorized.selection, revision: 2_147_483_648 },
    accessor,
  ]) {
    denies({ ...authorized, selection });
  }
  expect(reads).toBe(0);
});
