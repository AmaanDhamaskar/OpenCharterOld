// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PdfPageGeometry } from "./page-geometry.ts";
import { checkPdfRendererCoordinates } from "./renderer-coordinate-replay.ts";
import { isAdmittedPdfSourceSet } from "./source-admission.ts";

const unavailable = Object.freeze({
  success: false as const,
  code: "processing_unavailable" as const,
});
const dpi = 144;
const pixelsPerPoint = dpi / 72;
const pointsPerPixel = 72 / dpi;
const millionthsPerPixel = 500_000;

// Each direction is measured from the upright origin in source coordinates.
const orientation = {
  0: { sideways: false, across: 1, down: -1 },
  90: { sideways: true, across: 1, down: 1 },
  180: { sideways: false, across: -1, down: 1 },
  270: { sideways: true, across: -1, down: -1 },
} as const;

type Comparison = Awaited<ReturnType<typeof checkPdfRendererCoordinates>>;
type ObservedSet = Extract<Comparison, { success: true }>;
type ObservedPage = ObservedSet["documents"][number]["pages"][number];

function replayAxis(
  lower: number,
  upper: number,
  direction: 1 | -1,
  pixels: number,
  visibleMillionths: number,
) {
  const cropExtent = upper - lower;
  // The CLI multiplies before dividing. The slice clamp uses the same ceil
  // because both offsets are zero. T48 independently supplies the exact size.
  if (
    Math.ceil((cropExtent * dpi) / 72) !== pixels ||
    cropExtent * pixelsPerPoint > pixels
  ) {
    return undefined;
  }

  const forward = direction === 1;
  const anchor = forward ? lower : upper;
  const visibleEnd = forward ? upper : lower;
  const offset = pointsPerPixel * 0;
  const span = pointsPerPixel * pixels;
  // Preserve makeBox's zero arithmetic at the anchor, including -0 + +0.
  const start = forward ? anchor + offset : anchor - offset;
  const end = forward ? anchor + span : anchor - span;
  if (start !== anchor || (forward ? end < visibleEnd : end > visibleEnd)) {
    return undefined;
  }

  const low = forward ? start : end;
  const high = forward ? end : start;
  const extent = pixelsPerPoint * (high - low);
  if (Math.max(1, Math.trunc(extent + 0.5)) !== pixels) {
    return undefined;
  }

  return {
    low,
    high,
    extent,
    scale: direction * pixelsPerPoint,
    translation: -direction * pixelsPerPoint * start,
    padded:
      end !== visibleEnd || pixels * millionthsPerPixel > visibleMillionths,
  };
}

function matchesWords(
  values: readonly number[],
  observed: readonly bigint[],
  word: DataView,
) {
  return values.every((value, index) => {
    word.setFloat64(0, value);
    return word.getBigUint64(0) === observed[index];
  });
}

function matchesDrawPage(
  page: ObservedPage,
  geometry: PdfPageGeometry,
  word: DataView,
) {
  const [left, bottom, right, top] = page.cropBits.map((bits) => {
    word.setBigUint64(0, bits);
    return word.getFloat64(0);
  });
  const bounds = geometry.boxesInMillionths.view;
  const exactWidth = bounds[2] - bounds[0];
  const exactHeight = bounds[3] - bounds[1];
  const { sideways, across, down } = orientation[geometry.rotation];
  const x = replayAxis(
    sideways ? bottom : left,
    sideways ? top : right,
    across,
    geometry.pixelWidth,
    sideways ? exactHeight : exactWidth,
  );
  const y = replayAxis(
    sideways ? left : bottom,
    sideways ? right : top,
    down,
    geometry.pixelHeight,
    sideways ? exactWidth : exactHeight,
  );
  if (!x || !y) {
    return false;
  }

  const window = sideways
    ? [y.low, x.low, y.high, x.high]
    : [x.low, y.low, x.high, y.high];
  const matrix = sideways
    ? [0, y.scale, x.scale, 0, x.translation, y.translation]
    : [x.scale, 0, 0, y.scale, x.translation, y.translation];
  const hasClip = (page.flags & 4) !== 0;
  return (
    page.slice.x === 0 &&
    page.slice.y === 0 &&
    page.slice.width === geometry.pixelWidth &&
    page.slice.height === geometry.pixelHeight &&
    page.pixelWidth === geometry.pixelWidth &&
    page.pixelHeight === geometry.pixelHeight &&
    matchesWords(window, page.windowBits, word) &&
    matchesWords(matrix, page.matrixBits, word) &&
    matchesWords(
      [x.extent, y.extent],
      [page.splashWidthBits, page.splashHeightBits],
      word,
    ) &&
    (hasClip
      ? page.clipBits.every((bits, index) => bits === page.cropBits[index])
      : !x.padded && !y.padded)
  );
}

/** Check a complete T128 frame against the replayed draw state. */
export async function checkPdfRendererDraw(
  frame: unknown,
  profileSha256: string,
  admission: unknown,
  review: Parameters<typeof checkPdfRendererCoordinates>[3],
  signal?: AbortSignal,
): Promise<Comparison> {
  try {
    const facts = await checkPdfRendererCoordinates(
      frame,
      profileSha256,
      admission,
      review,
      signal,
    );
    if (
      !facts.success ||
      signal?.aborted ||
      !isAdmittedPdfSourceSet(admission, review, signal)
    ) {
      return unavailable;
    }

    const word = new DataView(new ArrayBuffer(8));
    for (const [slot, document] of facts.documents.entries()) {
      const geometry = admission.documents[slot].geometry;
      for (const [index, page] of document.pages.entries()) {
        if (!matchesDrawPage(page, geometry.pages[index], word)) {
          return unavailable;
        }
      }
    }
    return facts;
  } catch {
    return unavailable;
  }
}
