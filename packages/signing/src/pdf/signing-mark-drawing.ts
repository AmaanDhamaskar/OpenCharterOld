// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  checkSigningFieldClearance,
  checkStandardReopenedSigningFieldClearance,
  readSigningFieldClearance,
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
type Assignment = Parameters<typeof validateFieldSubmission>[1];
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];

type DrawingBinding = Readonly<{
  normalized: unknown;
  review: unknown;
  assignment: Assignment;
  draft: unknown;
  signal: AbortSignal;
}>;

type DrawingOptions = Readonly<{
  budget?: DrawingBudget;
  clearance?: Readonly<{
    budget: unknown;
    render: RenderUnmarkedSigningPage;
  }>;
}>;

const bindingKeys = [
  "normalized",
  "review",
  "assignment",
  "draft",
  "signal",
] as const;
const signerKeys = [
  "companyId",
  "envelopeId",
  "reviewRevisionId",
  "recipientId",
] as const;
const activeJobs = new WeakSet<CheckedSet["normalized"]>();
const operatorsPerMark = 8;
const decode = Object.freeze([1, 0] as const);

function failure(
  code:
    | "review_mismatch"
    | "processing_limit"
    | "processing_unavailable"
    | "clearance_required"
    | "invalid_assignment"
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

// Walk the bounded T16 snapshot and require the original review to contain
// exactly those values as fixed data, including nested plan and grant rows.
function isImmutableReview(value: unknown, checked: unknown): boolean {
  if (checked === null || typeof checked !== "object") {
    return Object.is(value, checked);
  }
  if (!isFrozenRecord(value)) return false;
  const keys = Reflect.ownKeys(checked);
  return (
    Reflect.ownKeys(value).length === keys.length &&
    keys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return (
        descriptor?.writable === false &&
        isImmutableReview(descriptor.value, Reflect.get(checked, key))
      );
    })
  );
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

function fixedData<K extends string>(input: unknown, keys: readonly K[]) {
  if (input === null || typeof input !== "object") return undefined;
  const entries = [];
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(input, key);
    if (
      !property?.enumerable ||
      property.configurable ||
      property.writable !== false
    ) {
      return undefined;
    }
    entries.push([key, property.value as unknown]);
  }
  return Object.fromEntries(entries) as Record<K, unknown>;
}

/** Bind one signer to a fresh or browser-reopened sealed drawing job. */
export function createSigningMarkDrawingJob(input: DrawingBinding) {
  return createDrawingJob(input, "normalized-or-sealed");
}

export function createStandardReopenedSigningMarkDrawingJob(
  input: DrawingBinding,
) {
  return createDrawingJob(input, "standard");
}

function createDrawingJob(input: DrawingBinding, lane: Lane) {
  try {
    const binding = fixedData(input, bindingKeys);
    if (!binding) return failure("review_mismatch");
    const { normalized, review, assignment, draft, signal } = binding;
    if (!(signal instanceof AbortSignal)) return failure("review_mismatch");
    const bound = Object.freeze({ normalized, review, signal });
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");

    const coordinates = fixedData(assignment, signerKeys);
    if (
      !coordinates ||
      Reflect.ownKeys(assignment as object).length !== signerKeys.length
    ) {
      return failure("invalid_assignment");
    }
    if (!isImmutableDraft(draft)) return failure("invalid_submission");

    const checked = readPdfFieldSetForReview(normalized, review, lane);
    if (!checked?.reviewScope || !isImmutableReview(review, checked.review)) {
      return failure("review_mismatch");
    }
    const scope = { ...checked.reviewScope, plan: checked.review.plan };
    const validated = validateFieldSubmission(
      scope,
      Object.freeze(coordinates) as Assignment,
      draft,
    );
    if (!validated.success) return Object.freeze(validated);
    const { companyId, envelopeId, reviewRevisionId, recipientId } =
      validated.draft;
    const signer = Object.freeze({
      companyId,
      envelopeId,
      reviewRevisionId,
      recipientId,
    });

    const clearance = readSigningFieldClearance(bound, lane);
    if (isPdfJobAborted(signal)) return failure("processing_unavailable");
    if (clearance === undefined || activeJobs.has(checked.normalized)) {
      return failure("review_mismatch");
    }
    return bindDrawingJob(bound, lane, checked, signer, validated.draft);
  } catch {
    return failure("processing_unavailable");
  }
}

function bindDrawingJob(
  bound: Pick<DrawingBinding, "normalized" | "review" | "signal">,
  lane: Lane,
  checked: CheckedSet,
  signer: Readonly<Assignment>,
  draft: Draft,
) {
  // A listener on the originating signal can stop that signal's abort event.
  // Keep the dependent signal private so cancellation still clears held masks.
  const cancellation = AbortSignal.any([bound.signal]);
  let invalidated = false;
  let started = false;
  let checking = false;
  let staged: Stencils = [];
  let drawing: ReturnType<typeof createDrawing> | undefined;

  function active() {
    return !invalidated && !isPdfJobAborted(cancellation);
  }

  function invalidate() {
    drawing = undefined;
    clearMasks(staged);
    staged = [];
    if (invalidated) return;
    invalidated = true;
    activeJobs.delete(checked.normalized);
    try {
      cancellation.removeEventListener("abort", invalidate);
    } catch {
      // The job is already revoked and its owned bytes have been cleared.
    }
  }

  function read() {
    if (!drawing || checking) return undefined;
    checking = true;
    try {
      if (
        readSigningFieldClearance(bound, lane) === true &&
        active() &&
        staged.every(
          ({ bytes, rowBytes, height }) =>
            maskByteLength(bytes) === rowBytes * height,
        )
      ) {
        return drawing;
      }
    } catch {
      // Keep errors from caller-owned inputs inside the job.
    } finally {
      checking = false;
    }
    invalidate();
    return undefined;
  }

  async function build(options: DrawingOptions = {}) {
    if (started) return failure("processing_unavailable");
    started = true;
    let released = false;
    try {
      if (!active()) return failure("processing_unavailable");
      const { budget = defaults, clearance } = options;
      const limits = drawingBudget.safeParse(recordData(budget, 4));
      if (!limits.success) return failure("processing_limit");
      const current = readSigningFieldClearance(bound, lane);
      if (!active()) return failure("processing_unavailable");
      if (current === undefined) return failure("review_mismatch");
      if (!current) {
        if (!clearance) return failure("clearance_required");
        const check =
          lane === "standard"
            ? checkStandardReopenedSigningFieldClearance
            : checkSigningFieldClearance;
        const result = await check(
          { ...bound, budget: clearance.budget },
          clearance.render,
        );
        if (!active()) return failure("processing_unavailable");
        if (!result.success) return result;
      }

      // Use only the private signer coordinates and T17's ordered draft.
      const project =
        lane === "standard"
          ? buildStandardReopenedSigningMarkStencils
          : buildSigningMarkStencils;
      const marks = project(
        {
          ...bound,
          assignment: signer,
          draft,
          maxMaskBytes: limits.data.remainingMaskBytes,
        },
        (geometry) => fitsDrawing(geometry, limits.data),
      );
      if (!marks.success) return marks;
      staged = marks.stencils;
      const candidate = createDrawing(checked, signer.recipientId, staged);
      const cleared = readSigningFieldClearance(bound, lane);
      // Clearance may call back through review validation. Revocation is
      // authoritative after those callbacks and before publishing any marks.
      if (!active()) return failure("processing_unavailable");
      if (!cleared) return failure("review_mismatch");

      drawing = candidate;
      released = true;
      return Object.freeze({ success: true as const, read });
    } catch {
      return failure("processing_unavailable");
    } finally {
      // A callback can revoke the job before stencil construction returns.
      if (!released) invalidate();
    }
  }

  activeJobs.add(checked.normalized);
  try {
    cancellation.addEventListener("abort", invalidate, { once: true });
    if (!active()) {
      invalidate();
      return failure("processing_unavailable");
    }
  } catch {
    invalidate();
    return failure("processing_unavailable");
  }
  return Object.freeze({ success: true as const, build, invalidate });
}
