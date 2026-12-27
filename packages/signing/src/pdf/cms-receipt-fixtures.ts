// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  generateSealedKeyParameters,
  openSharedPdf,
  sealSharedPdf,
} from "../sealed/payloads.ts";
import {
  decodeSealedPdfFrame,
  encodeSealedPdfFrame,
} from "../sealed/shared-pdf-frame.ts";
import { embedIssuedPdfSeal } from "./embed-token.ts";
import { matchPdfIssuanceEvidence } from "./issuance-evidence.ts";
import { readPdfLayout } from "./layout.ts";
import {
  verifyCandidatePdfSealCoverage,
  verifyIssuedPdfSealCoverage,
} from "./seal-coverage.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
  PDF_SEAL_TOKEN_LENGTH,
} from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";
import {
  appendWriterAgreementRevision,
  freezeWriterAgreementCandidate,
} from "./writer-agreement-fixtures.ts";

const mode = "sealed";
const profile = PDF_SEAL_PROFILE_V1;
const maxFixture = 160 * 1024;

function decode(value: unknown, limit: number) {
  assert(typeof value === "string" && value.length <= 4 * Math.ceil(limit / 3));
  const bytes = Buffer.from(value, "base64");
  assert(bytes.length > 0 && bytes.length <= limit);
  assert(bytes.toString("base64") === value);
  return bytes;
}

function packagePdf(pdf: Buffer, coverage: object) {
  return { pdf: pdf.toString("base64"), coverage };
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function candidateFixture() {
  const { pdf, coverage } = await freezeWriterAgreementCandidate(mode, 1);
  return packagePdf(pdf, coverage);
}

async function sealExpectation(input: unknown) {
  const der = decode(input, PDF_SEAL_DER_CAPACITY);
  const issued = await encodeIssuedSealReservation(profile, der);
  assert(issued);
  return { ...issued, validatedDer: der };
}

export async function embedFixtures(
  candidateInput: unknown,
  firstInput: unknown,
  secondInput: unknown,
) {
  const candidate = decode(candidateInput, maxFixture);
  const first = await sealExpectation(firstInput);
  const second = await sealExpectation(secondInput);
  const reader = new PdfValueReader(candidate);
  const blank = await verifyCandidatePdfSealCoverage(reader);

  async function complete(issued: typeof first) {
    const sealed = await embedIssuedPdfSeal(
      new Blob([candidate]),
      issued.token,
      issued.validatedDer,
      {
        mode,
        remainingSetBytes: candidate.length,
        candidateByteLength: candidate.length,
        candidateFileSha256: blank.fileSha256,
        coveredSha256: blank.coveredSha256,
        profile,
        tokenSha256: issued.tokenSha256,
      },
    );
    const pdf = Buffer.from(await sealed.pdf.arrayBuffer());
    const coverage = await verifyIssuedPdfSealCoverage(
      new PdfValueReader(pdf),
      issued,
    );
    assert.deepEqual(coverage.reservation, blank.reservation);
    assert.deepEqual(coverage.byteRange, blank.byteRange);
    assert(coverage.coveredSha256 === blank.coveredSha256);
    assert(coverage.fileSha256 === sealed.fileSha256);
    return { pdf, coverage };
  }

  const original = await complete(first);
  const replacement = await complete(second);
  const { start, end } = blank.reservation;
  assert(end - start === PDF_SEAL_TOKEN_LENGTH);
  assert(original.coverage.tokenSha256 !== replacement.coverage.tokenSha256);
  assert(original.coverage.fileSha256 !== replacement.coverage.fileSha256);

  // A same-length change in the first byte of the harmless header comment.
  const changed = Buffer.from(original.pdf);
  const headerComment = changed.indexOf(0x25, changed.indexOf(0x0a) + 1);
  assert(headerComment > 0 && headerComment + 1 < start);
  changed[headerComment + 1] ^= 1;
  const changedCoverage = await verifyIssuedPdfSealCoverage(
    new PdfValueReader(changed),
    first,
  );
  assert(changedCoverage.coveredSha256 !== original.coverage.coveredSha256);

  const padding = Buffer.from(original.pdf);
  assert(1 + first.validatedDer.length * 2 < end - start - 1);
  assert(padding[end - 2] === 0x30);
  padding[end - 2] = 0x31;

  const spelling = Buffer.from(original.pdf);
  const letters = spelling.toString(
    "ascii",
    start + 1,
    start + 1 + first.validatedDer.length * 2,
  );
  const letter = letters.search(/[A-F]/);
  assert(letter >= 0);
  spelling[start + 1 + letter] += 0x20;

  // Insert a space after the first DER byte and consume one padding digit.
  const whitespace = Buffer.from(original.pdf);
  const space = start + 3;
  whitespace.copyWithin(space + 1, space, end - 2);
  whitespace[space] = 0x20;
  await assert.rejects(
    verifyIssuedPdfSealCoverage(new PdfValueReader(whitespace), {
      ...first,
      tokenSha256: sha256(whitespace.subarray(start, end)),
    }),
    { name: "PdfSealCoverageError", code: "verification_failed" },
  );

  const appended = appendWriterAgreementRevision(
    original.pdf,
    readPdfLayout(new PdfValueReader(original.pdf)),
  );
  for (const invalid of [padding, spelling, appended]) {
    await assert.rejects(
      verifyIssuedPdfSealCoverage(new PdfValueReader(invalid), first),
      { name: "PdfSealCoverageError", code: "verification_failed" },
    );
  }

  return {
    original: packagePdf(original.pdf, original.coverage),
    replacement: packagePdf(replacement.pdf, replacement.coverage),
    changed: packagePdf(changed, changedCoverage),
    padding: padding.toString("base64"),
    spelling: spelling.toString("base64"),
    whitespace: whitespace.toString("base64"),
    appended: appended.toString("base64"),
  };
}

function id(value: number) {
  return `00000000-0000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

export async function receiptFixtures(
  originalInput: unknown,
  firstInput: unknown,
  replacementInput: unknown,
  secondInput: unknown,
  verifiedLeaf: unknown,
  coveredSha256: unknown,
) {
  assert(typeof verifiedLeaf === "string");
  assert(typeof coveredSha256 === "string");
  assert(/^[0-9a-f]{64}$/.test(verifiedLeaf));
  assert(/^[0-9a-f]{64}$/.test(coveredSha256));
  const original = decode(originalInput, maxFixture);
  const replacement = decode(replacementInput, maxFixture);
  const first = await sealExpectation(firstInput);
  const second = await sealExpectation(secondInput);

  const slot = {
    companyId: id(10),
    envelopeId: id(11),
    reviewRevisionId: id(12),
    finalizationId: id(13),
    documentSlot: 1,
    documentId: id(1),
    sourceVersionId: id(2),
  };
  const seal = { profile, leafFingerprintSha256: verifiedLeaf };
  const issuance = {
    mode,
    ...slot,
    ...seal,
    manifestSha256: sha256(Buffer.from("Synthetic CMS receipt manifest")),
  };
  const passphrase = randomBytes(32).toString("hex");
  const parameters = generateSealedKeyParameters();
  const purpose = "final-output";
  const budget = original.length;

  function record(issued: typeof first, offset: number) {
    const issuanceReceiptId = id(offset);
    const context = {
      ...slot,
      purpose,
      revision: 2,
      issuanceReceiptId,
      resourceId: id(offset + 1),
    } as const;
    return {
      context,
      artifactVersionId: id(offset + 2),
      receipt: {
        ...issuance,
        issuanceReceiptId,
        coveredSha256,
        tokenSha256: issued.tokenSha256,
      },
    };
  }

  async function store(
    pdf: Buffer,
    target: ReturnType<typeof record>,
    ciphertextVersionId: string,
  ) {
    const encrypted = await sealSharedPdf(
      passphrase,
      parameters,
      target.context,
      pdf,
    );
    const stored = await encodeSealedPdfFrame(encrypted, purpose, budget);
    return {
      ...stored,
      ciphertextVersionId,
      expectedFileHash: sha256(pdf),
    };
  }

  async function retrieve(
    stored: Awaited<ReturnType<typeof store>>,
    target: ReturnType<typeof record>,
    verified: Buffer,
    issued: typeof first,
  ) {
    const decoded = await decodeSealedPdfFrame(stored.frame, purpose, budget);
    assert(decoded.frameSha256 === stored.frameSha256);
    const opened = await openSharedPdf(
      passphrase,
      parameters,
      target.context,
      decoded.payload,
    );
    // The retrieved bytes must equal the exact snapshot independently verified
    // by the keyless OpenSSL and PDFBox processes before entering this stage.
    assert(Buffer.from(opened).equals(verified));
    const coverage = await verifyIssuedPdfSealCoverage(
      new PdfValueReader(opened),
      issued,
    );
    assert(coverage.fileSha256 === stored.expectedFileHash);
    assert(coverage.coveredSha256 === target.receipt.coveredSha256);
    const release = {
      purpose,
      resourceId: target.context.resourceId,
      revision: target.context.revision,
      artifactVersionId: target.artifactVersionId,
      issuanceReceiptId: target.context.issuanceReceiptId,
      ciphertextVersionId: stored.ciphertextVersionId,
    };
    const selection = { ...issuance, ...release };
    const completion = { ...selection, fileSha256: stored.expectedFileHash };
    const measured = {
      mode,
      ...slot,
      ...seal,
      ...release,
      coveredSha256: coverage.coveredSha256,
      fileSha256: coverage.fileSha256,
      tokenSha256: coverage.tokenSha256,
    };
    return matchPdfIssuanceEvidence(
      selection,
      target.receipt,
      completion,
      measured,
    );
  }

  const expected = { issuanceBinding: "match", wholeFile: "match" };
  const firstRecord = record(first, 20);
  const secondRecord = record(second, 30);
  const authentic = await store(original, firstRecord, id(40));
  const ownReplacement = await store(replacement, secondRecord, id(41));
  const substitute = await store(replacement, firstRecord, id(42));
  assert(authentic.frameSha256 !== substitute.frameSha256);
  assert(firstRecord.receipt.tokenSha256 !== secondRecord.receipt.tokenSha256);
  assert.deepEqual(
    await retrieve(authentic, firstRecord, original, first),
    expected,
  );
  assert.deepEqual(
    await retrieve(ownReplacement, secondRecord, replacement, second),
    expected,
  );
  await assert.rejects(retrieve(substitute, firstRecord, replacement, second), {
    name: "PdfIssuanceEvidenceError",
    code: "verification_failed",
    message: "verification_failed",
  });
  assert.deepEqual(
    await retrieve(authentic, firstRecord, original, first),
    expected,
  );
}
