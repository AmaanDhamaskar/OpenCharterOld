// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import { freezeDrawingReview } from "./signing-mark-drawing.fixture.ts";
import type { SigningMarkRenderRequest } from "./signing-mark-pixel-proof.ts";
import {
  checkSigningMarkPixels,
  readCheckedSigningMarkPixels,
} from "./signing-mark-pixels.ts";
import {
  clearanceBudget,
  drawingDraft,
  fixture,
  id,
  makeRaster,
  masks,
  whiteRender,
  writer,
  type RenderRequest,
} from "./signing-mark-preview.fixture.ts";
import {
  checkSigningMarkPreview,
  createSigningMarkPreviewWriter,
} from "./signing-mark-writer.ts";
import { admitPdfSourceSet } from "./source-admission.ts";

const writerBudget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 4 * pdfProcessingLimits.bytesPerSet,
};

const pixelBudget = {
  remainingSetPages: 2,
  remainingSetPixels: 2 * (500 * 602 + 801 * 610),
  remainingWorkingBytes: 32 * 1024 * 1024,
};

const tint = [19, 37, 71];
const raster = makeRaster((bytes) => bytes.set(tint, bytes.length - 3));
const clearance = {
  budget: clearanceBudget,
  async render(request: RenderRequest) {
    const result = whiteRender(request);
    result.rgba.set(tint, result.rgba.length - 4);
    return result;
  },
};

async function checkedPreview(
  routing: "parallel" | "serial" = "parallel",
  documentSlot = 1,
) {
  const source = createPdfDrawingCancellation();
  const input = await fixture(
    routing,
    undefined,
    source.signal,
    raster,
    freezeDrawingReview,
  );
  const assignment = Object.freeze({
    ...input.assignment,
    recipientId:
      routing === "serial" ? input.other : input.assignment.recipientId,
  });
  const draft = drawingDraft(
    input,
    assignment,
    routing === "serial"
      ? {
          ...assignment,
          entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
        }
      : input.draft,
  );
  const original = Object.freeze({
    normalized: input.normalized,
    review: input.review,
    signal: source.signal,
    assignment,
    draft,
  });
  const job = createSigningMarkPreviewWriter(writer, original);
  assert(job.success);
  const preview = await job.write({
    documentSlot,
    budget: writerBudget,
    clearance,
  });
  assert(preview.success, preview.success ? undefined : preview.code);

  const owner = createPdfDrawingCancellation();
  const { signal } = owner;
  const { projection, sources } = inspectorControlSet({
    mode: input.normalized.mode,
  });
  const { review, reviewScope } = input;
  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  const normalized = await freezeNormalizedPdfSet(
    writer,
    { sourceSet, review, reviewScope, signal },
    raster,
  );
  const checked = await checkSigningMarkPreview(
    preview,
    Object.freeze({ ...original, normalized, signal }),
    { budget: writerBudget, clearance },
  );
  assert(checked.success, checked.success ? undefined : checked.code);
  return { checked, owner, source };
}

type Vector = readonly [
  id: number,
  x: number,
  y: number,
  width: number,
  mask: string,
];

// Literal vectors from the independent BDF and checkbox fixture. The abutting
// signatures begin on opposite sides of the same fractional field edge.
const firstPage: readonly Vector[] = [
  [30, 4, 4, 38, masks.sign],
  [34, 4, 41, 38, masks.text],
  [36, 154, 4, 24, masks.true],
];
const secondPage: readonly Vector[] = [
  [33, 4, 4, 129, masks.date],
  [35, 165, 309, 25, masks.initials],
];
const otherSigner: readonly Vector[] = [[31, 51, 4, 12, masks.other]];
const otherSlot: readonly Vector[] = [[32, 4, 4, 24, masks.false]];

function vectors(request: SigningMarkRenderRequest) {
  if (request.documentSlot === 2) return otherSlot;
  if (request.mode === "standard") {
    return request.pageNumber === 1 ? otherSigner : [];
  }
  return request.pageNumber === 1 ? firstPage : secondPage;
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function syntheticPair(request: SigningMarkRenderRequest) {
  const { width, height } = request;
  const background = new Uint8Array(4 * width * height).fill(255);
  background.set(tint, background.length - 4);
  const marked = background.slice();
  const marks = vectors(request).map(([field, x, y, widthPixels, vector]) => {
    const bytes = Buffer.from(vector, "base64");
    const rowBytes = Math.ceil(widthPixels / 8);
    const footprint = new Uint8Array(4 * widthPixels * 24).fill(255);
    for (let row = 0; row < 24; row++) {
      const rowInk = bytes
        .subarray(row * rowBytes, (row + 1) * rowBytes)
        .reduce((bits, byte) => bits + byte.toString(2).padStart(8, "0"), "");
      for (const [col, bit] of [...rowInk.slice(0, widthPixels)].entries()) {
        if (bit !== "1") continue;
        const i = 4 * ((y + row) * width + x + col);
        marked.set([0, 0, 0], i);
        footprint.set([0, 0, 0], 4 * (row * widthPixels + col));
      }
    }
    return { fieldId: id(field), markSha256: sha256(footprint) };
  });
  const describeSurface = (surface: SigningMarkRenderRequest["marked"]) => ({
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
    width,
    height,
    dpi: 144,
    format: "rgba8",
    rowOrder: "top-down",
    alpha: "opaque",
  });
  return {
    background,
    marked,
    observation: {
      request,
      backgroundObserved: describeSurface(request.background),
      markedObserved: describeSurface(request.marked),
      backgroundRgba: background.buffer,
      markedRgba: marked.buffer,
    },
    evidence: {
      backgroundSha256: sha256(background),
      pageSha256: sha256(marked),
      marks,
    },
  };
}

type SyntheticPair = ReturnType<typeof syntheticPair>;
type Options = Parameters<typeof checkSigningMarkPixels>[1];

function options(render: Options["render"], budget: unknown = pixelBudget) {
  return {
    render,
    budget,
    runtime: Object.freeze({}),
    deadline: performance.now() + 10_000,
  };
}

describe("private checked preview pixels", () => {
  const firstSlotDimensions = [
    [500, 602],
    [801, 610],
  ];
  const secondSlotDimensions = [[40, 40]];
  it.each([
    ["parallel", 1, firstSlotDimensions],
    ["serial", 1, firstSlotDimensions],
    ["parallel", 2, secondSlotDimensions],
  ] as const)(
    "checks every page and measures exact T92 digests for %s slot %i",
    async (routing, slot, dimensions) => {
      const { checked, source, owner } = await checkedPreview(routing, slot);
      const pairs: SyntheticPair[] = [];
      const render = vi.fn(async (request: SigningMarkRenderRequest) => {
        const pair = syntheticPair(request);
        pairs.push(pair);
        return pair.observation;
      });
      const run = options(render);
      const result = await checkSigningMarkPixels(checked, run);
      assert(result.success, result.success ? undefined : result.code);
      expect(result).toEqual({ success: true });
      expect(
        render.mock.calls.map(([{ width, height }]) => [width, height]),
      ).toEqual(dimensions);
      const evidence = readCheckedSigningMarkPixels(result, run.runtime);
      assert(evidence);
      expect(evidence.documentSlot).toBe(slot);
      expect(evidence.pages).toMatchObject(
        pairs.map(({ evidence }) => evidence),
      );
      for (const pair of pairs) {
        expect(pair.background.byteLength).toBe(0);
        expect(pair.marked.byteLength).toBe(0);
      }
      expect(await checkSigningMarkPixels(checked, run)).toEqual({
        success: false,
        code: "review_mismatch",
      });
      expect(render).toHaveBeenCalledTimes(dimensions.length);
      source.revoke();
      expect(owner.signal.aborted).toBe(true);
      expect(readCheckedSigningMarkPixels(result, run.runtime)).toBeUndefined();
    },
  );

  const pixelEdits: Record<string, (pair: SyntheticPair) => void> = {
    omission: ({ marked }) => {
      const start = marked.indexOf(0);
      marked.fill(255, start, start + 3);
    },
    displacement: ({ marked, observation }) => {
      const start = marked.indexOf(0);
      const shift = 4 * observation.request.width;
      marked.fill(255, start, start + 3);
      marked.fill(0, start - shift, start - shift + 3);
    },
    "ink transparency": ({ marked }) => {
      marked[marked.indexOf(0) + 3] = 254;
    },
    "colored ink": ({ marked }) => {
      marked[marked.indexOf(0) + 1] = 1;
    },
    "extra ink in the abutting field": ({ marked, observation }) => {
      const offset = 4 * (4 * observation.request.width + 51);
      marked.fill(0, offset, offset + 3);
    },
    "outside background change": ({ marked }) => {
      marked[marked.length - 3]++;
    },
    "transparent common background": ({ background, marked }) => {
      background[background.length - 1] = marked[marked.length - 1] = 254;
    },
    "nonwhite field padding in both renders": ({ background, marked }) => {
      background[0] = marked[0] = 254;
    },
  };

  it.each(Object.entries(pixelEdits))("rejects %s", async (_name, edit) => {
    const { checked, owner } = await checkedPreview();
    const render = vi.fn(async (request: SigningMarkRenderRequest) => {
      const pair = syntheticPair(request);
      edit(pair);
      return pair.observation;
    });
    expect(await checkSigningMarkPixels(checked, options(render))).toEqual({
      success: false,
      code: "render_mismatch",
    });
    expect(render).toHaveBeenCalledOnce();
    expect(owner.signal.aborted).toBe(true);
  });

  type Observation = SyntheticPair["observation"];
  const observationEdits: Record<string, (value: Observation) => unknown> = {
    "changed runtime": (value) => ({
      ...value,
      markedObserved: { ...value.markedObserved, runtime: {} },
    }),
    "changed settings": (value) => ({
      ...value,
      markedObserved: { ...value.markedObserved, rowOrder: "bottom-up" },
    }),
    "crossed artifact": (value) => ({
      ...value,
      markedObserved: {
        ...value.markedObserved,
        pdf: value.request.background.pdf,
      },
    }),
    "partial observations": (value) => ({ ...value, markedObserved: null }),
    "aliased buffers": (value) => ({
      ...value,
      markedRgba: value.backgroundRgba,
    }),
    "resizable buffers": (value) => {
      const length = value.markedRgba.byteLength;
      const resized: ArrayBuffer = Reflect.construct(ArrayBuffer, [
        length,
        { maxByteLength: length + 1 },
      ]);
      return { ...value, markedRgba: resized };
    },
    "detached buffers": (value) => {
      structuredClone(value.markedRgba, { transfer: [value.markedRgba] });
      return value;
    },
  };

  it.each(Object.entries(observationEdits))(
    "rejects %s",
    async (_name, edit) => {
      const { checked, owner } = await checkedPreview();
      let handedBackground: Uint8Array | undefined;
      const render = vi.fn(async (request: SigningMarkRenderRequest) => {
        const pair = syntheticPair(request);
        handedBackground = pair.background;
        return edit(pair.observation);
      });
      expect(await checkSigningMarkPixels(checked, options(render))).toEqual({
        success: false,
        code: "render_mismatch",
      });
      expect(render).toHaveBeenCalledOnce();
      expect(handedBackground?.every((byte) => byte === 0)).toBe(true);
      expect(owner.signal.aborted).toBe(true);
    },
  );

  it("rejects and clears an aliased response snapshot", async () => {
    const { checked, owner } = await checkedPreview("parallel", 2);
    let handedBackground: Uint8Array | undefined;
    let listed = false;
    const getOwnPropertyDescriptor = vi.fn(
      (target: Observation, key: PropertyKey) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (listed && key === "markedRgba") {
          return { ...descriptor, value: target.backgroundRgba };
        }
        return descriptor;
      },
    );
    const render = vi.fn(async (request: SigningMarkRenderRequest) => {
      const pair = syntheticPair(request);
      handedBackground = pair.background;
      return new Proxy(pair.observation, {
        ownKeys(target) {
          listed = true;
          return Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor,
      });
    });
    const run = options(render);
    const result = await checkSigningMarkPixels(checked, run);
    expect(result).toEqual({ success: false, code: "render_mismatch" });
    expect(render).toHaveBeenCalledOnce();
    const readKeys = getOwnPropertyDescriptor.mock.calls.map(([, key]) => key);
    for (const pixelKey of ["backgroundRgba", "markedRgba"]) {
      expect(readKeys.filter((key) => key === pixelKey)).toHaveLength(1);
    }
    assert(handedBackground);
    expect(handedBackground.byteLength).toBeGreaterThan(0);
    expect(handedBackground.every((byte) => byte === 0)).toBe(true);
    expect(readCheckedSigningMarkPixels(result, run.runtime)).toBeUndefined();
    expect(owner.signal.aborted).toBe(true);
  });

  it("clears the other buffer when a descriptor throws", async () => {
    const { checked, owner } = await checkedPreview();
    let handedMarked: Uint8Array | undefined;
    const render = vi.fn(async (request: SigningMarkRenderRequest) => {
      const pair = syntheticPair(request);
      handedMarked = pair.marked;
      return new Proxy(pair.observation, {
        getOwnPropertyDescriptor(target, key) {
          if (key === "backgroundRgba") throw new Error("Unreadable buffer.");
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      });
    });
    expect(await checkSigningMarkPixels(checked, options(render))).toEqual({
      success: false,
      code: "render_mismatch",
    });
    expect(render).toHaveBeenCalledOnce();
    assert(handedMarked);
    expect(handedMarked.byteLength).toBeGreaterThan(0);
    expect(handedMarked.every((byte) => byte === 0)).toBe(true);
    expect(owner.signal.aborted).toBe(true);
  });

  it("rejects a repeated earlier result after a valid first page", async () => {
    const { checked, owner } = await checkedPreview();
    let earlier: Observation | undefined;
    const render = vi.fn(async (request: SigningMarkRenderRequest) => {
      earlier ??= syntheticPair(request).observation;
      return earlier;
    });
    const run = options(render);
    const result = await checkSigningMarkPixels(checked, run);
    expect(result).toEqual({ success: false, code: "render_mismatch" });
    expect(render).toHaveBeenCalledTimes(2);
    expect(readCheckedSigningMarkPixels(result, run.runtime)).toBeUndefined();
    expect(owner.signal.aborted).toBe(true);
  });

  it.each([
    { ...pixelBudget, remainingSetPages: 1 },
    { ...pixelBudget, remainingSetPixels: pixelBudget.remainingSetPixels - 1 },
    { ...pixelBudget, remainingWorkingBytes: 1024 },
  ])("rejects insufficient remaining work before dispatch", async (budget) => {
    const { checked, owner } = await checkedPreview();
    const render = vi.fn();
    expect(
      await checkSigningMarkPixels(checked, options(render, budget)),
    ).toEqual({ success: false, code: "processing_limit" });
    expect(render).not.toHaveBeenCalled();
    expect(owner.signal.aborted).toBe(true);
  });

  it("clears late pixels and drops evidence after a draft edit", async () => {
    const { checked, source, owner } = await checkedPreview();
    let late: SyntheticPair | undefined;
    const render = vi.fn(
      async (request: SigningMarkRenderRequest, signal: AbortSignal) => {
        const pair = syntheticPair(request);
        if (request.pageNumber === 2) {
          late = pair;
          source.revoke();
          expect(signal.aborted).toBe(true);
        }
        return pair.observation;
      },
    );
    const run = options(render);
    const result = await checkSigningMarkPixels(checked, run);
    expect(result).toEqual({ success: false, code: "processing_unavailable" });
    expect(render).toHaveBeenCalledTimes(2);
    expect(late?.marked.every((byte) => byte === 0)).toBe(true);
    expect(readCheckedSigningMarkPixels(result, run.runtime)).toBeUndefined();
    expect(owner.signal.aborted).toBe(true);
  });

  it("ends an in-flight render on the slot deadline", async () => {
    const { checked, owner } = await checkedPreview();
    const render = vi.fn(
      async (_request: SigningMarkRenderRequest, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        }),
    );
    const run = { ...options(render), deadline: performance.now() + 250 };
    expect(await checkSigningMarkPixels(checked, run)).toEqual({
      success: false,
      code: "processing_unavailable",
    });
    expect(render).toHaveBeenCalledOnce();
    expect(owner.signal.aborted).toBe(true);
  });

  it("withdraws complete evidence under a different runtime", async () => {
    const { checked, owner } = await checkedPreview();
    const run = options(async (request) => syntheticPair(request).observation);
    const result = await checkSigningMarkPixels(checked, run);
    assert(result.success);
    expect(
      readCheckedSigningMarkPixels(result, Object.freeze({})),
    ).toBeUndefined();
    expect(readCheckedSigningMarkPixels(result, run.runtime)).toBeUndefined();
    expect(owner.signal.aborted).toBe(true);
  });
});
