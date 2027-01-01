// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { checkDocumentGrants } from "../document-grants.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { freezeNormalizedPdfSet } from "../pdf/normalized-freeze.ts";
import { admitPdfSourceSet } from "../pdf/source-admission.ts";
import { digest, fixture } from "../review-commitment.fixture.ts";
import { sealSharedPdf } from "../sealed/payloads.ts";
import { encodeSealedPdfFrame } from "../sealed/shared-pdf-frame.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const testKey = new Uint8Array(32).fill(19);
const side = 96;
const rgb = side * side * 3;

export function previewBytes(pageCount: number) {
  const bytes = Buffer.alloc(8 + pageCount * (8 + rgb), 0);
  bytes.write("OCGP");
  bytes.writeUInt16BE(0x0100, 4);
  bytes.writeUInt16BE(pageCount, 6);
  for (let index = 0; index < pageCount; index += 1) {
    const offset = 8 + index * (8 + rgb);
    bytes.writeUInt16BE(side, offset);
    bytes.writeUInt16BE(side, offset + 2);
    bytes.writeUInt32BE(rgb, offset + 4);
    bytes.fill(index + 64, offset + 8, offset + 8 + rgb);
  }
  return bytes;
}

export async function encryptedDocumentFixture(
  mode: "standard" | "sealed",
  purpose: "signing" | "secure-send",
) {
  const review = fixture(mode, purpose);
  for (const [index, field] of review.assignment.fields.entries()) {
    field.width = 4_000;
    field.height = 3_000;
    Object.assign(review.assignment.review.plan.fields[index].rect, {
      width: field.width,
      height: field.height,
    });
  }
  return { review, ...(await encryptDocumentReview(review)) };
}

export async function encryptDocumentReview(
  review: Pick<
    ReturnType<typeof fixture>,
    "review" | "artifacts" | "assignment"
  >,
) {
  const { mode } = review.review;
  const checked = checkDocumentGrants(review.assignment.review);
  assert(checked.success);
  const sources = await Promise.all(
    review.assignment.documents.map(async (document) => {
      const pdf = await writer.PDFDocument.create({ updateMetadata: false });
      for (let index = 0; index < document.pageCount; index += 1) {
        pdf.addPage([side / 2, side / 2]);
      }
      const bytes = new Uint8Array(await pdf.save({ useObjectStreams: false }));
      return {
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        pageCount: document.pageCount,
        byteLength: bytes.length,
        bytes,
        snapshot: new Blob([bytes]),
      };
    }),
  );
  const admitted = await admitPdfSourceSet(
    {
      mode,
      stage: "input",
      documents: sources.map(
        ({ documentId, documentVersionId, pageCount, byteLength }) => ({
          documentId,
          documentVersionId,
          pageCount,
          byteLength,
        }),
      ),
    },
    checked.review,
    sources.map(({ documentId, documentVersionId, snapshot }) => ({
      documentId,
      documentVersionId,
      snapshot,
    })),
  );
  assert(admitted.success);
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
    sealedKeyParameters,
  } = review.review;
  const normalized = await freezeNormalizedPdfSet(
    writer,
    {
      review: checked.review,
      sourceSet: admitted,
      reviewScope: { companyId, envelopeId, reviewRevisionId },
    },
    async (source) => {
      let index = 0;
      return async () => {
        const page = source.geometry.pages[index++];
        if (!page) return undefined;
        const observed = {
          ...page,
          documentId: source.documentId,
          documentVersionId: source.documentVersionId,
          pageNumber: index,
          format: "rgb8" as const,
          byteLength: page.pixels * 3,
        };
        return {
          observed,
          async rasterize(length) {
            return { observed, rgb: new Uint8Array(length).fill(index + 63) };
          },
        };
      };
    },
  );
  const pdfs = await Promise.all(
    normalized.documents.map(
      async ({ pdf }) => new Uint8Array(await pdf.arrayBuffer()),
    ),
  );
  const budget = pdfProcessingLimits.bytesPerSet;
  for (const row of review.artifacts) {
    const {
      keyVersion,
      documentSlot,
      resourceId,
      documentId,
      documentVersionId,
    } = row;
    const isSource = row.artifactPurpose !== "normalized-pdf";
    const index = documentSlot - 1;
    const bytes = isSource ? sources[index].bytes : pdfs[index];
    let frame: Uint8Array;
    if (mode === "standard") {
      assert(keyVersion !== null);
      const purpose = isSource ? "input-pdf" : "normalized-pdf";
      frame = encodeStandardPdfFrame(
        sealEnvelopePayload(
          testKey,
          {
            mode,
            companyId,
            envelopeId,
            reviewRevisionId,
            resourceId,
            keyVersion,
            purpose,
          },
          bytes,
        ),
        purpose,
        budget,
      ).frame;
    } else {
      const purpose = isSource ? "document" : "normalized-pdf";
      const encoded = await encodeSealedPdfFrame(
        await sealSharedPdf(
          "Synthetic sealed document fixture",
          sealedKeyParameters,
          {
            companyId,
            envelopeId,
            reviewRevisionId,
            revision: reviewRevisionNumber,
            resourceId,
            documentId,
            documentSlot,
            sourceVersionId: documentVersionId,
            purpose,
          },
          bytes,
        ),
        purpose,
        budget,
      );
      frame = encoded.frame;
    }
    row.frame = Buffer.from(frame);
    row.frameSha256 = digest(frame);
  }

  return {
    sources: sources.map((source, index) => ({
      ...source,
      pixels: admitted.documents[index].geometry.pixels,
    })),
    pdfs,
    key: () => new Uint8Array(testKey),
  };
}
