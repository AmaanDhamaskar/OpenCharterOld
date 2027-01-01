// SPDX-License-Identifier: AGPL-3.0-or-later

import { readData } from "../review-commitment-projections.ts";
import { PDF_BLANK_SEAL_OBJECTS } from "./blank-candidate.ts";
import {
  createFrozenGrantSigningMarkDrawingJob,
  type FrozenGrantSigningReview,
  type GrantSigningSource,
} from "./grant-instrument-fields.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
} from "./page-geometry.ts";
import {
  PdfSealCoverageError,
  verifyCandidatePdfSealCoverage,
  type PdfSealCoverage,
} from "./seal-coverage.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";
import {
  readSigningFieldBackgrounds,
  readSigningFieldClearance,
  signingFieldClearanceScratchBytes,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import type { SigningMarkDrawingUsage } from "./signing-mark-drawing.ts";
import {
  checkStandardSigningMarkPixels,
  readCheckedSigningMarkPixels,
  takeCheckedSigningMarkPixels,
} from "./signing-mark-pixels.ts";
import {
  checkMarkedPdfProfile,
  readbackChunkBytes,
  sameSigningMarkBackground,
  SigningMarkReadbackProfileError,
} from "./signing-mark-readback-profile.ts";
import { readMarkWriterBudget } from "./signing-mark-writer-document.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import {
  readGrantSigningCandidateForReadback,
  readStandardSigningCandidateForReadback,
  type PrepareCandidateDrawing,
} from "./standard-signing-candidate.ts";
import {
  createStandardSigningMarkDrawingJob,
  readStandardSigningMarkApproval,
  type FrozenStandardSigningReview,
} from "./standard-signing-mark-drawing.ts";
import { pdfStreamLimits } from "./streams.ts";
import { PdfValueReader } from "./values.ts";

type Input = Parameters<typeof createStandardSigningMarkDrawingJob>[0];
type PixelOptions = Parameters<typeof checkStandardSigningMarkPixels>[1];
type Budget = Extract<
  ReturnType<typeof readMarkWriterBudget>,
  { success: true }
>["data"];
type Options = Omit<PixelOptions, "budget"> &
  Readonly<{
    documentSlot: number;
    documentId: string;
    documentVersionId: string;
    budget: unknown;
    remainingRenderPages: number;
    remainingRenderPixels: number;
    clearance: RenderUnmarkedSigningPage;
    frozen?: FrozenStandardSigningReview;
    reserveObjects?: (objects: number) => boolean;
  }>;

type FailureCode =
  | "processing_unavailable"
  | "processing_limit"
  | "review_mismatch"
  | "verification_failed";

class ReadbackError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

type Pixels = NonNullable<ReturnType<typeof readCheckedSigningMarkPixels>>;
type Usage = Readonly<{
  bytes: number;
  pages: number;
  objects: number;
  streams: number;
  streamBytes: number;
  operators: number;
  renderPages: number;
  renderPixels: number;
}>;
type CheckedCandidate = Readonly<{
  pdf: Blob;
  coverage: PdfSealCoverage;
  pixels: Pixels;
  usage: Usage;
  retirementSignal: AbortSignal;
  sourceRetirementSignal: AbortSignal;
}>;

type ReadCheckedCandidate = (
  runtime: object,
  take?: boolean,
) => CheckedCandidate | undefined;

const checkedCandidates = new WeakMap<object, ReadCheckedCandidate>();
const checkedGrantCandidates = new WeakMap<object, ReadCheckedCandidate>();

function failure(code: FailureCode) {
  return Object.freeze({ success: false as const, code });
}

function coverageValues(coverage: PdfSealCoverage) {
  return [
    coverage.catalogObjectNumber,
    coverage.fieldObjectNumber,
    coverage.signatureObjectNumber,
    coverage.signature.start,
    coverage.signature.end,
    coverage.reservation.start,
    coverage.reservation.end,
    ...coverage.byteRange,
    coverage.coveredSha256,
    coverage.tokenSha256,
    coverage.fileSha256,
  ];
}

function slotUsage(
  bytes: number,
  pages: number,
  backgroundStreamBytes: number,
  renderPages: number,
  renderPixels: number,
  marks?: SigningMarkDrawingUsage,
): Usage {
  const streams = 2 * pages + (marks?.streams ?? 0);
  return Object.freeze({
    bytes,
    pages,
    objects: 2 + pages + streams + PDF_BLANK_SEAL_OBJECTS,
    streams,
    streamBytes: backgroundStreamBytes + (marks?.streamBytes ?? 0),
    operators: 7 * pages + (marks?.operators ?? 0),
    renderPages,
    renderPixels,
  });
}

function fitsSlot(usage: Usage, budget: Budget) {
  return (
    usage.bytes <=
      Math.min(
        budget.remainingSetBytes,
        pdfProcessingLimits.standardBytesPerArtifact,
      ) &&
    usage.pages <= budget.remainingSetPages &&
    usage.objects < PDF_LAYOUT_MAX_XREF_ENTRIES &&
    usage.objects <= budget.remainingSetObjects &&
    usage.streams <=
      Math.min(budget.remainingSetStreams, pdfStreamLimits.streams) &&
    usage.streamBytes <= budget.remainingSetStreamBytes &&
    usage.operators <=
      Math.min(budget.remainingSetOperators, pdfSourceOperatorLimits.operators)
  );
}

/** Independently verify one exact, still-private T219 slot before staging. */
export function checkStandardSigningCandidate(
  handoff: object,
  input: Input,
  options: Options,
) {
  return checkSigningCandidate(handoff, input, options, (reserve) =>
    createStandardSigningMarkDrawingJob(input, reserve, options.frozen),
  );
}

/** Reconcile the grant prefix and wrappers again before any mark readback. */
export function checkGrantSigningCandidate(
  handoff: object,
  input: GrantSigningSource,
  options: Options & Readonly<{ frozen: FrozenGrantSigningReview }>,
) {
  const { frozen } = options;
  return checkSigningCandidate(
    handoff,
    input,
    options,
    (reserve) => createFrozenGrantSigningMarkDrawingJob(input, frozen, reserve),
    frozen,
  );
}

async function checkSigningCandidate(
  handoff: object,
  input: Pick<Input, "normalized" | "review" | "signal">,
  options: Options,
  prepare: PrepareCandidateDrawing,
  grantReview?: FrozenGrantSigningReview,
) {
  const custody = grantReview ? checkedGrantCandidates : checkedCandidates;
  let owner: ReturnType<typeof readPdfDrawingCancellation>;
  let inputBytes: Uint8Array<ArrayBuffer> | undefined;
  let reader: PdfValueReader | undefined;
  let checked = false;

  function clearReader() {
    inputBytes?.fill(0);
    inputBytes = undefined;
    reader?.clearPdfBytes();
    reader = undefined;
  }

  try {
    const original = grantReview
      ? readGrantSigningCandidateForReadback(handoff)
      : readStandardSigningCandidateForReadback(handoff);
    if (!original || original.grantReview !== grantReview) {
      return failure("review_mismatch");
    }
    const { artifact, sourceSignal, approval, partyBinding } = original;
    const { pdf, originalBackground, retirementSignal, pageCount } = artifact;
    const {
      documentSlot,
      documentId,
      documentVersionId,
      deadline,
      runtime,
      render,
      clearance,
      remainingRenderPages,
      remainingRenderPixels,
    } = options;
    if (
      documentSlot !== artifact.documentSlot ||
      documentId !== artifact.documentId ||
      documentVersionId !== artifact.documentVersionId ||
      typeof clearance !== "function"
    ) {
      return failure("review_mismatch");
    }
    if (
      !Number.isFinite(deadline) ||
      !runtime ||
      typeof runtime !== "object" ||
      typeof render !== "function" ||
      deadline <= performance.now() ||
      isPdfJobAborted(retirementSignal)
    ) {
      return failure("processing_unavailable");
    }

    const current = readPdfDrawingCancellation(readData(input, "signal"));
    if (!current || current.signal === sourceSignal || current.isRevoked()) {
      return failure("processing_unavailable");
    }
    const { signal, workSignal, revoke, isRevoked } = current;
    const binding = Object.freeze({
      normalized: readData(input, "normalized"),
      review: readData(input, "review"),
      signal,
    });
    if (readSigningFieldClearance(binding, "standard") !== false) {
      return failure("review_mismatch");
    }
    owner = current;

    const result = Object.freeze({ success: true as const });
    // Slice very distant deadlines to the range of a platform timer.
    const timeout = Math.min(
      2_147_483_647,
      Math.ceil(deadline - performance.now()),
    );
    const timer = setTimeout(revoke, timeout);
    function cleanup() {
      clearTimeout(timer);
      clearReader();
      retirementSignal.removeEventListener("abort", revoke);
      custody.delete(result);
    }
    workSignal.addEventListener("abort", cleanup, { once: true });
    retirementSignal.addEventListener("abort", revoke, { once: true });

    function requireActive() {
      options.requireCurrent?.();
      if (
        isRevoked() ||
        isPdfJobAborted(retirementSignal) ||
        performance.now() >= deadline
      ) {
        throw new ReadbackError("processing_unavailable");
      }
    }

    function requireCurrent() {
      requireActive();
      const cleared = readSigningFieldClearance(binding, "standard");
      requireActive();
      if (cleared !== true) throw new ReadbackError("review_mismatch");
    }

    requireActive();
    const limits = readMarkWriterBudget(options.budget);
    if (!limits?.success) return failure("processing_limit");
    const budget = limits.data;
    if (
      !Number.isSafeInteger(remainingRenderPages) ||
      !Number.isSafeInteger(remainingRenderPixels)
    ) {
      return failure("processing_limit");
    }

    const measured = readPdfFieldSetForReview(
      binding.normalized,
      binding.review,
      "standard",
    );
    const backgrounds = readSigningFieldBackgrounds(
      binding.normalized,
      binding.review,
      signal,
      "standard",
    );
    const index = documentSlot - 1;
    const document = measured?.normalized.documents[index];
    const background = backgrounds?.[index];
    if (
      measured?.normalized.mode !== "standard" ||
      !document ||
      document.documentId !== documentId ||
      document.documentVersionId !== documentVersionId ||
      document.pageCount !== pageCount ||
      !background ||
      !backgrounds
    ) {
      return failure("review_mismatch");
    }

    let clearanceBytes = 0;
    let clearancePages = 0;
    let clearancePixels = 0;
    let clearanceScratch = 0;
    for (const [slot, entry] of measured.normalized.documents.entries()) {
      clearanceBytes += backgrounds[slot].pdf.size;
      clearancePages += entry.pageCount;
      for (const [index, page] of entry.pages.entries()) {
        const pixels = page.pixelWidth * page.pixelHeight;
        clearancePixels += 2 * pixels;
        clearanceScratch = Math.max(
          clearanceScratch,
          signingFieldClearanceScratchBytes(
            pixels,
            backgrounds[slot].images[index].size,
          ),
        );
      }
    }
    const pairPixels =
      2 *
      document.pages.reduce(
        (sum, page) => sum + page.pixelWidth * page.pixelHeight,
        0,
      );
    const renderPages = clearancePages + 2 * pageCount;
    const renderPixels = clearancePixels + pairPixels;
    const residentBytes = pdf.size + originalBackground.size + clearanceBytes;
    // Charge the Blob, input snapshot, strict reader, digest input and both
    // native file digest inputs. Token and background chunks are separate.
    const readbackBytes =
      residentBytes +
      5 * pdf.size +
      5 * PDF_SEAL_TOKEN_LENGTH +
      2 * readbackChunkBytes;
    const backgroundStreamBytes = background.images.reduce(
      (sum, image, index) => sum + image.size + background.drawings[index].size,
      0,
    );
    let usage = slotUsage(
      pdf.size,
      pageCount,
      backgroundStreamBytes,
      renderPages,
      renderPixels,
    );
    const approvalAllowance =
      budget.remainingWorkingBytes -
      Math.max(readbackBytes, residentBytes + clearanceScratch);
    if (
      !fitsSlot(usage, budget) ||
      renderPages > remainingRenderPages ||
      renderPixels > remainingRenderPixels ||
      pairPixels > pdfGeometryPixelsPerDocument ||
      approvalAllowance < 0
    ) {
      return failure("processing_limit");
    }

    requireActive();
    let approvalBytes = 0;
    const drawing = prepare((bytes) => {
      approvalBytes = bytes;
      return bytes <= approvalAllowance;
    });
    if (!drawing.success) return drawing;
    requireActive();
    const checkedApproval =
      "approval" in drawing
        ? drawing.approval
        : readStandardSigningMarkApproval(drawing);
    const checkedPartyBinding =
      "partyBinding" in drawing ? drawing.partyBinding : undefined;
    if (checkedApproval !== approval || checkedPartyBinding !== partyBinding) {
      return failure("review_mismatch");
    }

    if (
      !(await sameSigningMarkBackground(
        originalBackground,
        background.pdf,
        requireActive,
      ))
    ) {
      return failure("review_mismatch");
    }
    let drawingBytes = 0;
    const staged = await drawing.build(
      {
        clearance: {
          budget: {
            remainingSetBytes: clearanceBytes,
            remainingSetPages: clearancePages,
            remainingSetPixels: clearancePixels,
          },
          render: clearance,
          requireCurrent: requireActive,
        },
      },
      (documents, bytes) => {
        drawingBytes = bytes;
        usage = slotUsage(
          pdf.size,
          pageCount,
          backgroundStreamBytes,
          renderPages,
          renderPixels,
          documents.get(index),
        );
        return (
          fitsSlot(usage, budget) &&
          readbackBytes + approvalBytes + bytes <= budget.remainingWorkingBytes
        );
      },
    );
    if (!staged.success) return staged;
    requireCurrent();
    const evidence = staged.readForReadback();
    const slot = evidence?.drawing.documents[index];
    requireCurrent();
    if (
      !evidence ||
      slot?.documentSlot !== documentSlot ||
      slot.documentId !== documentId ||
      slot.documentVersionId !== documentVersionId
    ) {
      return failure("review_mismatch");
    }
    if (options.reserveObjects && !options.reserveObjects(usage.objects)) {
      return failure("processing_limit");
    }
    inputBytes = new Uint8Array(await pdf.arrayBuffer());
    requireCurrent();
    reader = new PdfValueReader(inputBytes);
    inputBytes.fill(0);
    inputBytes = undefined;
    const markedPages = await checkMarkedPdfProfile(
      reader,
      {
        document,
        drawing: slot,
        stencils: evidence.stencils,
        background,
        remainingSetObjects: usage.objects,
        blankSeal: true,
      },
      requireActive,
    );
    requireCurrent();

    if (options.reserveObjects && !options.reserveObjects(usage.objects)) {
      return failure("processing_limit");
    }
    const coverage = await verifyCandidatePdfSealCoverage(
      reader,
      workSignal,
      requireCurrent,
      usage.objects,
    );
    requireCurrent();
    const expected = coverageValues(artifact.coverage);
    if (
      coverageValues(coverage).some((value, index) => value !== expected[index])
    ) {
      return failure("verification_failed");
    }
    Object.freeze(coverage.signature);
    Object.freeze(coverage.reservation);
    Object.freeze(coverage.byteRange);
    Object.freeze(coverage);
    clearReader();

    const pixels = await checkStandardSigningMarkPixels(
      {
        pdf,
        background: background.pdf,
        binding,
        lane: "standard",
        mode: "standard",
        documentSlot,
        documentId,
        documentVersionId,
        pageCount,
        markedPages,
        stencils: evidence.stencils,
        // T203 charges the masks. Keep the other allocations reserved until
        // readback and the last native digest have settled.
        retainedWorkingBytes:
          readbackBytes +
          approvalBytes +
          drawingBytes -
          evidence.stencils.reduce((sum, mark) => sum + mark.bytes.length, 0),
      },
      {
        budget: {
          remainingSetPages: Math.min(
            remainingRenderPages - clearancePages,
            2 * pdfProcessingLimits.pagesPerSet,
          ),
          remainingSetPixels: Math.min(
            remainingRenderPixels - clearancePixels,
            pdfGeometryPixelsPerSet,
          ),
          remainingWorkingBytes: budget.remainingWorkingBytes,
        },
        deadline,
        runtime,
        render,
        requireCurrent,
      },
    );
    staged.clear();
    if (!pixels.success) return pixels;
    requireCurrent();

    custody.set(result, (runtime, take) => {
      try {
        requireCurrent();
        const proof = take
          ? takeCheckedSigningMarkPixels(pixels, runtime)
          : readCheckedSigningMarkPixels(pixels, runtime);
        if (proof && (!take || current.complete(requireCurrent))) {
          if (take) {
            workSignal.removeEventListener("abort", cleanup);
            cleanup();
          }
          return Object.freeze({
            pdf,
            coverage,
            pixels: proof,
            usage,
            retirementSignal: current.retirementSignal,
            sourceRetirementSignal: retirementSignal,
          });
        }
      } catch {
        // A changed or retired job cannot yield any evidence.
      }
      revoke();
      return undefined;
    });
    checked = true;
    return result;
  } catch (error) {
    if (owner?.isRevoked()) return failure("processing_unavailable");
    if (
      error instanceof ReadbackError ||
      error instanceof PdfSealCoverageError
    ) {
      return failure(error.code);
    }
    if (
      error instanceof SigningMarkReadbackProfileError ||
      (error instanceof Error && /^invalid_pdf_/.test(error.message))
    ) {
      return failure("verification_failed");
    }
    if (error instanceof Error && /^pdf_\w+_limit$/.test(error.message)) {
      return failure("processing_limit");
    }
    return failure("processing_unavailable");
  } finally {
    clearReader();
    if (!checked) owner?.revoke();
  }
}

/** Read complete evidence only with the still-current approved runtime identity. */
export function readCheckedStandardSigningCandidate(
  result: object,
  runtime: object,
) {
  return checkedCandidates.get(result)?.(runtime);
}

/** Consume a genuine checked candidate and detach its settled per-slot work. */
export function takeCheckedStandardSigningCandidate(
  result: object,
  runtime: object,
) {
  return checkedCandidates.get(result)?.(runtime, true);
}

/** Take the readback evidence through the grant pipeline only. */
export function takeCheckedGrantSigningCandidate(
  result: object,
  runtime: object,
) {
  return checkedGrantCandidates.get(result)?.(runtime, true);
}
