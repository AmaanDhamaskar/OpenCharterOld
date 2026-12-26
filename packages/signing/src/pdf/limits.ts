// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { checkDocumentGrants } from "../document-grants.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";

const mebibyte = 1024 * 1024;

export const pdfProcessingLimits = Object.freeze({
  documents: 8,
  sourceBytesPerDocument: 8 * mebibyte,
  standardBytesPerArtifact: 24 * mebibyte,
  sealedBytesPerArtifact: 16 * mebibyte,
  bytesPerSet: 32 * mebibyte,
  pagesPerDocument: 128,
  pagesPerSet: 200,
  renderSide: 4_096,
  renderPixels: 16_000_000,
  signatureReservationBytes: PDF_SEAL_TOKEN_LENGTH,
});

const idSchema = z.guid().length(36).toLowerCase();
const countSchema = z.int().positive();
const documentSchema = z.strictObject({
  documentId: idSchema,
  documentVersionId: idSchema,
  pageCount: countSchema,
  byteLength: countSchema,
});
const setSchema = z.strictObject({
  mode: z.enum(["standard", "sealed"]),
  stage: z.enum(["input", "normalized", "candidate", "final"]),
  documents: z.array(documentSchema).min(1).max(pdfProcessingLimits.documents),
});
const dimensionsSchema = z.strictObject({
  width: countSchema,
  height: countSchema,
});

type PdfSet = z.infer<typeof setSchema>;
type ReviewedPlan = Extract<
  ReturnType<typeof checkDocumentGrants>,
  { success: true }
>["review"];
type PdfLimitFailure = {
  success: false;
  code: "invalid_shape" | "processing_limit";
};
type PdfSetResult =
  | PdfLimitFailure
  | { success: false; code: "duplicate" | "review_mismatch" }
  | {
      success: true;
      set: PdfSet;
      totalBytes: number;
      totalPages: number;
    };

function readDataProperty(input: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid PDF limit data.");
  }
  return descriptor.value;
}

function readRecord(input: unknown, keys: readonly string[]) {
  if (input === null || typeof input !== "object") {
    throw new Error("Invalid PDF limit record.");
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(input).length !== keys.length
  ) {
    throw new Error("Invalid PDF limit record.");
  }
  return Object.fromEntries(
    keys.map((key) => [key, readDataProperty(input, key)]),
  );
}

function readSet(
  input: unknown,
): PdfLimitFailure | { success: true; set: PdfSet } {
  try {
    const { mode, stage, documents } = readRecord(input, [
      "mode",
      "stage",
      "documents",
    ]);
    if (
      !Array.isArray(documents) ||
      Object.getPrototypeOf(documents) !== Array.prototype
    ) {
      return { success: false, code: "invalid_shape" };
    }
    const length: unknown = Object.getOwnPropertyDescriptor(
      documents,
      "length",
    )?.value;
    if (
      typeof length !== "number" ||
      !Number.isSafeInteger(length) ||
      length < 1
    ) {
      return { success: false, code: "invalid_shape" };
    }
    if (length > pdfProcessingLimits.documents) {
      return { success: false, code: "processing_limit" };
    }
    if (Reflect.ownKeys(documents).length !== length + 1) {
      return { success: false, code: "invalid_shape" };
    }

    const rows = Array.from({ length }, (_, index) =>
      readRecord(readDataProperty(documents, String(index)), [
        "documentId",
        "documentVersionId",
        "pageCount",
        "byteLength",
      ]),
    );
    const parsed = setSchema.safeParse({ mode, stage, documents: rows });
    if (parsed.success) {
      return { success: true, set: parsed.data };
    }
  } catch {
    return { success: false, code: "invalid_shape" };
  }
  return { success: false, code: "invalid_shape" };
}

function checkSet(input: unknown, projected: boolean): PdfSetResult {
  const parsed = readSet(input);
  if (!parsed.success) {
    return parsed;
  }

  const { set } = parsed;
  const { documents, mode, stage } = set;
  let bytesPerDocument = pdfProcessingLimits.sourceBytesPerDocument;
  if (stage !== "input") {
    bytesPerDocument =
      mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
  }
  const reservation =
    stage === "candidate" || stage === "final"
      ? pdfProcessingLimits.signatureReservationBytes
      : 0;
  const uncountedBytes = projected ? reservation : 0;

  const documentIds = new Set<string>();
  const versionIds = new Set<string>();
  let totalBytes = 0;
  let totalPages = 0;
  for (const document of documents) {
    const { documentId, documentVersionId, byteLength, pageCount } = document;
    if (documentIds.has(documentId) || versionIds.has(documentVersionId)) {
      return { success: false, code: "duplicate" };
    }
    documentIds.add(documentId);
    versionIds.add(documentVersionId);
    if (
      byteLength > bytesPerDocument - uncountedBytes ||
      pageCount > pdfProcessingLimits.pagesPerDocument
    ) {
      return { success: false, code: "processing_limit" };
    }
    document.byteLength = byteLength + uncountedBytes;
    if (document.byteLength <= reservation) {
      return { success: false, code: "invalid_shape" };
    }
    totalBytes += document.byteLength;
    totalPages += pageCount;
    if (
      totalBytes > pdfProcessingLimits.bytesPerSet ||
      totalPages > pdfProcessingLimits.pagesPerSet
    ) {
      return { success: false, code: "processing_limit" };
    }
  }
  return { success: true, set, totalBytes, totalPages };
}

/** Project full lengths and add the token for candidate and final PDFs. */
export function checkPdfSetProjection(input: unknown): PdfSetResult {
  return checkSet(input, true);
}

/** Check full measured counts against the checked review's ordered slots. */
export function matchReviewedPdfSet(
  input: unknown,
  review: ReviewedPlan,
): PdfSetResult {
  const checked = checkSet(input, false);
  if (!checked.success) {
    return checked;
  }

  const { mode, documents } = checked.set;
  const planned = review.plan.documents;
  if (
    mode !== review.mode ||
    documents.length !== planned.length ||
    documents.length !== review.reviewedDocuments.length
  ) {
    return { success: false, code: "review_mismatch" };
  }
  const versions = new Map(
    review.reviewedDocuments.map(({ documentId, documentVersionId }) => [
      documentId,
      documentVersionId,
    ]),
  );
  for (const [index, document] of documents.entries()) {
    const { id, pageCount } = planned[index];
    if (
      id !== document.documentId ||
      pageCount !== document.pageCount ||
      versions.get(id) !== document.documentVersionId
    ) {
      return { success: false, code: "review_mismatch" };
    }
  }
  return checked;
}

/** Check a pixel surface's dimensions before allocating it. */
export function checkPdfRenderDimensions(
  input: unknown,
):
  | PdfLimitFailure
  | { success: true; width: number; height: number; pixels: number } {
  try {
    const parsed = dimensionsSchema.safeParse(
      readRecord(input, ["width", "height"]),
    );
    if (parsed.success) {
      const { width, height } = parsed.data;
      if (
        width > pdfProcessingLimits.renderSide ||
        height > pdfProcessingLimits.renderSide ||
        width * height > pdfProcessingLimits.renderPixels
      ) {
        return { success: false, code: "processing_limit" };
      }
      return { success: true, width, height, pixels: width * height };
    }
  } catch {
    return { success: false, code: "invalid_shape" };
  }
  return { success: false, code: "invalid_shape" };
}
