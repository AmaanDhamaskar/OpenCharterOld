// SPDX-License-Identifier: AGPL-3.0-or-later

import { validateFieldSubmission } from "../field-submissions.ts";
import {
  mapNormalizedPdfFields,
  mapStandardReopenedPdfFields,
  readPdfFieldSetForReview,
} from "./field-coordinates.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { hasSigningGlyph, lookupSigningGlyph } from "./signing-glyphs.ts";

const glyphWidth = 12;
const advance = 13;
const height = 24;
const margin = 4;
const maximumSlotBytes = pdfProcessingLimits.sealedBytesPerArtifact;

type MappedField = Extract<
  ReturnType<typeof mapNormalizedPdfFields>,
  { success: true }
>["fields"][number];
type FailureCode =
  | Extract<
      ReturnType<typeof mapNormalizedPdfFields>,
      { success: false }
    >["code"]
  | Extract<
      ReturnType<typeof validateFieldSubmission>,
      { success: false }
    >["code"]
  | "mark_does_not_fit"
  | "unsupported_glyph"
  | "processing_unavailable";

type MarkSetRequest = Readonly<{
  normalized: unknown;
  review: unknown;
  maxMaskBytes?: number;
  signal?: AbortSignal;
}>;

type MarkRequest = MarkSetRequest &
  Readonly<{
    assignment: Parameters<typeof validateFieldSubmission>[1];
    draft: unknown;
  }>;

type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;

const minimumWidths: Record<MappedField["kind"], number> = {
  signature: glyphWidth,
  initials: glyphWidth,
  date: advance * 10 - 1,
  text: glyphWidth,
  checkbox: height,
};

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

function fits(field: MappedField, width: number) {
  const { left, top, right, bottom } = field.pixelBounds;
  return (
    right - left >= width + 2 * margin && bottom - top >= height + 2 * margin
  );
}

export function checkSigningMarkLayout(
  normalized: unknown,
  review: unknown,
  signal: AbortSignal | undefined,
  lane: Lane,
) {
  if (isPdfJobAborted(signal)) return failure("processing_unavailable");
  const layout =
    lane === "standard"
      ? mapStandardReopenedPdfFields(normalized, review)
      : mapNormalizedPdfFields(normalized, review);
  if (!layout.success) return layout;
  for (const field of layout.fields) {
    if (!fits(field, minimumWidths[field.kind])) {
      return failure("mark_does_not_fit");
    }
  }
  return isPdfJobAborted(signal) ? failure("processing_unavailable") : layout;
}

function preflightLayout(
  normalized: unknown,
  review: unknown,
  signal: AbortSignal | undefined,
  lane: Lane,
) {
  const layout = checkSigningMarkLayout(normalized, review, signal, lane);
  return layout.success ? Object.freeze({ success: true as const }) : layout;
}

/** Check minimum T86 dimensions for every planned field before plan approval. */
export function preflightSigningMarkLayout(
  normalized: unknown,
  review: unknown,
  signal?: AbortSignal,
) {
  return preflightLayout(normalized, review, signal, "normalized-or-sealed");
}

export function preflightStandardReopenedSigningMarkLayout(
  normalized: unknown,
  review: unknown,
  signal?: AbortSignal,
) {
  return preflightLayout(normalized, review, signal, "standard");
}

function pointsToken(millionths: number) {
  const whole = Math.floor(millionths / 1_000_000);
  const fraction = (millionths % 1_000_000)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function stencilGeometry(
  field: MappedField,
  reviewedOrdinal: number,
  width: number,
  rowBytes: number,
  pageHeightMillionths: number,
) {
  const x = field.pixelBounds.left + margin;
  const y = field.pixelBounds.top + margin;
  return Object.freeze({
    fieldId: field.id,
    kind: field.kind,
    documentId: field.documentId,
    documentVersionId: field.documentVersionId,
    documentIndex: field.documentIndex,
    page: field.page,
    pageObjectNumber: field.pageObjectNumber,
    reviewedOrdinal,
    x,
    y,
    width,
    height,
    rowBytes,
    pdfClip: field.pdfClip,
    pdfMatrix: Object.freeze([
      pointsToken(width * 500_000),
      "0",
      "0",
      pointsToken(height * 500_000),
      pointsToken(x * 500_000),
      pointsToken(pageHeightMillionths - (y + height) * 500_000),
    ] as const),
  });
}

type Geometry = ReturnType<typeof stencilGeometry>;
type Stencil = Readonly<Geometry & { bytes: Uint8Array<ArrayBuffer> }>;
type Preflight = (geometry: readonly Geometry[]) => boolean;
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];
type ReadDrafts = (
  review: Parameters<typeof validateFieldSubmission>[0],
) =>
  | Readonly<{ success: true; drafts: readonly Draft[] }>
  | Readonly<{ success: false; code: FailureCode }>;

function paintCheckbox({ bytes, rowBytes }: Stencil, checked: boolean) {
  // The first and last two pixels of each interior row are the vertical edges.
  for (let y = 0; y < height; y++) {
    const index = y * rowBytes;
    bytes[index] = 0xc0;
    bytes[index + 2] = 0x03;
  }
  bytes.fill(0xff, 0, 2 * rowBytes);
  bytes.fill(0xff, (height - 2) * rowBytes);
  if (!checked) return;

  function block(cx: number, cy: number) {
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        bytes[y * rowBytes + (x >>> 3)] |= 0x80 >>> (x % 8);
      }
    }
  }

  for (let i = 0; i <= 4; i++) block(5 + i, 10 + i);
  for (let i = 0; i <= 9; i++) block(9 + i, 14 - i);
}

function paintText({ bytes, rowBytes }: Stencil, value: string) {
  let x = 0;
  for (const scalar of value) {
    const glyph = lookupSigningGlyph(scalar);
    if (!glyph) throw new Error("unsupported_glyph");
    const column = x >>> 3;
    const offset = x % 8;
    for (let y = 0; y < height; y++) {
      // Align the 12 bits in a 24-bit window at the glyph's starting byte.
      // Every glyph spans two bytes, or three when it starts after bit four.
      const bits = glyph[y] << (12 - offset);
      const index = y * rowBytes + column;
      bytes[index] |= bits >>> 16;
      bytes[index + 1] |= (bits >>> 8) & 0xff;
      if (offset > 4) bytes[index + 2] |= bits & 0xff;
    }
    glyph.fill(0);
    x += advance;
  }
}

/** Build one exact private projection for a trusted current signer assignment. */
export function buildSigningMarkStencils(
  request: MarkRequest,
  preflight?: Preflight,
) {
  return buildSingleSignerStencils(request, "normalized-or-sealed", preflight);
}

export function buildStandardReopenedSigningMarkStencils(
  request: MarkRequest,
  preflight?: Preflight,
) {
  return buildSingleSignerStencils(request, "standard", preflight);
}

/** Project the complete receipt-checked standard drafts in whole-plan order. */
export function buildStandardReopenedSigningMarkSetStencils(
  request: MarkSetRequest,
  drafts: readonly Draft[],
  preflight: Preflight,
) {
  return buildStencils(
    request,
    "standard",
    () => ({ success: true, drafts }),
    (geometry) => preflight?.(geometry) === true,
    true,
  );
}

function buildSingleSignerStencils(
  request: MarkRequest,
  lane: Lane,
  preflight?: Preflight,
) {
  return buildStencils(
    request,
    lane,
    (review) => {
      const validated = validateFieldSubmission(
        review,
        request.assignment,
        request.draft,
      );
      return validated.success
        ? { success: true, drafts: [validated.draft] }
        : validated;
    },
    preflight,
  );
}

function buildStencils(
  {
    normalized,
    review,
    maxMaskBytes = pdfProcessingLimits.bytesPerSet,
    signal,
  }: MarkSetRequest,
  lane: Lane,
  readDrafts: ReadDrafts,
  preflight?: Preflight,
  complete = false,
) {
  const stencils: Stencil[] = [];
  let released = false;
  try {
    const layout = checkSigningMarkLayout(normalized, review, signal, lane);
    if (!layout.success) return layout;
    const checked = readPdfFieldSetForReview(normalized, review, lane);
    if (!checked?.reviewScope) return failure("review_mismatch");
    const validated = readDrafts({
      ...checked.reviewScope,
      plan: checked.review.plan,
    });
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");
    if (!validated.success) return failure(validated.code);
    // Snapshotting decoded entries may run caller code on a non-plain input.
    if (!readPdfFieldSetForReview(normalized, review, lane)) {
      return failure("review_mismatch");
    }
    if (!Number.isSafeInteger(maxMaskBytes) || maxMaskBytes < 0) {
      return failure("processing_limit");
    }

    const entries = new Map<
      string,
      Readonly<{ recipientId: string; entry: Draft["entries"][number] }>
    >();
    if (
      complete &&
      validated.drafts.length !== checked.review.plan.recipients.length
    ) {
      return failure("review_mismatch");
    }
    for (const draft of validated.drafts) {
      if (
        draft.companyId !== checked.reviewScope.companyId ||
        draft.envelopeId !== checked.reviewScope.envelopeId ||
        draft.reviewRevisionId !== checked.reviewScope.reviewRevisionId
      ) {
        return failure("review_mismatch");
      }
      for (const entry of draft.entries) {
        if (entries.has(entry.fieldId)) return failure("review_mismatch");
        entries.set(entry.fieldId, { recipientId: draft.recipientId, entry });
      }
    }
    if (complete && entries.size !== layout.fields.length) {
      return failure("review_mismatch");
    }
    const slotBytes = checked.normalized.documents.map(() => 0);
    const byteLimit = Math.min(maxMaskBytes, pdfProcessingLimits.bytesPerSet);
    const pending = [];
    let totalBytes = 0;
    for (const [reviewedOrdinal, field] of layout.fields.entries()) {
      const owned = entries.get(field.id);
      if (!owned) continue;
      if (
        field.recipientId !== owned.recipientId ||
        field.kind !== owned.entry.kind
      ) {
        return failure("review_mismatch");
      }
      const { value } = owned.entry;
      let width = height;
      if (typeof value === "string") {
        let columns = 0;
        for (const scalar of value) {
          if (!hasSigningGlyph(scalar)) return failure("unsupported_glyph");
          columns += advance;
        }
        width = columns - 1;
      }
      if (!fits(field, width)) return failure("mark_does_not_fit");

      const rowBytes = Math.ceil(width / 8);
      const byteLength = rowBytes * height;
      totalBytes += byteLength;
      slotBytes[field.documentIndex] += byteLength;
      if (
        totalBytes > byteLimit ||
        slotBytes[field.documentIndex] > maximumSlotBytes
      ) {
        return failure("processing_limit");
      }
      const page =
        checked.normalized.documents[field.documentIndex].pages[field.page - 1];
      const geometry = stencilGeometry(
        field,
        reviewedOrdinal,
        width,
        rowBytes,
        page.heightMillionths,
      );
      pending.push({ geometry, value });
    }
    if (pending.length !== entries.size) return failure("review_mismatch");

    if (
      preflight &&
      !preflight(Object.freeze(pending.map(({ geometry }) => geometry)))
    ) {
      return failure("processing_limit");
    }

    // T14 and T17 bound field count and text lengths. Fit bounds dimensions,
    // and the complete padded byte count bounds raster work.
    for (const { geometry, value } of pending) {
      if (isPdfJobAborted(signal)) return failure("processing_unavailable");
      const stencil = Object.freeze({
        ...geometry,
        bytes: new Uint8Array(geometry.rowBytes * geometry.height),
      });
      stencils.push(stencil);
      if (typeof value === "boolean") paintCheckbox(stencil, value);
      else paintText(stencil, value);
    }
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");

    if (!readPdfFieldSetForReview(normalized, review, lane)) {
      return failure("review_mismatch");
    }
    const result = Object.freeze({
      success: true as const,
      profile: "static-mark-v1" as const,
      stencils: Object.freeze(stencils),
    });
    released = true;
    return result;
  } catch {
    return failure("processing_unavailable");
  } finally {
    if (!released) {
      for (const { bytes } of stencils) bytes.fill(0);
    }
  }
}
