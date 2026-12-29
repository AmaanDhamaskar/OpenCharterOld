// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { isPdfJobAborted } from "./job-cancellation.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  assertPdfRendererGeometry,
  PdfPageGeometryError,
  pdfGeometryPixelsPerSet,
  type PdfPageGeometry,
} from "./page-geometry.ts";
import {
  isAdmittedPdfSourceSet,
  type admitPdfSourceSet,
} from "./source-admission.ts";

type Writer = Pick<typeof CantooPdfLib, "PDFDocument" | "PDFName">;
type AdmittedSet = Extract<
  Awaited<ReturnType<typeof admitPdfSourceSet>>,
  { success: true }
>;
type Source = AdmittedSet["documents"][number];

type BackgroundInput = Readonly<{
  sourceSet: unknown;
  review: Parameters<typeof isAdmittedPdfSourceSet>[1];
  documentIndex: number;
  remainingSetPages: number;
  remainingSetPixels: number;
  remainingSetBytes: number;
  signal?: AbortSignal;
}>;

type PageObservation = Parameters<typeof assertPdfRendererGeometry>[1] &
  Readonly<{
    documentId: string;
    documentVersionId: string;
    pageNumber: number;
    format: "rgb8";
    byteLength: number;
  }>;

export type PdfRasterPage = Readonly<{
  observed: PageObservation;
  rasterize: (
    checkedByteLength: number,
  ) => Promise<Readonly<{ observed: PageObservation; rgb: Uint8Array }>>;
}>;

export type OpenPdfRaster = (
  source: Source,
  signal?: AbortSignal,
) => Promise<() => Promise<PdfRasterPage | undefined>>;

type BackgroundRejection = "invalid_document" | "processing_limit";

export class PdfBackgroundError extends Error {
  readonly code: BackgroundRejection | "processing_unavailable";

  constructor(code: PdfBackgroundError["code"]) {
    super(code);
    this.name = "PdfBackgroundError";
    this.code = code;
  }
}

const isResizable = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "resizable",
)?.get;
const viewPrototype = Uint8Array.prototype;

function active(signal?: AbortSignal) {
  if (isPdfJobAborted(signal)) {
    throw new PdfBackgroundError("processing_unavailable");
  }
}

function isBudget(value: number, maximum: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function checkObservation(
  source: Source,
  page: PdfPageGeometry,
  pageNumber: number,
  observed: PageObservation,
  remainingPixels: number,
) {
  const byteLength = page.pixels * 3;
  if (
    observed?.documentId !== source.documentId ||
    observed.documentVersionId !== source.documentVersionId ||
    observed.pageNumber !== pageNumber ||
    observed.format !== "rgb8" ||
    observed.byteLength !== byteLength
  ) {
    throw new PdfBackgroundError("invalid_document");
  }
  assertPdfRendererGeometry(page, observed);
  if (page.pixels > remainingPixels) {
    throw new PdfBackgroundError("processing_limit");
  }
  return byteLength;
}

function takeRaster(input: unknown, byteLength: number) {
  if (!isResizable || typeof structuredClone !== "function") {
    throw new PdfBackgroundError("processing_unavailable");
  }
  try {
    if (
      ArrayBuffer.isView(input) &&
      Reflect.get(viewPrototype, Symbol.toStringTag, input) === "Uint8Array" &&
      Reflect.get(viewPrototype, "byteLength", input) === byteLength &&
      Reflect.get(viewPrototype, "byteOffset", input) === 0
    ) {
      const buffer = Reflect.get(viewPrototype, "buffer", input) as ArrayBuffer;
      if (
        isResizable.call(buffer) === false &&
        Reflect.get(ArrayBuffer.prototype, "byteLength", buffer) === byteLength
      ) {
        // Transfer detaches adapter views before the writer sees the pixels.
        return new Uint8Array(structuredClone(buffer, { transfer: [buffer] }));
      }
    }
  } catch {
    // Shared, detached and untransferable storage has no owned handoff.
  }
  throw new PdfBackgroundError("invalid_document");
}

function appendPage(
  writer: Writer,
  document: CantooPdfLib.PDFDocument,
  page: PdfPageGeometry,
  rgb: Uint8Array<ArrayBuffer>,
  remainingEncodedBytes: number,
) {
  const { context } = document;
  const { pixelWidth, pixelHeight, widthPoints, heightPoints } = page;
  const image = context.flateStream(rgb, {
    Type: "XObject",
    Subtype: "Image",
    Width: pixelWidth,
    Height: pixelHeight,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    Interpolate: false,
  });

  // Work from the T48 integer precision so subtraction cannot add decimals.
  const bottom =
    (Math.round(heightPoints * 1_000_000) - pixelHeight * 500_000) / 1_000_000;
  const drawing = context.stream(
    [
      "q",
      [0, 0, widthPoints, heightPoints, "re W n"].join(" "),
      [pixelWidth / 2, 0, 0, pixelHeight / 2, 0, bottom, "cm"].join(" "),
      "/Bg Do",
      "Q",
      "",
    ].join("\n"),
  );
  const encodedBytes = image.getContentsSize() + drawing.getContentsSize();
  if (encodedBytes > remainingEncodedBytes) {
    throw new PdfBackgroundError("processing_limit");
  }

  const output = document.addPage([widthPoints, heightPoints]);
  output.setCropBox(0, 0, widthPoints, heightPoints);
  const imageRef = context.register(image);
  const drawingRef = context.register(drawing);
  output.node.set(
    writer.PDFName.of("Resources"),
    context.obj({ XObject: { Bg: imageRef } }),
  );
  output.node.set(writer.PDFName.of("Contents"), drawingRef);
  return {
    encodedBytes,
    pageObjectNumber: output.ref.objectNumber,
    imageObjectNumber: imageRef.objectNumber,
    drawingObjectNumber: drawingRef.objectNumber,
    image: image.getContents(),
    drawing: drawing.getContents(),
  };
}

/** Build one fresh, owned writer document inside the isolated PDF job. */
export async function buildPdfBackground(
  writer: Writer,
  input: BackgroundInput,
  openRaster: OpenPdfRaster,
) {
  const {
    sourceSet,
    review,
    documentIndex,
    remainingSetPages,
    remainingSetPixels,
    remainingSetBytes,
    signal,
  } = input;
  try {
    active(signal);
    if (
      !isAdmittedPdfSourceSet(sourceSet, review, signal) ||
      !Number.isSafeInteger(documentIndex) ||
      documentIndex < 0 ||
      documentIndex >= sourceSet.documents.length ||
      !isBudget(remainingSetPages, pdfProcessingLimits.pagesPerSet) ||
      !isBudget(remainingSetPixels, pdfGeometryPixelsPerSet) ||
      !isBudget(remainingSetBytes, pdfProcessingLimits.bytesPerSet)
    ) {
      throw new PdfBackgroundError("invalid_document");
    }

    const source = sourceSet.documents[documentIndex];
    const { pages, pixels } = source.geometry;
    const artifactLimit =
      sourceSet.mode === "sealed"
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact;
    const encodedLimit = Math.min(remainingSetBytes, artifactLimit);
    // Root, page tree, object zero and three new objects for each page.
    if (
      pages.length > remainingSetPages ||
      pixels > remainingSetPixels ||
      3 + 3 * pages.length > PDF_LAYOUT_MAX_XREF_ENTRIES ||
      encodedLimit === 0
    ) {
      throw new PdfBackgroundError("processing_limit");
    }

    const document = await writer.PDFDocument.create({ updateMetadata: false });
    active(signal);
    const nextPage = await openRaster(source, signal);
    let remainingPixels = remainingSetPixels;
    let encodedBytes = 0;
    const writtenPages: ReturnType<typeof appendPage>[] = [];
    for (const [index, page] of pages.entries()) {
      active(signal);
      if (encodedBytes >= encodedLimit) {
        throw new PdfBackgroundError("processing_limit");
      }
      const raster = await nextPage();
      active(signal);
      if (!raster) {
        throw new PdfBackgroundError("invalid_document");
      }
      const pageNumber = index + 1;
      const byteLength = checkObservation(
        source,
        page,
        pageNumber,
        raster.observed,
        remainingPixels,
      );
      const handoff = await raster.rasterize(byteLength);
      active(signal);
      checkObservation(
        source,
        page,
        pageNumber,
        raster.observed,
        remainingPixels,
      );
      checkObservation(
        source,
        page,
        pageNumber,
        handoff.observed,
        remainingPixels,
      );
      const rgb = takeRaster(handoff.rgb, byteLength);
      try {
        active(signal);
        const written = appendPage(
          writer,
          document,
          page,
          rgb,
          encodedLimit - encodedBytes,
        );
        encodedBytes += written.encodedBytes;
        writtenPages.push(written);
      } finally {
        rgb.fill(0);
      }
      active(signal);
      remainingPixels -= page.pixels;
    }

    const extra = await nextPage();
    active(signal);
    if (extra !== undefined) {
      throw new PdfBackgroundError("invalid_document");
    }
    return Object.freeze({
      document,
      encodedBytes,
      pageCount: pages.length,
      writtenPages: Object.freeze(writtenPages),
    });
  } catch (error) {
    active(signal);
    if (error instanceof PdfBackgroundError) {
      throw error;
    }
    if (error instanceof PdfPageGeometryError) {
      throw new PdfBackgroundError("invalid_document");
    }
    throw new PdfBackgroundError("processing_unavailable");
  }
}
