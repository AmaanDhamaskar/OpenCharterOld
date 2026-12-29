// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  checkSigningFieldClearance,
  checkStandardReopenedSigningFieldClearance,
  hasSigningFieldClearance,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import {
  buildSigningMarkStencils,
  buildStandardReopenedSigningMarkStencils,
} from "./signing-mark-stencils.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { pdfStreamLimits } from "./streams.ts";

type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;
type CheckedSet = NonNullable<ReturnType<typeof readPdfFieldSetForReview>>;
type Preflight = NonNullable<Parameters<typeof buildSigningMarkStencils>[1]>;
type Geometry = Parameters<Preflight>[0][number];
type Stencils = Extract<
  ReturnType<typeof buildSigningMarkStencils>,
  { success: true }
>["stencils"];

const defaults = Object.freeze({
  remainingMaskBytes: pdfProcessingLimits.bytesPerSet,
  remainingObjects: 2 * pdfStreamLimits.streams,
  remainingOperators: 2 * pdfSourceOperatorLimits.operators,
  remainingStreamBytes: 2 * pdfStreamLimits.rawBytes,
});

const drawingBudget = z.strictObject({
  remainingMaskBytes: z.int().min(0).max(defaults.remainingMaskBytes),
  remainingObjects: z.int().min(0).max(defaults.remainingObjects),
  remainingOperators: z.int().min(0).max(defaults.remainingOperators),
  remainingStreamBytes: z.int().min(0).max(defaults.remainingStreamBytes),
});

type DrawingBudget = z.output<typeof drawingBudget>;
type DrawingInput = Readonly<{
  normalized: unknown;
  review: unknown;
  assignment: Parameters<typeof validateFieldSubmission>[1];
  draft: unknown;
  signal: AbortSignal;
  budget?: DrawingBudget;
  clearance?: Readonly<{
    budget: unknown;
    render: RenderUnmarkedSigningPage;
  }>;
}>;

const operatorsPerMark = 8;
const decode = Object.freeze([1, 0] as const);

function failure(
  code:
    | "review_mismatch"
    | "processing_limit"
    | "processing_unavailable"
    | "clearance_required"
    | "invalid_submission",
) {
  return Object.freeze({ success: false as const, code });
}

function maskName({ reviewedOrdinal }: Geometry) {
  return `/M${reviewedOrdinal}`;
}

function drawingParts(stencil: Geometry) {
  const { x, y, width, height } = stencil.pdfClip;
  return [
    "q\n",
    x,
    " ",
    y,
    " ",
    width,
    " ",
    height,
    " re W n\n0 g\n",
    stencil.pdfMatrix.join(" "),
    " cm\n",
    maskName(stencil),
    " Do\nQ\n",
  ];
}

function fitsDrawing(geometry: readonly Geometry[], budget: DrawingBudget) {
  const documents = new Map<
    number,
    {
      objects: number;
      operators: number;
      bytes: number;
      pages: Map<number, number>;
    }
  >();
  let objects = 0;
  let operators = 0;
  let streamBytes = 0;
  for (const field of geometry) {
    let document = documents.get(field.documentIndex);
    if (!document) {
      document = { objects: 0, operators: 0, bytes: 0, pages: new Map() };
      documents.set(field.documentIndex, document);
    }
    const previous = document.pages.get(field.page);
    const bytes = drawingParts(field).reduce(
      (sum, part) => sum + part.length,
      0,
    );
    const pageBytes = (previous ?? 0) + bytes;
    const newObjects = previous === undefined ? 2 : 1;
    const maskBytes = field.rowBytes * field.height;
    document.objects += newObjects;
    document.operators += operatorsPerMark;
    document.bytes += bytes + maskBytes;
    document.pages.set(field.page, pageBytes);
    objects += newObjects;
    operators += operatorsPerMark;
    streamBytes += bytes + maskBytes;

    if (
      maskBytes > pdfStreamLimits.rawBytesPerStream ||
      pageBytes > pdfStreamLimits.rawBytesPerStream ||
      document.objects > pdfStreamLimits.streams ||
      document.operators > pdfSourceOperatorLimits.operators ||
      document.bytes > pdfStreamLimits.rawBytes ||
      objects > budget.remainingObjects ||
      operators > budget.remainingOperators ||
      streamBytes > budget.remainingStreamBytes
    ) {
      return false;
    }
  }
  return true;
}

function createDrawing(
  checked: CheckedSet,
  recipientId: string,
  stencils: Stencils,
) {
  const grants = new Set(
    checked.review.grants
      .filter((grant) => grant.recipientId === recipientId)
      .map(({ documentId }) => documentId),
  );
  const byPage = new Map<string, Stencils[number][]>();
  for (const stencil of stencils) {
    const key = `${stencil.documentIndex}:${stencil.page}`;
    const page = byPage.get(key) ?? [];
    page.push(stencil);
    byPage.set(key, page);
  }
  const documents = checked.normalized.documents.flatMap((document, index) => {
    const { documentId, documentVersionId } = document;
    if (!grants.has(documentId)) return [];
    const pages = document.pages.map(({ objectNumber }, pageIndex) => {
      const pageNumber = pageIndex + 1;
      const fields = byPage.get(`${index}:${pageNumber}`) ?? [];
      return Object.freeze({
        pageNumber,
        pageObjectNumber: objectNumber,
        operations: fields.flatMap(drawingParts).join(""),
        masks: Object.freeze(
          fields.map((field) =>
            Object.freeze({
              reviewedOrdinal: field.reviewedOrdinal,
              fieldId: field.fieldId,
              name: maskName(field),
              dictionary: Object.freeze({
                Type: "/XObject",
                Subtype: "/Image",
                ImageMask: true,
                BitsPerComponent: 1,
                Decode: decode,
                Interpolate: false,
                Width: field.width,
                Height: field.height,
                Length: maskByteLength(field.bytes),
              }),
              bytes: field.bytes,
            }),
          ),
        ),
      });
    });
    return [
      Object.freeze({
        documentId,
        documentVersionId,
        documentSlot: index + 1,
        pages: Object.freeze(pages),
      }),
    ];
  });
  return Object.freeze({
    profile: "static-mark-v1" as const,
    documents: Object.freeze(documents),
  });
}

function isFrozenRecord(value: unknown): value is object {
  return value !== null && typeof value === "object" && Object.isFrozen(value);
}

function isImmutableDraft(value: unknown) {
  if (!isFrozenRecord(value)) return false;
  // Read fixed own data properties so proxy getters cannot substitute entries.
  const entries: unknown = Object.getOwnPropertyDescriptor(
    value,
    "entries",
  )?.value;
  if (!Array.isArray(entries)) return false;
  const length = Object.getOwnPropertyDescriptor(entries, "length");
  const count: unknown = length?.value;
  if (
    length?.writable !== false ||
    typeof count !== "number" ||
    count < 1 ||
    count > envelopePlanLimits.fields ||
    !Object.isFrozen(entries)
  ) {
    return false;
  }
  for (let index = 0; index < count; index++) {
    const entry: unknown = Object.getOwnPropertyDescriptor(
      entries,
      String(index),
    )?.value;
    if (!isFrozenRecord(entry)) return false;
  }
  return true;
}

function maskByteLength(bytes: Uint8Array) {
  return Reflect.get(Uint8Array.prototype, "byteLength", bytes) as number;
}

function clearMasks(stencils: Stencils) {
  for (const { bytes } of stencils) {
    // A detached mask has no bytes left to clear.
    if (maskByteLength(bytes) > 0) Uint8Array.prototype.fill.call(bytes, 0);
  }
}

/** Prepare only the current signer's page additions on a fresh or sealed set. */
export function buildSigningMarkDrawing(input: DrawingInput) {
  return buildDrawing(input, "normalized-or-sealed");
}

export function buildStandardReopenedSigningMarkDrawing(input: DrawingInput) {
  return buildDrawing(input, "standard");
}

async function buildDrawing(input: DrawingInput, lane: Lane) {
  let staged: Stencils = [];
  let released = false;
  try {
    const { normalized, review, assignment, draft, signal, clearance } = input;
    if (!(signal instanceof AbortSignal)) return failure("review_mismatch");
    if (signal.aborted) return failure("processing_unavailable");
    const checked = readPdfFieldSetForReview(normalized, review, lane);
    if (!checked?.reviewScope) return failure("review_mismatch");
    const limits = drawingBudget.safeParse(
      recordData(input.budget ?? defaults, 4),
    );
    if (!limits.success) return failure("processing_limit");
    // T17 returns a deeply frozen draft. Require that shape before T17
    // snapshots any value, so later entries cannot change earlier ones.
    if (!isImmutableDraft(draft)) {
      return failure("invalid_submission");
    }
    const scope = { ...checked.reviewScope, plan: checked.review.plan };
    const original = validateFieldSubmission(scope, assignment, draft);
    if (!original.success) return Object.freeze(original);
    const initialDraft = original.draft;
    const { companyId, envelopeId, reviewRevisionId, recipientId } =
      initialDraft;
    const signer = { companyId, envelopeId, reviewRevisionId, recipientId };
    const bound = { normalized, review, signal };

    function sameBinding() {
      return (
        input.normalized === normalized &&
        input.review === review &&
        input.assignment === assignment &&
        input.signal === signal &&
        input.draft === draft
      );
    }

    function isCurrent() {
      if (!sameBinding() || !hasSigningFieldClearance(bound, lane)) {
        return false;
      }
      // Revalidate the live assignment against T17's private frozen copy.
      return (
        validateFieldSubmission(scope, assignment, initialDraft).success &&
        hasSigningFieldClearance(bound, lane) &&
        sameBinding() &&
        !signal.aborted
      );
    }

    if (signal.aborted) return failure("processing_unavailable");
    if (!sameBinding()) return failure("review_mismatch");
    if (!hasSigningFieldClearance(bound, lane)) {
      if (!clearance) return failure("clearance_required");
      const check =
        lane === "standard"
          ? checkStandardReopenedSigningFieldClearance
          : checkSigningFieldClearance;
      const result = await check(
        { ...bound, budget: clearance.budget },
        clearance.render,
      );
      if (!result.success) return result;
    }
    if (signal.aborted) return failure("processing_unavailable");
    if (!isCurrent()) return failure("review_mismatch");
    // Use T17's detached, ordered draft for preflight and rasterization.
    const build =
      lane === "standard"
        ? buildStandardReopenedSigningMarkStencils
        : buildSigningMarkStencils;
    const marks = build(
      {
        ...bound,
        assignment: signer,
        draft: initialDraft,
        maxMaskBytes: limits.data.remainingMaskBytes,
      },
      (geometry) => fitsDrawing(geometry, limits.data),
    );
    if (!marks.success) return marks;
    staged = marks.stencils;
    let drawing: ReturnType<typeof createDrawing> | undefined = createDrawing(
      checked,
      signer.recipientId,
      staged,
    );
    if (!isCurrent()) {
      return failure(
        signal.aborted ? "processing_unavailable" : "review_mismatch",
      );
    }

    function discard() {
      if (!drawing) return;
      drawing = undefined;
      signal.removeEventListener("abort", discard);
      clearMasks(staged);
      staged = [];
    }
    function read() {
      if (!drawing) return undefined;
      try {
        if (
          isCurrent() &&
          staged.every(
            ({ bytes, rowBytes, height }) =>
              maskByteLength(bytes) === rowBytes * height,
          )
        ) {
          return drawing;
        }
      } catch {
        // Keep errors from caller-owned inputs inside the job.
      }
      discard();
      return undefined;
    }
    signal.addEventListener("abort", discard, { once: true });
    released = true;
    return Object.freeze({ success: true as const, read, discard });
  } catch {
    return failure("processing_unavailable");
  } finally {
    if (!released) clearMasks(staged);
  }
}
