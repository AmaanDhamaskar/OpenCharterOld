// SPDX-License-Identifier: AGPL-3.0-or-later

import { envelopePlanLimits, type EnvelopePlan } from "../envelope-plan.ts";
import { matchReviewedPdfSet } from "./limits.ts";
import { readNormalizedPdfSetForReview } from "./normalized-freeze.ts";
import { readReopenedPdfSetForReview } from "./review-rendition-set.ts";

type Field = EnvelopePlan["fields"][number];
export function readPdfFieldSetForReview(
  input: unknown,
  review: unknown,
  lane: "normalized-or-sealed" | "standard" = "normalized-or-sealed",
) {
  if (lane === "standard") {
    return readReopenedPdfSetForReview(input, review, "standard");
  }
  return (
    readNormalizedPdfSetForReview(input, review) ??
    readReopenedPdfSetForReview(input, review, "sealed")
  );
}

type CheckedSet = NonNullable<ReturnType<typeof readPdfFieldSetForReview>>;
type MeasuredDocument = CheckedSet["normalized"]["documents"][number];
type Page = MeasuredDocument["pages"][number];

const planScale = BigInt(envelopePlanLimits.pageUnits);
const unitsPerPoint = 1_000_000n * planScale;
const unitsPerPixel = unitsPerPoint / 2n;
const unitsPerClipStep = unitsPerPoint / 1_024n;

function ceilDivide(value: bigint, divisor: bigint) {
  return (value + divisor - 1n) / divisor;
}

function clipToken(steps: bigint) {
  const units = steps * unitsPerClipStep;
  const whole = units / unitsPerPoint;
  const fraction = (units % unitsPerPoint)
    .toString()
    .padStart(10, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function mapRectangle(rect: Field["rect"], page: Page) {
  const { x, y, width, height } = rect;
  const pageWidth = BigInt(page.widthMillionths);
  const pageHeight = BigInt(page.heightMillionths);
  const pageTop = pageHeight * planScale;
  // Multiply before dividing so the original millionth-point edges stay exact.
  const left = pageWidth * BigInt(x);
  const top = pageHeight * BigInt(y);
  const right = pageWidth * BigInt(x + width);
  const bottom = pageHeight * BigInt(y + height);

  // Only whole pixel cells inside the field can receive painted output.
  const pixelLeft = ceilDivide(left, unitsPerPixel);
  const pixelTop = ceilDivide(top, unitsPerPixel);
  const pixelRight = right / unitsPerPixel;
  const pixelBottom = bottom / unitsPerPixel;
  if (
    pixelLeft >= pixelRight ||
    pixelTop >= pixelBottom ||
    pixelRight > BigInt(page.pixelWidth) ||
    pixelBottom > BigInt(page.pixelHeight)
  ) {
    return undefined;
  }

  // Serialize strictly inside those cells using exactly representable PDF numbers.
  const clipLeft = (pixelLeft * unitsPerPixel) / unitsPerClipStep + 1n;
  const clipBottom =
    (pageTop - pixelBottom * unitsPerPixel) / unitsPerClipStep + 1n;
  const clipRight =
    ceilDivide(pixelRight * unitsPerPixel, unitsPerClipStep) - 1n;
  const clipTop =
    ceilDivide(pageTop - pixelTop * unitsPerPixel, unitsPerClipStep) - 1n;
  if (clipLeft >= clipRight || clipBottom >= clipTop) {
    return undefined;
  }

  return {
    pdfBoundsInTenBillionths: Object.freeze({
      left: Number(left),
      bottom: Number(pageTop - bottom),
      right: Number(right),
      top: Number(pageTop - top),
    }),
    pixelBounds: Object.freeze({
      left: Number(pixelLeft),
      top: Number(pixelTop),
      right: Number(pixelRight),
      bottom: Number(pixelBottom),
    }),
    pdfClip: Object.freeze({
      x: clipToken(clipLeft),
      y: clipToken(clipBottom),
      width: clipToken(clipRight - clipLeft),
      height: clipToken(clipTop - clipBottom),
    }),
  };
}

function failure(
  code: "review_mismatch" | "processing_limit" | "unusable_field_geometry",
) {
  return Object.freeze({ success: false as const, code });
}

/** Map all reviewed fields inside the private writer or reopening job. */
export function mapNormalizedPdfFields(
  normalizedInput: unknown,
  review: unknown,
) {
  return mapCheckedPdfFields(readPdfFieldSetForReview(normalizedInput, review));
}

export function mapStandardReopenedPdfFields(input: unknown, review: unknown) {
  return mapCheckedPdfFields(
    readPdfFieldSetForReview(input, review, "standard"),
  );
}

/** Apply the reviewed field mapping to a privately measured normalized set. */
export function mapCheckedPdfFields(
  checked:
    | {
        review: CheckedSet["review"];
        normalized: Pick<CheckedSet["normalized"], "mode" | "stage"> & {
          documents: readonly Pick<
            MeasuredDocument,
            "documentId" | "documentVersionId" | "pages" | "byteLength"
          >[];
        };
      }
    | undefined,
) {
  if (!checked) {
    return failure("review_mismatch");
  }
  const { normalized } = checked;
  const measured = matchReviewedPdfSet(
    {
      mode: normalized.mode,
      stage: normalized.stage,
      documents: normalized.documents.map((document) => ({
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        pageCount: document.pages.length,
        byteLength: document.byteLength,
      })),
    },
    checked.review,
  );
  if (!measured.success) {
    return failure(
      measured.code === "processing_limit" ? measured.code : "review_mismatch",
    );
  }

  const documents = new Map(
    normalized.documents.map((document, index) => [
      document.documentId,
      { document, index },
    ]),
  );
  const fields = [];
  for (const field of checked.review.plan.fields) {
    const slot = documents.get(field.documentId);
    const page = slot?.document.pages[field.page - 1];
    if (!slot || !page) {
      return failure("review_mismatch");
    }
    const mapped = mapRectangle(field.rect, page);
    if (!mapped) {
      return failure("unusable_field_geometry");
    }
    const { id, kind, recipientId, documentId } = field;
    fields.push(
      Object.freeze({
        id,
        kind,
        recipientId,
        documentId,
        documentIndex: slot.index,
        documentVersionId: slot.document.documentVersionId,
        page: field.page,
        pageObjectNumber: page.objectNumber,
        ...mapped,
      }),
    );
  }
  return Object.freeze({
    success: true as const,
    fields: Object.freeze(fields),
  });
}
