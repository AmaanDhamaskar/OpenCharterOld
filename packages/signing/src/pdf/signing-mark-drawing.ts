// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { checkDocumentGrants } from "../document-grants.ts";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { recordData } from "../sealed/browser-data.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  checkSigningFieldClearance,
  checkStandardReopenedSigningFieldClearance,
  readSigningFieldClearance,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import {
  buildSigningMarkStencils,
  buildStandardReopenedSigningMarkSetStencils,
  buildStandardReopenedSigningMarkStencils,
} from "./signing-mark-stencils.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { pdfStreamLimits } from "./streams.ts";

type Lane = NonNullable<Parameters<typeof readPdfFieldSetForReview>[2]>;
type CheckedSet = NonNullable<ReturnType<typeof readPdfFieldSetForReview>>;
type Cancellation = NonNullable<ReturnType<typeof readPdfDrawingCancellation>>;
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
type MaskFraming = Readonly<{
  name: string;
  dictionary: ReturnType<typeof maskDictionary>;
}>;
type PageUsage = Readonly<{
  masks: readonly MaskFraming[];
  operationBytes: number;
}>;
export type SigningMarkDrawingUsage = Readonly<{
  streams: number;
  operators: number;
  streamBytes: number;
  operationBytes: number;
  pages: ReadonlyMap<number, PageUsage>;
}>;
type CheckUsage = (
  documents: ReadonlyMap<number, SigningMarkDrawingUsage>,
  stagedBytes: number,
  geometry: readonly Geometry[],
) => boolean;
type ProjectMarks = (
  limits: DrawingBudget,
  preflight: Preflight,
) => ReturnType<typeof buildSigningMarkStencils>;
type Assignment = Parameters<typeof validateFieldSubmission>[1];
type Draft = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"];

type DrawingSource = Readonly<{
  normalized: unknown;
  review: unknown;
  signal: AbortSignal;
}>;
type DrawingBinding = DrawingSource &
  Readonly<{ assignment: Assignment; draft: unknown }>;

type DrawingOptions = Readonly<{
  budget?: DrawingBudget;
  clearance?: Readonly<{
    budget: unknown;
    render: RenderUnmarkedSigningPage;
    requireCurrent?: () => void;
  }>;
}>;

const sourceKeys = ["normalized", "review", "signal"] as const;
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

function maskDictionary({ width, height }: Geometry, length: number) {
  return Object.freeze({
    Type: "/XObject",
    Subtype: "/Image",
    ImageMask: true,
    BitsPerComponent: 1,
    Decode: decode,
    Interpolate: false,
    Width: width,
    Height: height,
    Length: length,
  });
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

function fitsDrawing(
  geometry: readonly Geometry[],
  budget: DrawingBudget,
  checkUsage: CheckUsage | undefined,
  requireWriterApproval: boolean,
) {
  const documents = new Map<
    number,
    {
      streams: number;
      operators: number;
      streamBytes: number;
      operationBytes: number;
      pages: Map<number, { masks: MaskFraming[]; operationBytes: number }>;
    }
  >();
  let objects = 0;
  let operators = 0;
  let streamBytes = 0;
  let operationBytes = 0;
  for (const field of geometry) {
    let document = documents.get(field.documentIndex);
    if (!document) {
      document = {
        streams: 0,
        operators: 0,
        streamBytes: 0,
        operationBytes: 0,
        pages: new Map(),
      };
      documents.set(field.documentIndex, document);
    }
    const page = document.pages.get(field.page) ?? {
      masks: [],
      operationBytes: 0,
    };
    const bytes = drawingParts(field).reduce(
      (sum, part) => sum + part.length,
      0,
    );
    const newObjects = page.masks.length === 0 ? 2 : 1;
    page.operationBytes += bytes;
    const maskBytes = field.rowBytes * field.height;
    document.streams += newObjects;
    document.operators += operatorsPerMark;
    document.streamBytes += bytes + maskBytes;
    document.operationBytes += bytes;
    page.masks.push({
      name: maskName(field),
      dictionary: maskDictionary(field, maskBytes),
    });
    document.pages.set(field.page, page);
    objects += newObjects;
    operators += operatorsPerMark;
    streamBytes += bytes + maskBytes;
    operationBytes += bytes;

    if (
      maskBytes > pdfStreamLimits.rawBytesPerStream ||
      page.operationBytes > pdfStreamLimits.rawBytesPerStream ||
      document.streams > pdfStreamLimits.streams ||
      document.operators > pdfSourceOperatorLimits.operators ||
      document.streamBytes > pdfStreamLimits.rawBytes ||
      objects > budget.remainingObjects ||
      operators > budget.remainingOperators ||
      streamBytes > budget.remainingStreamBytes
    ) {
      return false;
    }
  }
  // Streams include the packed masks and ASCII commands. Charge another
  // byte per command character for the full retained UTF-16 staging size.
  const approved = checkUsage?.(
    documents,
    streamBytes + operationBytes,
    geometry,
  );
  if (requireWriterApproval) return approved === true;
  return approved ?? true;
}

function createDrawing(
  checked: CheckedSet,
  grants: ReadonlySet<string>,
  stencils: Stencils,
) {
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
              dictionary: maskDictionary(field, maskByteLength(field.bytes)),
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

// Use T16's bounded shape to snapshot the original own data independently
// of canonicalization. For example, a reviewed GUID may use uppercase.
function snapshotImmutableReview(value: unknown, shape: unknown): unknown {
  if (shape === null || typeof shape !== "object") {
    if (typeof value !== typeof shape) throw new Error("Invalid review data.");
    return value;
  }
  if (!isFrozenRecord(value) || Array.isArray(value) !== Array.isArray(shape)) {
    throw new Error("Invalid review data.");
  }
  const keys = Reflect.ownKeys(shape);
  if (Reflect.ownKeys(value).length !== keys.length) {
    throw new Error("Invalid review data.");
  }
  const entries = keys.map((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property?.writable !== false) throw new Error("Invalid review data.");
    return [
      key,
      snapshotImmutableReview(property.value, Reflect.get(shape, key)),
    ] as const;
  });
  return Array.isArray(shape)
    ? entries.filter(([key]) => key !== "length").map(([, entry]) => entry)
    : Object.fromEntries(entries);
}

function isImmutableReview(value: unknown, checked: CheckedSet["review"]) {
  try {
    const snapshot = checkDocumentGrants(
      snapshotImmutableReview(value, checked),
    );
    return (
      snapshot.success &&
      JSON.stringify(snapshot.review) === JSON.stringify(checked)
    );
  } catch {
    return false;
  }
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
    const { normalized, review, assignment, draft } = binding;
    const cancellation = readPdfDrawingCancellation(binding.signal);
    if (!cancellation) return failure("review_mismatch");
    const { signal } = cancellation;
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
    if (clearance === undefined) return failure("review_mismatch");
    const grants = new Set(
      checked.review.grants
        .filter(({ recipientId }) => recipientId === signer.recipientId)
        .map(({ documentId }) => documentId),
    );
    const project =
      lane === "standard"
        ? buildStandardReopenedSigningMarkStencils
        : buildSigningMarkStencils;
    return bindDrawingJob(
      bound,
      lane,
      checked,
      grants,
      cancellation,
      (limits, preflight) =>
        project(
          {
            ...bound,
            assignment: signer,
            draft: validated.draft,
            maxMaskBytes: limits.remainingMaskBytes,
          },
          preflight,
        ),
    );
  } catch {
    return failure("processing_unavailable");
  }
}

/** Internal drawing engine for drafts bound by the standard receipt job. */
export function bindStandardSigningMarkSetDrawing(
  input: DrawingSource,
  drafts: readonly Draft[],
) {
  try {
    const binding = fixedData(input, sourceKeys);
    if (!binding) return failure("review_mismatch");
    const { normalized, review } = binding;
    const cancellation = readPdfDrawingCancellation(binding.signal);
    if (!cancellation) return failure("review_mismatch");
    const { signal } = cancellation;
    if (cancellation.isRevoked()) return failure("processing_unavailable");
    const lane = "standard";
    const bound = Object.freeze({ normalized, review, signal });
    const checked = readPdfFieldSetForReview(normalized, review, lane);
    if (
      !checked?.reviewScope ||
      checked.review.plan.purpose !== "signing" ||
      !isImmutableReview(review, checked.review) ||
      readSigningFieldClearance(bound, lane) === undefined
    ) {
      return failure("review_mismatch");
    }
    if (cancellation.isRevoked()) return failure("processing_unavailable");

    const documents = new Set(
      checked.normalized.documents.map(({ documentId }) => documentId),
    );
    return bindDrawingJob(
      bound,
      lane,
      checked,
      documents,
      cancellation,
      (limits, preflight) =>
        buildStandardReopenedSigningMarkSetStencils(
          { ...bound, maxMaskBytes: limits.remainingMaskBytes },
          drafts,
          preflight,
        ),
      true,
    );
  } catch {
    return failure("processing_unavailable");
  }
}

function bindDrawingJob(
  bound: DrawingSource,
  lane: Lane,
  checked: CheckedSet,
  grants: ReadonlySet<string>,
  cancellation: Cancellation,
  project: ProjectMarks,
  requireWriterApproval = false,
) {
  let started = false;
  let staged: Stencils = [];
  let drawing: ReturnType<typeof createDrawing> | undefined;

  function active() {
    return !isPdfJobAborted(bound.signal);
  }

  function clearDrawing() {
    drawing = undefined;
    clearMasks(staged);
    staged = [];
  }

  function read() {
    const candidate = drawing;
    // Consume the handoff before any review callbacks can reenter it.
    // Keep the staged buffers registered for cleanup until writer teardown.
    drawing = undefined;
    if (!candidate) return undefined;
    try {
      if (
        readSigningFieldClearance(bound, lane) === true &&
        active() &&
        staged.every(
          ({ bytes, rowBytes, height }) =>
            maskByteLength(bytes) === rowBytes * height,
        )
      ) {
        return candidate;
      }
    } catch {
      // Keep errors from caller-owned inputs inside the job.
    }
    cancellation.revoke();
    return undefined;
  }

  function readForReadback() {
    const candidate = read();
    if (candidate) {
      return Object.freeze({ drawing: candidate, stencils: staged });
    }
    return undefined;
  }

  async function build(options: DrawingOptions = {}, usage?: CheckUsage) {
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
          {
            ...bound,
            budget: clearance.budget,
            requireCurrent: clearance.requireCurrent,
          },
          clearance.render,
        );
        clearance.requireCurrent?.();
        if (!active()) return failure("processing_unavailable");
        if (!result.success) return result;
      }

      const marks = project(limits.data, (geometry) =>
        fitsDrawing(geometry, limits.data, usage, requireWriterApproval),
      );
      if (!marks.success) return marks;
      staged = marks.stencils;
      const candidate = createDrawing(checked, grants, staged);
      const cleared = readSigningFieldClearance(bound, lane);
      // Clearance may call back through review validation. Revocation is
      // authoritative after those callbacks and before publishing any marks.
      if (!active()) return failure("processing_unavailable");
      if (!cleared) return failure("review_mismatch");

      drawing = candidate;
      released = true;
      return Object.freeze({
        success: true as const,
        read,
        readForReadback,
        clear: clearDrawing,
      });
    } catch {
      return failure("processing_unavailable");
    } finally {
      // A callback can revoke the job before stencil construction returns.
      if (!released) {
        clearDrawing();
        cancellation.revoke();
      }
    }
  }

  if (!cancellation.claim(clearDrawing)) return failure("review_mismatch");
  return Object.freeze({
    success: true as const,
    build,
    grantsSlot(documentSlot: number) {
      const document = checked.normalized.documents[documentSlot - 1];
      return document !== undefined && grants.has(document.documentId);
    },
    invalidate: cancellation.revoke,
  });
}
