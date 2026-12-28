// SPDX-License-Identifier: AGPL-3.0-or-later

import { snapshotPdfBytes } from "./bytes.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import {
  checkPdfRenderDimensions,
  checkPdfSetProjection,
  pdfProcessingLimits,
} from "./limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
  type PdfPageGeometry,
} from "./page-geometry.ts";

const setBytes = 43;
const documentBytes = 39;
const pageBytes = 221;
const maxFrameBytes =
  setBytes +
  pdfProcessingLimits.documents * documentBytes +
  pdfProcessingLimits.pagesPerSet * pageBytes;
const magic = 0x4f43_5046_4143_5400n;
const version = 1;
const sha256Hex = /^[0-9a-f]{64}$/;
const maxCoordinate = 32_768;
const maxCoordinateBits = 0x40e0_0000_0000_0000n;
const signMask = 0x8000_0000_0000_0000n;
const exponentMask = 0x7ff0_0000_0000_0000n;
const fractionMask = 0x000f_ffff_ffff_ffffn;
const unavailable = Object.freeze({
  success: false as const,
  code: "processing_unavailable" as const,
});

type TrustedRendererFacts = Readonly<{
  profileSha256: string;
  projection: unknown;
  documents: readonly Readonly<{
    documentId: string;
    documentVersionId: string;
    sourceSha256: string;
    pages: readonly PdfPageGeometry[];
  }>[];
}>;

function readRectangle(view: DataView, offset: number) {
  return Object.freeze([
    view.getBigUint64(offset),
    view.getBigUint64(offset + 8),
    view.getBigUint64(offset + 16),
    view.getBigUint64(offset + 24),
  ] as const);
}

function orderedRectangle(view: DataView, offset: number, limit: number) {
  const left = view.getFloat64(offset);
  const bottom = view.getFloat64(offset + 8);
  const right = view.getFloat64(offset + 16);
  const top = view.getFloat64(offset + 24);
  return (
    left >= -limit &&
    bottom >= -limit &&
    left < right &&
    bottom < top &&
    right <= limit &&
    top <= limit
  );
}

function nearestMillionth(bits: bigint): number | undefined {
  const magnitude = bits & ~signMask;
  if (magnitude > maxCoordinateBits) {
    return undefined;
  }

  // Every coordinate is below 2^52. Keep the entire binary fraction through
  // scaling, tie detection and rounding, even for subnormals and signed zero.
  const exponent = Number(magnitude >> 52n);
  const fraction = magnitude & fractionMask;
  const significand = exponent === 0 ? fraction : (1n << 52n) + fraction;
  const denominator = 1n << BigInt(exponent === 0 ? 1074 : 1075 - exponent);
  const scaled = significand * 1_000_000n;
  const doubledRemainder = (scaled % denominator) * 2n;
  if (doubledRemainder === denominator) {
    return undefined;
  }
  const rounded = scaled / denominator + BigInt(doubledRemainder > denominator);
  return Number(bits >= signMask ? -rounded : rounded);
}

function matchesBox(
  bits: ReturnType<typeof readRectangle>,
  expected: PdfPageGeometry["viewBox"],
) {
  return bits.every(
    (coordinate, index) => nearestMillionth(coordinate) === expected[index],
  );
}

function isSupportedRotation(rotation: number) {
  return (
    rotation === 0 || rotation === 90 || rotation === 180 || rotation === 270
  );
}

function matchesSplashAllocation(extent: number, planned: number) {
  return (
    Number.isFinite(extent) &&
    extent > 0 &&
    Math.max(1, Math.trunc(extent + 0.5)) === planned
  );
}

function readPage(
  view: DataView,
  offset: number,
  ordinal: number,
  expected: PdfPageGeometry,
  remainingPixels: number,
) {
  const objectNumber = view.getUint16(offset + 2);
  const generation = view.getUint16(offset + 4);
  const rotation = view.getUint16(offset + 6);
  const pixelWidth = view.getUint16(offset + 216);
  const pixelHeight = view.getUint16(offset + 218);
  const flags = view.getUint8(offset + 220);
  const dimensions = checkPdfRenderDimensions({
    width: pixelWidth,
    height: pixelHeight,
  });
  if (
    !dimensions.success ||
    dimensions.pixels > remainingPixels ||
    view.getUint16(offset) !== ordinal ||
    objectNumber < 1 ||
    objectNumber >= PDF_LAYOUT_MAX_XREF_ENTRIES ||
    objectNumber !== expected.objectNumber ||
    generation !== 0 ||
    generation !== expected.generation ||
    !isSupportedRotation(rotation) ||
    rotation !== expected.rotation ||
    pixelWidth !== expected.pixelWidth ||
    pixelHeight !== expected.pixelHeight ||
    dimensions.pixels !== expected.pixels ||
    (flags !== 0b011 && flags !== 0b111)
  ) {
    return undefined;
  }

  const x = view.getUint32(offset + 200);
  const y = view.getUint32(offset + 204);
  const width = view.getUint32(offset + 208);
  const height = view.getUint32(offset + 212);
  if (x !== 0 || y !== 0 || width !== pixelWidth || height !== pixelHeight) {
    return undefined;
  }

  const mediaOffset = offset + 8;
  const cropOffset = offset + 40;
  const windowOffset = offset + 72;
  // An integer slice may extend the drawing window by up to half a point.
  if (
    !orderedRectangle(view, mediaOffset, maxCoordinate) ||
    !orderedRectangle(view, cropOffset, maxCoordinate) ||
    !orderedRectangle(view, windowOffset, maxCoordinate + 0.5)
  ) {
    return undefined;
  }
  const mediaBits = readRectangle(view, mediaOffset);
  const cropBits = readRectangle(view, cropOffset);
  if (
    !matchesBox(mediaBits, expected.boxesInMillionths.media) ||
    !matchesBox(cropBits, expected.boxesInMillionths.view)
  ) {
    return undefined;
  }

  const clipOffset = offset + 104;
  const clipBits = readRectangle(view, clipOffset);
  const hasClip = (flags & 4) !== 0;
  const validClip = hasClip
    ? orderedRectangle(view, clipOffset, maxCoordinate) &&
      matchesBox(clipBits, expected.boxesInMillionths.view)
    : clipBits.every((bits) => bits === 0n);
  if (!validClip) {
    return undefined;
  }

  // Check the selected CropBox's CLI ceil and Splash's separate allocation
  // rounding. The later gate still has to prove how all draw values were made.
  const xExtent =
    view.getFloat64(cropOffset + 16) - view.getFloat64(cropOffset);
  const yExtent =
    view.getFloat64(cropOffset + 24) - view.getFloat64(cropOffset + 8);
  const sideways = rotation === 90 || rotation === 270;
  const uprightWidth = sideways ? yExtent : xExtent;
  const uprightHeight = sideways ? xExtent : yExtent;
  if (
    Math.ceil((uprightWidth * 144) / 72) !== pixelWidth ||
    Math.ceil((uprightHeight * 144) / 72) !== pixelHeight ||
    !matchesSplashAllocation(view.getFloat64(offset + 184), pixelWidth) ||
    !matchesSplashAllocation(view.getFloat64(offset + 192), pixelHeight)
  ) {
    return undefined;
  }

  const matrixBits = Object.freeze([
    view.getBigUint64(offset + 136),
    view.getBigUint64(offset + 144),
    view.getBigUint64(offset + 152),
    view.getBigUint64(offset + 160),
    view.getBigUint64(offset + 168),
    view.getBigUint64(offset + 176),
  ] as const);
  if (matrixBits.some((bits) => (bits & exponentMask) === exponentMask)) {
    return undefined;
  }

  return Object.freeze({
    ordinal,
    objectNumber,
    generation,
    rotation,
    mediaBits,
    cropBits,
    windowBits: readRectangle(view, windowOffset),
    clipBits,
    matrixBits,
    splashWidthBits: view.getBigUint64(offset + 184),
    splashHeightBits: view.getBigUint64(offset + 192),
    slice: Object.freeze({ x, y, width, height }),
    pixelWidth,
    pixelHeight,
    pixels: dimensions.pixels,
    flags,
  });
}

type PageFacts = NonNullable<ReturnType<typeof readPage>>;

type DocumentFacts = Readonly<{
  slot: number;
  documentId: string;
  documentVersionId: string;
  sourceByteLength: number;
  sourceSha256: string;
  pages: readonly PageFacts[];
  pixels: number;
}>;

function readDigest(view: DataView, offset: number) {
  return Buffer.from(view.buffer, offset, 32).toString("hex");
}

/** Take a private frame copy using only counts from a checked input set. */
export function snapshotPdfRendererFactsFrame(
  frame: unknown,
  documentCount: number,
  pageCount: number,
) {
  const length =
    setBytes + documentCount * documentBytes + pageCount * pageBytes;
  return length <= maxFrameBytes
    ? snapshotPdfBytes(frame, length, length)
    : undefined;
}

/** Compare one complete frame against metadata held by the private supervisor. */
export function checkPdfRendererFacts(
  frame: unknown,
  trusted: TrustedRendererFacts,
) {
  try {
    const checked = checkPdfSetProjection(trusted.projection);
    if (
      !checked.success ||
      checked.set.mode !== "standard" ||
      checked.set.stage !== "input" ||
      checked.set.documents.length !== trusted.documents.length ||
      !sha256Hex.test(trusted.profileSha256)
    ) {
      return unavailable;
    }

    // Calculate the only possible length from the trusted projection before
    // copying bytes. No renderer-supplied count affects the allocation.
    const bytes = snapshotPdfRendererFactsFrame(
      frame,
      checked.set.documents.length,
      checked.totalPages,
    );
    if (!bytes) {
      return unavailable;
    }
    const length = bytes.byteLength;
    const view = new DataView(bytes.buffer);
    const profileSha256 = readDigest(view, 10);
    if (
      view.getBigUint64(0) !== magic ||
      view.getUint16(8) !== version ||
      profileSha256 !== trusted.profileSha256 ||
      view.getUint8(42) !== checked.set.documents.length
    ) {
      return unavailable;
    }

    const documents: DocumentFacts[] = [];
    let offset = setBytes;
    let totalPixels = 0;
    for (const [slot, projected] of checked.set.documents.entries()) {
      const expected = trusted.documents[slot];
      const sourceByteLength = view.getUint32(offset + 1);
      const sourceSha256 = readDigest(view, offset + 5);
      const pageCount = view.getUint16(offset + 37);
      if (
        view.getUint8(offset) !== slot ||
        projected.documentId !== expected.documentId ||
        projected.documentVersionId !== expected.documentVersionId ||
        sourceByteLength !== projected.byteLength ||
        sourceSha256 !== expected.sourceSha256 ||
        pageCount !== projected.pageCount ||
        pageCount !== expected.pages.length ||
        documentBytes + pageCount * pageBytes > length - offset
      ) {
        return unavailable;
      }
      offset += documentBytes;

      const pages: PageFacts[] = [];
      const identities = new Set<number>();
      const documentBudget = Math.min(
        pdfGeometryPixelsPerDocument,
        pdfGeometryPixelsPerSet - totalPixels,
      );
      let pixels = 0;
      for (const [index, expectedPage] of expected.pages.entries()) {
        const page = readPage(
          view,
          offset,
          index + 1,
          expectedPage,
          documentBudget - pixels,
        );
        if (!page || identities.has(page.objectNumber)) {
          return unavailable;
        }
        offset += pageBytes;
        pixels += page.pixels;
        identities.add(page.objectNumber);
        pages.push(page);
      }
      totalPixels += pixels;
      documents.push(
        Object.freeze({
          slot,
          documentId: projected.documentId,
          documentVersionId: projected.documentVersionId,
          sourceByteLength,
          sourceSha256,
          pages: Object.freeze(pages),
          pixels,
        }),
      );
    }

    if (offset !== length) {
      return unavailable;
    }
    return Object.freeze({
      success: true as const,
      profileSha256,
      documents: Object.freeze(documents),
      totalPixels,
      // T48's set cap bounds the full RGB byte projection below 2^53.
      totalRgbBytes: 3 * totalPixels,
    });
  } catch {
    return unavailable;
  }
}
