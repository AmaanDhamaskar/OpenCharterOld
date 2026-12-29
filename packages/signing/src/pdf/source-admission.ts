// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkDocumentGrants } from "../document-grants.ts";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { readPdfLayout } from "./layout.ts";
import { PdfLayoutError } from "./layout-syntax.ts";
import {
  checkPdfSetProjection,
  matchReviewedPdfSet,
  pdfProcessingLimits,
} from "./limits.ts";
import {
  PdfPageGeometryError,
  pdfGeometryPixelsPerSet,
  readPdfDocumentGeometry,
} from "./page-geometry.ts";
import { PdfPageTreeError } from "./page-tree.ts";
import {
  PdfSourceOperatorError,
  pdfSourceOperatorLimits,
  readPdfSourceOperators,
} from "./source-operators.ts";
import {
  PdfSourceResourceError,
  pdfSourceResourceLimits,
} from "./source-resources.ts";
import { PdfSourceStructureError } from "./source-structure.ts";
import { PdfStreamError, pdfStreamLimits } from "./streams.ts";
import { PdfValueError, PdfValueReader } from "./values.ts";

const streamDocumentLimits = {
  streams: pdfStreamLimits.streams,
  rawBytes: pdfStreamLimits.rawBytes,
  decodedBytes: pdfStreamLimits.decodedBytes,
  work: pdfStreamLimits.work,
};
const sliceBlob = Blob.prototype.slice;
const readBlob = Blob.prototype.arrayBuffer;
const blobSize = Object.getOwnPropertyDescriptor(Blob.prototype, "size")?.get;

type PdfSetCheck = ReturnType<typeof checkPdfSetProjection>;
type PdfSet = Extract<PdfSetCheck, { success: true }>["set"];
type Slot = PdfSet["documents"][number];
type ReviewedPlan = Parameters<typeof matchReviewedPdfSet>[1];
type FailureCode =
  | Extract<PdfSetCheck, { success: false }>["code"]
  | "invalid_document"
  | "processing_unavailable";

type AdmittedSource = Readonly<
  Slot & {
    geometry: ReturnType<typeof readPdfDocumentGeometry>;
    copyBytes: () => Promise<Uint8Array<ArrayBuffer>>;
  }
>;

type AdmittedSourceSet = Readonly<{
  success: true;
  mode: PdfSet["mode"];
  documents: readonly AdmittedSource[];
  totalBytes: number;
  totalPages: number;
  totalPixels: number;
}>;

type FailedSourceAdmission = {
  readonly success: false;
  readonly code: FailureCode;
};

type SourceAdmission = AdmittedSourceSet | FailedSourceAdmission;

const admittedSets = new WeakMap<
  object,
  { review: ReviewedPlan; reviewState: string; signal?: AbortSignal }
>();

/** Read the checked review of the original admission and job. */
export function readAdmittedPdfReview(
  input: unknown,
  review: ReviewedPlan,
  signal?: AbortSignal,
): ReviewedPlan | undefined {
  const job =
    input !== null && typeof input === "object"
      ? admittedSets.get(input)
      : undefined;
  if (!job || job.review !== review || job.signal !== signal) {
    return undefined;
  }
  const checked = checkDocumentGrants(review);
  if (checked.success && job.reviewState === JSON.stringify(checked.review)) {
    return checked.review;
  }
  return undefined;
}

/** Only the completed result, unchanged checked review and original job qualify. */
export function isAdmittedPdfSourceSet(
  input: unknown,
  review: ReviewedPlan,
  signal?: AbortSignal,
): input is AdmittedSourceSet {
  return readAdmittedPdfReview(input, review, signal) !== undefined;
}

function fail(code: FailureCode): SourceAdmission {
  return { success: false, code };
}

function requireActive(signal?: AbortSignal): void {
  if (isPdfJobAborted(signal)) {
    throw new PdfStreamError("processing_unavailable");
  }
}

function admissionFailure(error: unknown, signal?: AbortSignal) {
  if (isPdfJobAborted(signal)) {
    return fail("processing_unavailable");
  }
  if (
    error instanceof PdfLayoutError ||
    error instanceof PdfValueError ||
    error instanceof PdfPageTreeError ||
    error instanceof PdfPageGeometryError ||
    error instanceof PdfSourceStructureError ||
    error instanceof PdfSourceResourceError ||
    error instanceof PdfStreamError ||
    error instanceof PdfSourceOperatorError
  ) {
    if (error.code === "processing_unavailable") {
      return fail(error.code);
    }
    return fail(
      error.code.endsWith("_limit") ? "processing_limit" : "invalid_document",
    );
  }
  return fail("processing_unavailable");
}

function ownData(input: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(input, key)?.value;
}

function readSourceRows(sources: unknown, expected: PdfSet) {
  if (
    !Array.isArray(sources) ||
    ownData(sources, "length") !== expected.documents.length
  ) {
    return undefined;
  }

  return expected.documents.map(({ pageCount }, index) => {
    const source = ownData(sources, String(index));
    if (source === null || typeof source !== "object") {
      throw new TypeError("invalid_shape");
    }
    const snapshot = ownData(source, "snapshot") as Blob;
    return {
      snapshot,
      document: {
        documentId: ownData(source, "documentId"),
        documentVersionId: ownData(source, "documentVersionId"),
        byteLength: blobSize?.call(snapshot),
        pageCount,
      },
    };
  });
}

/** Cap each document by its own ceiling and the remaining set budget. */
function setBudget<Key extends string>(perDocument: Record<Key, number>) {
  const keys = Object.keys(perDocument) as Key[];
  const remaining = { ...perDocument };
  for (const key of keys) {
    remaining[key] *= 2;
  }
  return {
    documentLimits() {
      const limits = { ...perDocument };
      for (const key of keys) {
        limits[key] = Math.min(limits[key], remaining[key]);
      }
      return limits;
    },
    charge(usage: Readonly<Record<Key, number>>) {
      for (const key of keys) {
        remaining[key] -= usage[key];
      }
    },
  };
}

function sourceBudgets() {
  return {
    streams: setBudget(streamDocumentLimits),
    resources: setBudget(pdfSourceResourceLimits),
    operators: setBudget(pdfSourceOperatorLimits),
  };
}

function makeByteCopy(
  snapshot: Blob,
  byteLength: number,
  signal?: AbortSignal,
) {
  return async () => {
    requireActive(signal);
    try {
      const bytes = await readBlob.call(snapshot);
      requireActive(signal);
      if (bytes.byteLength === byteLength) {
        return new Uint8Array(bytes);
      }
    } catch {
      // Blob failures may contain path or runtime details.
    }
    throw new PdfStreamError("processing_unavailable");
  };
}

async function admitDocument(
  copyBytes: AdmittedSource["copyBytes"],
  remainingPages: number,
  remainingPixels: number,
  slot: Slot,
  budgets: ReturnType<typeof sourceBudgets>,
  signal?: AbortSignal,
) {
  const reader = new PdfValueReader(await copyBytes());
  requireActive(signal);
  const layout = readPdfLayout(reader);
  const geometry = readPdfDocumentGeometry(
    reader,
    layout,
    remainingPages,
    remainingPixels,
  );
  if (geometry.pages.length !== slot.pageCount) {
    return undefined;
  }

  // The operator gate runs static structure, resource and stream admission.
  const { usage, operatorUsage } = await readPdfSourceOperators(
    reader,
    layout,
    {
      signal,
      limits: budgets.streams.documentLimits(),
      resourceLimits: budgets.resources.documentLimits(),
      operatorLimits: budgets.operators.documentLimits(),
    },
  );
  requireActive(signal);
  budgets.streams.charge(usage.streams);
  budgets.resources.charge(usage);
  budgets.operators.charge(operatorUsage);
  return geometry;
}

/** Admit one complete ordered set of in-memory source Blobs inside the PDF job. */
export async function admitPdfSourceSet(
  projection: unknown,
  review: ReviewedPlan,
  sources: unknown,
  signal?: AbortSignal,
): Promise<SourceAdmission> {
  if (isPdfJobAborted(signal)) {
    return fail("processing_unavailable");
  }

  let expected: PdfSet;
  let snapshots: Blob[];
  let reviewState: string;
  try {
    const checkedReview = checkDocumentGrants(review);
    if (!checkedReview.success) {
      return fail("review_mismatch");
    }
    reviewState = JSON.stringify(checkedReview.review);
    const checked = matchReviewedPdfSet(projection, checkedReview.review);
    if (!checked.success) {
      return fail(checked.code);
    }
    const { set } = checked;
    if (set.stage !== "input") {
      return fail("invalid_shape");
    }

    const rows = readSourceRows(sources, set);
    if (!rows) {
      return fail("review_mismatch");
    }
    const measured = checkPdfSetProjection({
      mode: set.mode,
      stage: "input",
      documents: rows.map(({ document }) => document),
    });
    if (!measured.success) {
      return fail(measured.code);
    }
    for (const [index, actual] of measured.set.documents.entries()) {
      const slot = set.documents[index];
      if (
        actual.documentId !== slot.documentId ||
        actual.documentVersionId !== slot.documentVersionId ||
        actual.byteLength !== slot.byteLength
      ) {
        return fail("review_mismatch");
      }
    }

    // Capture immutable backing data before yielding to asynchronous decoding.
    // Slicing an in-memory Blob binds a private wrapper without reading its bytes.
    snapshots = rows.map(({ snapshot }, index) =>
      sliceBlob.call(snapshot, 0, set.documents[index].byteLength),
    );
    expected = set;
  } catch {
    return fail("invalid_shape");
  }

  try {
    const budgets = sourceBudgets();
    const documents: AdmittedSource[] = [];
    let totalPages = 0;
    let totalPixels = 0;
    let totalBytes = 0;
    for (const [index, slot] of expected.documents.entries()) {
      const copyBytes = makeByteCopy(snapshots[index], slot.byteLength, signal);
      const geometry = await admitDocument(
        copyBytes,
        pdfProcessingLimits.pagesPerSet - totalPages,
        pdfGeometryPixelsPerSet - totalPixels,
        slot,
        budgets,
        signal,
      );
      requireActive(signal);
      if (!geometry) {
        return fail("review_mismatch");
      }
      totalPages += geometry.pages.length;
      totalPixels += geometry.pixels;
      totalBytes += slot.byteLength;
      documents.push(Object.freeze({ ...slot, geometry, copyBytes }));
    }
    const admitted: AdmittedSourceSet = Object.freeze({
      success: true,
      mode: expected.mode,
      documents: Object.freeze(documents),
      totalBytes,
      totalPages,
      totalPixels,
    });
    admittedSets.set(admitted, { review, reviewState, signal });
    return admitted;
  } catch (error) {
    return admissionFailure(error, signal);
  }
}
