// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  isPdfLayoutForReader,
  readPdfLayout,
  type PdfLayout,
} from "./layout.ts";
import { checkPdfRenderDimensions, pdfProcessingLimits } from "./limits.ts";
import { readPdfPages, type PdfPage } from "./page-tree.ts";
import type { PdfValue, PdfValueReader } from "./values.ts";

const unitsPerPoint = 1_000_000;
const maxCoordinatePoints = 32_768;
const maxRotation = 3_600;
const pixelsPerPoint = 2;
export const pdfGeometryPixelsPerDocument = 128_000_000;
export const pdfGeometryPixelsPerSet = 256_000_000;
const ascii = new TextDecoder();

type Box<T = number> = readonly [left: T, bottom: T, right: T, top: T];
type Rotation = 0 | 90 | 180 | 270;
type Transform = readonly [
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
];

export type PdfPageGeometry = Readonly<{
  objectNumber: number;
  generation: 0;
  viewBox: Box;
  boxesInMillionths: Readonly<{ media: Box; crop: Box; view: Box }>;
  rotation: Rotation;
  widthPoints: number;
  heightPoints: number;
  toUpright: Transform;
  pixelWidth: number;
  pixelHeight: number;
  pixels: number;
}>;

type PdfDocumentGeometry = Readonly<{
  pages: readonly PdfPageGeometry[];
  pixels: number;
}>;

type CheckPage = (
  geometry: PdfPageGeometry,
  tokens: Readonly<{ media: Box<string>; crop: Box<string> }>,
) => void;

type PdfRendererGeometry = Readonly<{
  objectNumber: number;
  generation: number;
  viewBox: Box;
  rotation: number;
  pixelWidth: number;
  pixelHeight: number;
}>;

export class PdfPageGeometryError extends Error {
  readonly code:
    | "invalid_pdf_page_geometry"
    | "pdf_page_geometry_limit"
    | "pdf_renderer_geometry_mismatch";

  constructor(code: PdfPageGeometryError["code"]) {
    super(code);
    this.name = "PdfPageGeometryError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfPageGeometryError("invalid_pdf_page_geometry");
}

function limit(): never {
  throw new PdfPageGeometryError("pdf_page_geometry_limit");
}

function resolve(layout: PdfLayout, value: PdfValue): PdfValue {
  if (value.kind !== "reference") {
    return value;
  }
  const target = layout.objects.get(value.objectNumber);
  if (
    value.generation !== 0 ||
    !target ||
    target.stream ||
    target.value.kind === "reference"
  ) {
    return invalid();
  }
  return target.value;
}

function coordinateToken(reader: PdfValueReader, value: PdfValue): string {
  if (value.kind !== "integer" && value.kind !== "real") {
    return invalid();
  }
  return ascii.decode(reader.copyBytes(value.start, value.end));
}

/** Decode the original decimal before any floating-point rounding can hide it. */
function coordinate(token: string): number {
  const [whole, fraction = ""] = token.replace(/^[+-]/, "").split(".");
  const significantFraction = fraction.replace(/0+$/, "");
  if (significantFraction.length > 6 || Number(whole) > maxCoordinatePoints) {
    return invalid();
  }

  const magnitude =
    Number(whole) * unitsPerPoint + Number(significantFraction.padEnd(6, "0"));
  if (magnitude > maxCoordinatePoints * unitsPerPoint) {
    return invalid();
  }
  return token.startsWith("-") ? 0 - magnitude : magnitude;
}

function readBox(
  reader: PdfValueReader,
  layout: PdfLayout,
  value: PdfValue,
) {
  const array = resolve(layout, value);
  if (array.kind !== "array" || array.items.length !== 4) {
    return invalid();
  }
  const [leftToken, bottomToken, rightToken, topToken] = array.items.map((item) =>
    coordinateToken(reader, resolve(layout, item)),
  );
  const left = coordinate(leftToken);
  const bottom = coordinate(bottomToken);
  const right = coordinate(rightToken);
  const top = coordinate(topToken);
  if (left >= right || bottom >= top) {
    return invalid();
  }
  return {
    bounds: [left, bottom, right, top] as const,
    tokens: [leftToken, bottomToken, rightToken, topToken] as const,
  };
}

function readRotation(layout: PdfLayout, value?: PdfValue): Rotation {
  if (value === undefined) {
    return 0;
  }
  const angle = resolve(layout, value);
  if (
    angle.kind !== "integer" ||
    Math.abs(angle.value) > maxRotation ||
    angle.value % 90 !== 0
  ) {
    return invalid();
  }
  return (((angle.value % 360) + 360) % 360) as Rotation;
}

function uprightTransform(box: Box, rotation: Rotation): Transform {
  const [left, bottom, right, top] = box;
  switch (rotation) {
    case 0:
      return [1, 0, 0, -1, 0 - left, top];
    case 90:
      return [0, 1, 1, 0, 0 - bottom, 0 - left];
    case 180:
      return [-1, 0, 0, 1, right, 0 - bottom];
    case 270:
      return [0, -1, -1, 0, top, right];
  }
}

function normalizePage(
  reader: PdfValueReader,
  layout: PdfLayout,
  page: PdfPage,
) {
  const mediaBox = readBox(reader, layout, page.mediaBox);
  const cropBox = page.cropBox ? readBox(reader, layout, page.cropBox) : mediaBox;
  const media = mediaBox.bounds;
  const crop = cropBox.bounds;
  const left = Math.max(media[0], crop[0]);
  const bottom = Math.max(media[1], crop[1]);
  const right = Math.min(media[2], crop[2]);
  const top = Math.min(media[3], crop[3]);
  if (right <= left || top <= bottom) {
    return invalid();
  }

  const rotation = readRotation(layout, page.rotate);
  const sideways = rotation === 90 || rotation === 270;
  const width = sideways ? top - bottom : right - left;
  const height = sideways ? right - left : top - bottom;
  const dimensions = checkPdfRenderDimensions({
    width: Math.ceil((width * pixelsPerPoint) / unitsPerPoint),
    height: Math.ceil((height * pixelsPerPoint) / unitsPerPoint),
  });
  if (!dimensions.success) {
    return limit();
  }

  const viewBox: Box = [
    left / unitsPerPoint,
    bottom / unitsPerPoint,
    right / unitsPerPoint,
    top / unitsPerPoint,
  ];
  const geometry: PdfPageGeometry = Object.freeze({
    objectNumber: page.objectNumber,
    generation: page.generation,
    viewBox: Object.freeze(viewBox),
    boxesInMillionths: Object.freeze({
      media: Object.freeze(media),
      crop: Object.freeze(crop),
      view: Object.freeze([left, bottom, right, top] as const),
    }),
    rotation,
    widthPoints: width / unitsPerPoint,
    heightPoints: height / unitsPerPoint,
    toUpright: Object.freeze(uprightTransform(viewBox, rotation)),
    pixelWidth: dimensions.width,
    pixelHeight: dimensions.height,
    pixels: dimensions.pixels,
  });
  return { geometry, tokens: { media: mediaBox.tokens, crop: cropBox.tokens } };
}

/** Check one document against both its own limits and the remaining set budget. */
export function readPdfDocumentGeometry(
  reader: PdfValueReader,
  layout: PdfLayout,
  remainingPages: number,
  remainingPixels: number,
  checkPage?: CheckPage,
): PdfDocumentGeometry {
  if (!isPdfLayoutForReader(layout, reader)) {
    return invalid();
  }
  const ordered = readPdfPages(layout);
  if (ordered.length > remainingPages) {
    return limit();
  }

  const pages: PdfPageGeometry[] = [];
  let pixels = 0;
  for (const page of ordered) {
    const { geometry, tokens } = normalizePage(reader, layout, page);
    pixels += geometry.pixels;
    if (pixels > pdfGeometryPixelsPerDocument || pixels > remainingPixels) {
      return limit();
    }
    checkPage?.(geometry, tokens);
    pages.push(geometry);
  }
  return Object.freeze({ pages: Object.freeze(pages), pixels });
}

/** Project every page in the ordered set before the caller allocates surfaces. */
export function readPdfGeometrySet(
  readers: readonly PdfValueReader[],
): Readonly<{
  documents: readonly PdfDocumentGeometry[];
  pixels: number;
}> {
  if (readers.length === 0) {
    return invalid();
  }
  if (readers.length > pdfProcessingLimits.documents) {
    return limit();
  }

  const documents: PdfDocumentGeometry[] = [];
  let pageCount = 0;
  let pixels = 0;
  for (const reader of readers) {
    const geometry = readPdfDocumentGeometry(
      reader,
      readPdfLayout(reader),
      pdfProcessingLimits.pagesPerSet - pageCount,
      pdfGeometryPixelsPerSet - pixels,
    );
    pageCount += geometry.pages.length;
    pixels += geometry.pixels;
    documents.push(geometry);
  }
  return { documents, pixels };
}

/** Require an independently measured renderer page to match the projection. */
export function assertPdfRendererGeometry(
  expected: PdfPageGeometry,
  actual: PdfRendererGeometry,
): void {
  if (
    actual?.objectNumber !== expected.objectNumber ||
    actual.generation !== expected.generation ||
    actual.rotation !== expected.rotation ||
    actual.pixelWidth !== expected.pixelWidth ||
    actual.pixelHeight !== expected.pixelHeight ||
    !Array.isArray(actual.viewBox) ||
    actual.viewBox.length !== expected.viewBox.length ||
    expected.viewBox.some(
      (coordinate, index) => actual.viewBox[index] !== coordinate,
    )
  ) {
    throw new PdfPageGeometryError("pdf_renderer_geometry_mismatch");
  }
}
