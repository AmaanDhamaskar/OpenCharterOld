// SPDX-License-Identifier: AGPL-3.0-or-later

import { recordData } from "../sealed/browser-data.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { buildSigningMarkStencils } from "./signing-mark-stencils.ts";

export type Mark = Extract<
  ReturnType<typeof buildSigningMarkStencils>,
  { success: true }
>["stencils"][number];

export type Rect = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

type PixelBytes = Uint8Array<ArrayBuffer>;
type OwnedBytes = Set<PixelBytes>;
type Surface = Readonly<{
  pdf: Blob;
  pageObjectNumber: number;
  role: "background" | "marked";
}>;

export const previewRenderSettings = Object.freeze({
  dpi: 144,
  format: "rgba8",
  rowOrder: "top-down",
  alpha: "opaque",
} as const);

export type SigningMarkRenderRequest = Readonly<{
  job: object;
  runtime: object;
  mode: "standard" | "sealed";
  documentSlot: number;
  documentId: string;
  documentVersionId: string;
  pageNumber: number;
  widthMillionths: number;
  heightMillionths: number;
  width: number;
  height: number;
  settings: typeof previewRenderSettings;
  background: Surface;
  marked: Surface;
}>;

const bufferLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)?.get;
const resizable = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "resizable",
)?.get;

const renderObservationKeys = [
  "backgroundRgba",
  "markedRgba",
  "request",
  "backgroundObserved",
  "markedObserved",
] as const;

function snapshotRenderObservation(value: object) {
  let keys: (string | symbol)[] = [];
  try {
    if (!Array.isArray(value) && !ArrayBuffer.isView(value)) {
      keys = Reflect.ownKeys(value);
    }
  } catch {
    // Reject the shape but still collect any supplied buffers for cleanup.
  }
  const descriptors = Object.fromEntries(
    renderObservationKeys.map((key) => {
      try {
        return [key, Object.getOwnPropertyDescriptor(value, key)] as const;
      } catch {
        // One unreadable descriptor must not prevent capture of the others.
        return [key, undefined] as const;
      }
    }),
  );
  const complete =
    keys.length === renderObservationKeys.length &&
    renderObservationKeys.every((key) => {
      const descriptor = descriptors[key];
      return (
        keys.includes(key) &&
        descriptor?.enumerable &&
        Object.hasOwn(descriptor, "value")
      );
    });
  return { descriptors, complete };
}

function suppliedBuffer(buffer: unknown) {
  try {
    const length: unknown = bufferLength?.call(buffer);
    if (
      typeof length === "number" &&
      length > 0 &&
      length <= 4 * pdfProcessingLimits.renderPixels
    ) {
      return new Uint8Array(buffer as ArrayBuffer);
    }
  } catch {
    // An unowned or detached value cannot be cleared.
  }
  return undefined;
}

function matchesRecord(
  observed: unknown,
  expected: Readonly<Record<string, unknown>>,
) {
  const entries = Object.entries(expected);
  const data = recordData(observed, entries.length);
  return entries.every(([key, value]) => data[key] === value);
}

function matchesSurface(
  observed: unknown,
  request: SigningMarkRenderRequest,
  surface: Surface,
) {
  return matchesRecord(observed, {
    ...request.settings,
    ...surface,
    job: request.job,
    runtime: request.runtime,
    mode: request.mode,
    documentSlot: request.documentSlot,
    documentId: request.documentId,
    documentVersionId: request.documentVersionId,
    pageNumber: request.pageNumber,
    widthMillionths: request.widthMillionths,
    heightMillionths: request.heightMillionths,
    width: request.width,
    height: request.height,
  });
}

function takePixels(view: PixelBytes, owned: OwnedBytes) {
  // Detach the renderer's incoming handle before any asynchronous digest work.
  const transferred = new Uint8Array(
    structuredClone(view.buffer, { transfer: [view.buffer] }),
  );
  owned.add(transferred);
  return transferred;
}

export function takeSigningMarkRender(
  value: unknown,
  request: SigningMarkRenderRequest,
  owned: OwnedBytes,
  isLive: () => boolean,
) {
  if (value === null || typeof value !== "object") return undefined;
  let background: PixelBytes | undefined;
  let marked: PixelBytes | undefined;
  try {
    const { descriptors, complete } = snapshotRenderObservation(value);
    background = suppliedBuffer(descriptors.backgroundRgba?.value);
    marked = suppliedBuffer(descriptors.markedRgba?.value);
    const length = 4 * request.width * request.height;
    if (
      !complete ||
      descriptors.request?.value !== request ||
      !background ||
      !marked ||
      background.buffer === marked.buffer ||
      background.byteLength !== length ||
      marked.byteLength !== length ||
      resizable?.call(background.buffer) ||
      resizable?.call(marked.buffer) ||
      !matchesSurface(
        descriptors.backgroundObserved?.value,
        request,
        request.background,
      ) ||
      !matchesSurface(
        descriptors.markedObserved?.value,
        request,
        request.marked,
      ) ||
      !isLive()
    ) {
      return undefined;
    }
    return {
      background: takePixels(background, owned),
      marked: takePixels(marked, owned),
    };
  } catch {
    return undefined;
  } finally {
    // A valid transfer detaches the original handles. On rejection clear any
    // bounded buffers the adapter already handed over, including partial pairs.
    if (background?.byteLength) background.fill(0);
    if (marked?.byteLength) marked.fill(0);
  }
}

export function matchesSigningMarkPixels(
  width: number,
  background: PixelBytes,
  marked: PixelBytes,
  fields: readonly Rect[],
  marks: readonly Mark[],
) {
  for (const { left, top, right, bottom } of fields) {
    for (let y = top; y < bottom; y++) {
      const end = 4 * (y * width + right);
      for (let offset = 4 * (y * width + left); offset < end; offset++) {
        if (background[offset] !== 255) return false;
      }
    }
  }

  const pixels = background.length / 4;
  const ink = new Uint8Array(Math.ceil(pixels / 8));
  try {
    for (const mark of marks) {
      for (let y = 0; y < mark.height; y++) {
        for (let x = 0; x < mark.width; x++) {
          const byte = mark.bytes[y * mark.rowBytes + (x >>> 3)];
          if (byte & (128 >>> (x & 7))) {
            const pixel = (mark.y + y) * width + mark.x + x;
            ink[pixel >>> 3] |= 1 << (pixel & 7);
          }
        }
      }
    }
    for (let pixel = 0; pixel < pixels; pixel++) {
      const i = 4 * pixel;
      const painted = ink[pixel >>> 3] & (1 << (pixel & 7));
      if (
        background[i + 3] !== 255 ||
        marked[i + 3] !== 255 ||
        marked[i] !== (painted ? 0 : background[i]) ||
        marked[i + 1] !== (painted ? 0 : background[i + 1]) ||
        marked[i + 2] !== (painted ? 0 : background[i + 2])
      ) {
        return false;
      }
    }
    return true;
  } finally {
    ink.fill(0);
  }
}

async function digest(bytes: PixelBytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0"));
  return hex.join("");
}

export async function measureSigningMarkPixels(
  width: number,
  background: PixelBytes,
  marked: PixelBytes,
  marks: readonly Mark[],
  owned: OwnedBytes,
  requireLive: () => void,
) {
  const backgroundSha256 = await digest(background);
  requireLive();
  const pageSha256 = await digest(marked);
  requireLive();

  const evidence = [];
  for (const { fieldId, x, y, width: columns, height } of marks) {
    const rowBytes = columns * 4;
    const footprint = new Uint8Array(rowBytes * height);
    owned.add(footprint);
    try {
      for (let row = 0; row < height; row++) {
        const start = ((y + row) * width + x) * 4;
        footprint.set(marked.subarray(start, start + rowBytes), row * rowBytes);
      }
      const markSha256 = await digest(footprint);
      requireLive();
      evidence.push(Object.freeze({ fieldId, markSha256 }));
    } finally {
      footprint.fill(0);
      owned.delete(footprint);
    }
  }

  return Object.freeze({
    backgroundSha256,
    pageSha256,
    marks: Object.freeze(evidence),
  });
}
