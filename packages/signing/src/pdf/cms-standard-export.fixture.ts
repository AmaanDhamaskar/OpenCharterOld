// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import type { Kind } from "../review-grant-link.fixture.ts";
import {
  openEnvelopePayload,
  sealEnvelopePayload,
} from "../envelope-payloads.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
} from "../standard-pdf-frame.ts";
import { embedIssuedPdfSeal } from "./embed-token.ts";
import { grantAssemblyDocuments } from "./grant-signing-assembly.fixture.ts";
import { matchPdfIssuanceEvidence } from "./issuance-evidence.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import {
  verifyCandidatePdfSealCoverage,
  verifyIssuedPdfSealCoverage,
  type PdfSealCoverage,
} from "./seal-coverage.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
  PDF_SEAL_TOKEN_LENGTH,
} from "./seal-reservation.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import { assemblyDocuments } from "./standard-signing-assembly.fixture.ts";
import { digest } from "./standard-signing-set.fixture.ts";
import {
  readStagedGrantSigningSet,
  readStagedStandardSigningSet,
  stageGrantSigningSet,
  stageStandardSigningSet,
} from "./standard-signing-set.ts";
import { PdfValueReader } from "./values.ts";

const maxPdfBytes = 160 * 1024;
const profile = PDF_SEAL_PROFILE_V1;
const purpose = "sealed-pdf";
const mode = "standard";
const mismatch = {
  name: "PdfIssuanceEvidenceError",
  code: "verification_failed",
};

type StagedSet = Parameters<
  Parameters<typeof readStagedStandardSigningSet>[3]
>[0];
type Candidate = {
  pdf: Uint8Array<ArrayBuffer>;
  coverage: PdfSealCoverage;
};

function projection(pdf: Uint8Array, coverage: PdfSealCoverage) {
  return { pdf: Buffer.from(pdf).toString("base64"), coverage };
}

async function acceptSlot(slot: StagedSet["slots"][number]) {
  let candidate: Candidate | undefined;
  let pdf: Uint8Array<ArrayBuffer> | undefined;
  let accepted = false;
  try {
    const transferred = await slot.transferPdf(async (source, signal) => {
      assert(source.byteLength === slot.usage.bytes);
      assert(source.byteLength > PDF_SEAL_TOKEN_LENGTH);
      assert(source.byteLength <= maxPdfBytes);
      pdf = Uint8Array.from({ length: source.byteLength }, (_, index) => {
        const byte = source.byteAt(index);
        assert(byte !== undefined);
        return byte;
      });
      const coverage = await verifyCandidatePdfSealCoverage(
        new PdfValueReader(pdf),
        signal,
      );
      assert(!signal.aborted);
      assert.deepEqual(coverage, slot.coverage);
      candidate = { pdf, coverage };
    });
    assert(transferred && candidate);
    accepted = true;
    return candidate;
  } finally {
    if (!accepted) pdf?.fill(0);
  }
}

type PublicIssuance = {
  leaf: string;
  first: string;
  second: string;
};

async function sealExpectation(encoded: string) {
  assert(typeof encoded === "string");
  assert(encoded.length <= 4 * Math.ceil(PDF_SEAL_DER_CAPACITY / 3));
  const der = Buffer.from(encoded, "base64");
  assert(der.toString("base64") === encoded);
  const issued = await encodeIssuedSealReservation(profile, der);
  assert(issued);
  return { ...issued, validatedDer: der };
}

function checkSlotOrder(
  ordered: readonly { documentSlot: number; documentId: string }[],
  expected: readonly { documentSlot: number; documentId: string }[],
) {
  assert(ordered.length === expected.length);
  for (const [index, slot] of ordered.entries()) {
    assert(slot.documentSlot === expected[index].documentSlot);
    assert(slot.documentId === expected[index].documentId);
  }
}

async function ordinaryExportDocuments() {
  const set = await assemblyDocuments();
  const { owner, runtime, options, slots } = set;
  return {
    ...set,
    readStaged: readStagedStandardSigningSet,
    async stage() {
      const incompleteOwner = createPdfDrawingCancellation();
      const attempt = Object.freeze({
        ...set.attempt,
        owner: incompleteOwner.signal,
      });
      try {
        assert.deepEqual(
          await stageStandardSigningSet(writer, {
            ...options,
            attempt,
            current: () => ({ attempt, runtime }),
            slots: slots.slice(0, 1),
          }),
          { success: false, code: "review_mismatch" },
        );
      } finally {
        incompleteOwner.revoke();
      }
      assert.equal(set.attempt.history, set.fixture.input.history);
      return stageStandardSigningSet(writer, options);
    },
    dispose() {
      owner.revoke();
      set.fixture.cancellation.revoke();
    },
  };
}

async function grantExportDocuments(profile: Kind) {
  const set = await grantAssemblyDocuments(profile);
  return {
    ...set,
    fixture: set.standard.fixture,
    readStaged: readStagedGrantSigningSet,
    stage: () => stageGrantSigningSet(writer, set.options),
  };
}

export async function standardExportFixture(
  issue: (digests: readonly string[]) => PublicIssuance,
  grantProfile?: Kind,
) {
  const documents = grantProfile
    ? await grantExportDocuments(grantProfile)
    : await ordinaryExportDocuments();
  const { attempt, fixture, owner, runtime, slots, dispose } = documents;
  const { stage, readStaged: readStagedStandardExportSet } = documents;
  const { input, keyVersion } = fixture;
  const envelopeKey = Buffer.from(input.envelopeKey);
  const candidates: Candidate[] = [];
  const seals: Awaited<ReturnType<typeof sealExpectation>>[] = [];
  function clearCandidates() {
    for (const { pdf } of candidates) pdf.fill(0);
  }
  try {
    assert.equal(attempt.history.signatures.length, 2);
    const result = await stage();
    assert(result.success);

    let exportSet: unknown;
    const used = await readStagedStandardExportSet(
      result,
      attempt,
      runtime,
      async (staged) => {
        staged.retirementSignal.addEventListener("abort", clearCandidates, {
          once: true,
        });
        assert.equal(staged.attemptId, attempt.attemptId);
        assert.equal(staged.journalHead, attempt.journalHead);
        checkSlotOrder(
          staged.slots.map(({ pixels }) => pixels),
          slots,
        );
        for (const [index, slot] of staged.slots.entries()) {
          assert(staged.isCurrent());
          const { documentVersionId } = slots[index];
          assert.equal(slot.pixels.documentVersionId, documentVersionId);
          assert.equal(slot.pixels.pages.length, index === 0 ? 2 : 1);
          candidates.push(await acceptSlot(slot));
        }
        const scope = {
          mode,
          companyId: attempt.companyId,
          envelopeId: attempt.envelopeId,
          reviewRevisionId: attempt.reviewRevisionId,
        } as const;
        const finalization = { ...scope, finalizationId: staged.attemptId };
        const manifest = {
          ...finalization,
          profile,
          reviewCommitment: attempt.reviewCommitment,
          journalHead: staged.journalHead,
          history: attempt.history,
          slots: slots.map(({ documentVersionId, ...slot }, index) => ({
            ...slot,
            sourceVersionId: documentVersionId,
            resourceId: id(410 + index),
            artifactVersionId: id(420 + index),
            coverage: candidates[index].coverage,
            pixels: staged.slots[index].pixels,
          })),
        };
        const manifestSha256 = digest(Buffer.from(JSON.stringify(manifest)));
        const digests = manifest.slots.map(
          ({ coverage }) => coverage.coveredSha256,
        );
        assert(staged.isCurrent());
        const { leaf, first, second } = issue(digests);
        assert(staged.isCurrent());
        const leafFingerprintSha256 = digest(new X509Certificate(leaf).raw);
        for (const encoded of [first, second]) {
          seals.push(await sealExpectation(encoded));
        }
        const checkedExports = [];
        for (const [index, slot] of manifest.slots.entries()) {
          assert(staged.isCurrent());
          const { coverage: blank, pdf } = candidates[index];
          const issued = seals[index];
          const sealed = await embedIssuedPdfSeal(
            new Blob([pdf]),
            issued.token,
            issued.validatedDer,
            {
              mode,
              remainingSetBytes: maxPdfBytes,
              candidateByteLength: pdf.length,
              candidateFileSha256: blank.fileSha256,
              coveredSha256: blank.coveredSha256,
              profile,
              tokenSha256: issued.tokenSha256,
            },
          );
          const sealedBytes = new Uint8Array(await sealed.pdf.arrayBuffer());
          const context = {
            ...scope,
            resourceId: slot.resourceId,
            purpose,
            keyVersion,
          } as const;
          const other = manifest.slots[1 - index];
          let opened: Buffer | undefined;
          let frame: Buffer | undefined;
          try {
            const encrypted = sealEnvelopePayload(
              envelopeKey,
              context,
              sealedBytes,
            );
            const stored = encodeStandardPdfFrame(
              encrypted,
              purpose,
              pdf.length,
            );
            frame = stored.frame;
            const decoded = decodeStandardPdfFrame(frame, purpose, pdf.length);
            assert.equal(decoded.frameSha256, stored.frameSha256);
            assert.throws(
              () =>
                openEnvelopePayload(
                  envelopeKey,
                  { ...context, resourceId: other.resourceId },
                  decoded.payload,
                ),
              { message: "Unable to open envelope payload." },
            );
            opened = openEnvelopePayload(envelopeKey, context, decoded.payload);
            assert(opened.equals(sealedBytes));
            const coverage = await verifyIssuedPdfSealCoverage(
              new PdfValueReader(opened),
              issued,
            );
            assert.deepEqual(coverage.byteRange, blank.byteRange);
            assert.deepEqual(coverage.reservation, blank.reservation);
            assert.equal(coverage.coveredSha256, blank.coveredSha256);
            assert.equal(coverage.fileSha256, sealed.fileSha256);

            const {
              documentId,
              documentSlot,
              sourceVersionId,
              artifactVersionId,
            } = slot;
            const issuance = {
              ...finalization,
              manifestSha256,
              profile,
              leafFingerprintSha256,
              documentId,
              documentSlot,
              sourceVersionId,
            };
            const receipt = {
              ...issuance,
              coveredSha256: blank.coveredSha256,
              tokenSha256: issued.tokenSha256,
            };
            const selection = { ...issuance, artifactVersionId };
            const completion = { ...selection, fileSha256: sealed.fileSha256 };
            const measured = {
              mode,
              artifactVersionId,
              profile,
              leafFingerprintSha256,
              coveredSha256: coverage.coveredSha256,
              tokenSha256: coverage.tokenSha256,
              fileSha256: coverage.fileSha256,
            };
            assert.deepEqual(
              matchPdfIssuanceEvidence(
                selection,
                receipt,
                completion,
                measured,
              ),
              { issuanceBinding: "match", wholeFile: "match" },
            );

            // The header comment is covered by CMS and leaves the PDF structure intact.
            const comment = opened.indexOf(0x25, opened.indexOf(0x0a) + 1);
            assert(comment > 0 && comment + 1 < blank.reservation.start);
            opened[comment + 1] ^= 1;
            const changed = await verifyIssuedPdfSealCoverage(
              new PdfValueReader(opened),
              issued,
            );
            assert.throws(
              () =>
                matchPdfIssuanceEvidence(selection, receipt, completion, {
                  ...measured,
                  coveredSha256: changed.coveredSha256,
                  fileSha256: changed.fileSha256,
                }),
              mismatch,
            );
            const alteration = projection(opened, changed);
            opened[comment + 1] ^= 1;
            checkedExports.push({
              selection,
              receipt,
              completion,
              measured,
              independent: {
                candidate: projection(pdf, blank),
                recovered: projection(opened, coverage),
                changed: alteration,
              },
            });
          } finally {
            opened?.fill(0);
            sealedBytes.fill(0);
            frame?.fill(0);
          }
        }

        const receipts = checkedExports.map(({ receipt }) => receipt);
        checkSlotOrder(receipts, slots);
        assert.throws(() => checkSlotOrder(receipts.slice(0, 1), slots));
        for (const [index, current] of checkedExports.entries()) {
          const crossed = checkedExports[1 - index].receipt;
          assert.throws(
            () =>
              matchPdfIssuanceEvidence(
                current.selection,
                crossed,
                current.completion,
                current.measured,
              ),
            mismatch,
          );
        }
        assert(staged.isCurrent());
        exportSet = {
          leafFingerprintSha256,
          slots: checkedExports.map(({ independent }) => independent),
        };
      },
    );
    assert(used && exportSet && owner.signal.aborted);
    return exportSet;
  } finally {
    envelopeKey.fill(0);
    clearCandidates();
    for (const { token, validatedDer } of seals) {
      token.fill(0);
      validatedDer.fill(0);
    }
    dispose();
  }
}
