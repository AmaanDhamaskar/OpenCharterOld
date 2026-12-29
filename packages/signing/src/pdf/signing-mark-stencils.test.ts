// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { OpenPdfRaster } from "./normalized-background.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import { pdfGeometryPixelsPerSet } from "./page-geometry.ts";
import {
  checkSigningFieldClearance,
  readSigningFieldClearance,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import {
  freezeDrawingReview,
  observeNodeAbortSlot,
} from "./signing-mark-drawing.fixture.ts";
import { createSigningMarkDrawingJob } from "./signing-mark-drawing.ts";
import {
  buildSigningMarkStencils,
  preflightSigningMarkLayout,
} from "./signing-mark-stencils.ts";
import { admitPdfSourceSet } from "./source-admission.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");

type PixelEdit = (bytes: Uint8Array, page: number, width: number) => void;
type Review = ReturnType<typeof inspectorControlSet>["review"];
type PrepareReview = (review: Review) => void;

function makeRaster(edit?: PixelEdit): OpenPdfRaster {
  return async (source) => {
    let index = 0;
    return async () => {
      const page = source.geometry.pages[index++];
      if (!page) return undefined;
      const observed = {
        ...page,
        documentId: source.documentId,
        documentVersionId: source.documentVersionId,
        pageNumber: index,
        format: "rgb8" as const,
        byteLength: page.pixels * 3,
      };
      return {
        observed,
        async rasterize(length) {
          const rgb = new Uint8Array(length).fill(255);
          edit?.(rgb, observed.pageNumber, page.pixelWidth);
          return { observed, rgb };
        },
      };
    };
  };
}

const raster = makeRaster();

function id(index: number) {
  return `ad940000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

async function fixture(
  routing: "serial" | "parallel",
  edit?: (fields: EnvelopePlan["fields"]) => void,
  signal?: AbortSignal,
  openRaster = raster,
  prepareReview?: PrepareReview,
) {
  const { projection, review, sources } = inspectorControlSet({
    mode: "sealed",
  });
  const { plan } = review;
  const recipientId = plan.recipients[0].id;
  const other = id(90);
  plan.recipients.push({ id: other, role: "signer" });
  review.grants.push(
    ...review.grants.map((grant) => ({ ...grant, recipientId: other })),
  );
  if (routing === "serial") {
    projection.mode = review.mode = "standard";
    plan.routing = { kind: "serial", recipientIds: [other, recipientId] };
    review.grants = review.grants.filter(
      (grant) =>
        grant.recipientId !== other ||
        grant.documentId === plan.documents[0].id,
    );
  }
  function field(
    number: number,
    kind: EnvelopePlan["fields"][number]["kind"],
    documentIndex: number,
    page: number,
    rect: EnvelopePlan["fields"][number]["rect"],
    signer = recipientId,
  ) {
    return {
      id: id(number),
      kind,
      documentId: plan.documents[documentIndex].id,
      page,
      rect,
      recipientId: signer,
    };
  }
  plan.fields = [
    field(30, "signature", 0, 1, { x: 0, y: 0, width: 921, height: 533 }),
    field(
      31,
      "signature",
      0,
      1,
      { x: 921, y: 0, width: 1_000, height: 533 },
      other,
    ),
    field(32, "checkbox", 1, 1, { x: 0, y: 0, width: 8_000, height: 8_000 }),
    field(33, "date", 0, 2, { x: 0, y: 0, width: 1_713, height: 525 }),
    field(34, "text", 0, 1, { x: 0, y: 600, width: 1_100, height: 600 }),
    field(35, "initials", 0, 2, {
      x: 2_000,
      y: 5_000,
      width: 1_000,
      height: 600,
    }),
    field(36, "checkbox", 0, 1, { x: 3_000, y: 0, width: 1_000, height: 600 }),
  ];
  edit?.(plan.fields);
  prepareReview?.(review);

  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  const reviewScope = {
    companyId: id(100),
    envelopeId: id(101),
    reviewRevisionId: id(102),
  };
  const normalized = await freezeNormalizedPdfSet(
    writer,
    { sourceSet, review, reviewScope, signal },
    openRaster,
  );
  const assignment = { ...reviewScope, recipientId };
  const entries = [
    { fieldId: id(36), kind: "checkbox", value: true },
    { fieldId: id(35), kind: "initials", value: "EE" },
    { fieldId: id(34), kind: "text", value: " A " },
    { fieldId: id(33), kind: "date", value: "2032-02-29" },
    { fieldId: id(32), kind: "checkbox", value: false },
    { fieldId: id(30), kind: "signature", value: "Éva" },
  ];
  const draft = { ...assignment, entries };
  return {
    normalized,
    sourceSet,
    review,
    reviewScope,
    assignment,
    draft,
    other,
  };
}

// Independent vectors from the pinned top-down BDF rows and the T86 box
// pixel coordinates. Each complete vector includes its row-end pad bits.
const masks = {
  sign: [
    "AYAAAAADAAAAAAYAAAAAAAAAAAAf4AAAADAAAAAAYAAAAABgAAAAAGADAw/gYAMD",
    "ADBgAwMAGH+DAwAYYAMDB/hgAwMMGGABhhgYYAGGGBhgAMwYGDAAeAwYH+AwB/gA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  ].join(""),
  other: "AAAAAAAAAAB/gGDAYGBgYGBgYGBgwH+AYMBgYGBgYGBgYGDAf4AAAAAAAAAAAAAA",
  date: [
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAfgPwH4D8AAA/AfgAAH4D8ADDBhgwwYYAAGGDD",
    "AAAwwYYAYGMDGBjAwAAwMYGAAGBjAwAAYwMAGADAADAwAYAAAGMDAABjBwAYAMAA",
    "MHABgAAAYwMAAGMPADAAwAAw8AGAAABjAwAAwxsD4AGAADGwAwAAAMMDAAGDMwAw",
    "AwAAMzAGAAABgYMAAwNjABgGA/w2MAwH+AMA/wAGA8MAGAwAADwwGAAABgADAAwD",
    "gwAYGAAAODAwAAAMAAMAGAMDABgwAAAwMGAAABgAAwAwAwMYGGAAADAwwAAAMAAD",
    "AGBhhgwwwMAAGGGBgABgYwYAf+D8B+D/wAAPwf+AAH/h/AAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  ].join(""),
  text: [
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAPwAAAABhgAAAAMDAAAAAwMAAAADAwAAAAMD",
    "AAAAAwMAAAAD/wAAAAMDAAAAAwMAAAADAwAAAAMDAAAAAwMAAAADAwAAAAMDAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  ].join(""),
  initials: [
    "AAAAAAAAAAAAAAAAAAAAAB/g/wAwAYAAYAMAAGADAABgAwAAYAMAAGADAAB/g/wA",
    "YAMAAGADAABgAwAAYAMAAGADAAAwAYAAH+D/AAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  ].join(""),
  false: [
    "////////wAADwAADwAADwAADwAADwAADwAADwAADwAADwAADwAADwAADwAADwAAD",
    "wAADwAADwAADwAADwAADwAAD////////",
  ].join(""),
  true: [
    "////////wAADwAADwABzwADzwAHzwAPjwAfDzg+Dzx8Dz74Dx/wDw/gDwfADwOAD",
    "wAADwAADwAADwAADwAADwAAD////////",
  ].join(""),
};

function maskBase64({ bytes }: { bytes: Uint8Array }) {
  return Buffer.from(bytes).toString("base64");
}

describe("exact private signing mark stencils", () => {
  it.each(["serial", "parallel"] as const)(
    "packs literal vectors in reviewed order with %s routing",
    async (routing) => {
      const request = await fixture(routing);
      const { normalized, review, reviewScope } = request;
      expect(preflightSigningMarkLayout(normalized, review)).toEqual({
        success: true,
      });

      const accepted = validateFieldSubmission(
        { ...reviewScope, plan: review.plan },
        request.assignment,
        request.draft,
      );
      assert(accepted.success);
      const result = buildSigningMarkStencils({
        ...request,
        draft: accepted.draft,
        maxMaskBytes: 888,
      });
      assert(result.success);
      expect(result.profile).toBe("static-mark-v1");
      expect(
        result.stencils.map(({ fieldId, reviewedOrdinal }) => [
          fieldId,
          reviewedOrdinal,
        ]),
      ).toEqual([0, 2, 3, 4, 5, 6].map((index) => [id(30 + index), index]));
      // The first normalized page was cropped and rotated. Its physical height
      // is 300.500001 points, even though the raster height is 602 pixels.
      expect(
        result.stencils.map((stencil) => [
          stencil.documentIndex,
          stencil.page,
          stencil.x,
          stencil.y,
          stencil.width,
          stencil.height,
          stencil.rowBytes,
          stencil.pdfMatrix,
        ]),
      ).toEqual([
        [0, 1, 4, 4, 38, 24, 5, ["19", "0", "0", "12", "2", "286.500001"]],
        [1, 1, 4, 4, 24, 24, 3, ["12", "0", "0", "12", "2", "6"]],
        [0, 2, 4, 4, 129, 24, 17, ["64.5", "0", "0", "12", "2", "291"]],
        [0, 1, 4, 41, 38, 24, 5, ["19", "0", "0", "12", "2", "268.000001"]],
        [0, 2, 165, 309, 25, 24, 4, ["12.5", "0", "0", "12", "82.5", "138.5"]],
        [0, 1, 154, 4, 24, 24, 3, ["12", "0", "0", "12", "77", "286.500001"]],
      ]);
      expect(result.stencils.map(maskBase64)).toEqual([
        masks.sign,
        masks.false,
        masks.date,
        masks.text,
        masks.initials,
        masks.true,
      ]);
      const [first] = result.stencils;
      expect(first.pdfClip).toEqual({
        x: "0.0009765625",
        y: "284.5009765625",
        width: "22.998046875",
        height: "15.9990234375",
      });
      for (const stencil of result.stencils) {
        const doc = normalized.documents[stencil.documentIndex];
        expect(stencil.documentId).toBe(doc.documentId);
        expect(stencil.documentVersionId).toBe(doc.documentVersionId);
        expect(stencil.pageObjectNumber).toBe(
          doc.pages[stencil.page - 1].objectNumber,
        );
        expect(stencil).not.toHaveProperty("value");
      }

      const assignment = { ...reviewScope, recipientId: request.other };
      const abutting = buildSigningMarkStencils({
        ...request,
        assignment,
        draft: {
          ...assignment,
          entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
        },
      });
      assert(abutting.success);
      expect(abutting.stencils).toHaveLength(1);
      const [second] = abutting.stencils;
      expect(second).toMatchObject({
        x: 51,
        y: 4,
        width: 12,
        reviewedOrdinal: 1,
      });
      expect(second.pdfMatrix).toEqual([
        "6",
        "0",
        "0",
        "12",
        "25.5",
        "286.500001",
      ]);
      expect(maskBase64(second)).toBe(masks.other);
      expect(first.x + first.width + 8).toBeLessThan(second.x);
    },
  );

  it("preflights another signer's field", async () => {
    const request = await fixture("parallel", (fields) => {
      fields[1].rect.width = 250;
    });
    const failure = { success: false, code: "mark_does_not_fit" };
    expect(
      preflightSigningMarkLayout(request.normalized, request.review),
    ).toEqual(failure);
    expect(buildSigningMarkStencils(request)).toEqual(failure);
  });

  it("preflights date and checkbox minima", async () => {
    for (const index of [2, 3]) {
      const request = await fixture("parallel", (fields) => {
        fields[index].rect.width -= 5;
      });
      expect(
        preflightSigningMarkLayout(request.normalized, request.review),
      ).toEqual({
        success: false,
        code: "mark_does_not_fit",
      });
    }
  });

  it("rejects unsupported scalars, poor fit and byte overflow", async () => {
    const request = await fixture("parallel");
    const edited = (value: string) => ({
      ...request.draft,
      entries: request.draft.entries.map((entry) =>
        entry.kind === "signature" ? { ...entry, value } : entry,
      ),
    });
    for (const value of ["E\u0301va", "🙂", "“A”", "A\u00a0B"]) {
      expect(
        buildSigningMarkStencils({ ...request, draft: edited(value) }),
      ).toEqual({
        success: false,
        code: "unsupported_glyph",
      });
    }
    for (const value of ["Éva ", "A".repeat(128)]) {
      expect(
        buildSigningMarkStencils({ ...request, draft: edited(value) }),
      ).toEqual({
        success: false,
        code: "mark_does_not_fit",
      });
    }
    for (const maxMaskBytes of [887, Number.NaN, -1, 888.5]) {
      expect(buildSigningMarkStencils({ ...request, maxMaskBytes })).toEqual({
        success: false,
        code: "processing_limit",
      });
    }
  });

  it("requires the exact review, assignment and draft", async () => {
    const request = await fixture("parallel");
    const { review, normalized, assignment, draft } = request;
    const mismatch = { success: false, code: "review_mismatch" };
    expect(
      buildSigningMarkStencils({ ...request, review: structuredClone(review) }),
    ).toEqual(mismatch);
    expect(
      buildSigningMarkStencils({ ...request, normalized: { ...normalized } }),
    ).toEqual(mismatch);
    expect(
      buildSigningMarkStencils({
        ...request,
        assignment: { ...assignment, reviewRevisionId: id(104) },
      }),
    ).toEqual({ success: false, code: "invalid_assignment" });
    expect(
      buildSigningMarkStencils({
        ...request,
        assignment: { ...assignment, recipientId: request.other },
      }),
    ).toEqual({ success: false, code: "scope_mismatch" });
    const entries = draft.entries.slice(1);
    expect(
      buildSigningMarkStencils({ ...request, draft: { ...draft, entries } }),
    ).toEqual({
      success: false,
      code: "missing_field",
    });
    expect(
      buildSigningMarkStencils({
        ...request,
        draft: { ...draft, entries: [...entries, entries[0]] },
      }),
    ).toEqual({ success: false, code: "duplicate_field" });
    expect(
      buildSigningMarkStencils({
        ...request,
        draft: {
          ...draft,
          entries: [
            ...entries,
            { fieldId: id(31), kind: "signature", value: "B" },
          ],
        },
      }),
    ).toEqual({ success: false, code: "invalid_field" });
    review.plan.fields[1].rect.y += 1;
    expect(buildSigningMarkStencils(request)).toEqual(mismatch);
  });

  it.each(["companyId", "envelopeId", "reviewRevisionId"] as const)(
    "denies a different %s even when scope, assignment and draft agree",
    async (key) => {
      const request = await fixture("parallel");
      const { sourceSet, review } = request;
      const reviewScope = { ...request.reviewScope, [key]: id(103) };
      const assignment = { ...request.assignment, ...reviewScope };
      const draft = { ...request.draft, ...reviewScope };
      const substitution = { ...request, reviewScope, assignment, draft };
      const normalized = await freezeNormalizedPdfSet(
        writer,
        { sourceSet, review, reviewScope },
        raster,
      );

      const allowed = buildSigningMarkStencils({ ...substitution, normalized });
      expect(allowed.success).toBe(true);
      expect(buildSigningMarkStencils(substitution)).toEqual({
        success: false,
        code: "invalid_assignment",
      });
    },
  );

  it("captures the review scope before yielding", async () => {
    const request = await fixture("parallel");
    const { sourceSet, review } = request;
    const reviewScope = { ...request.reviewScope };
    const pending = freezeNormalizedPdfSet(
      writer,
      { sourceSet, review, reviewScope },
      raster,
    );
    reviewScope.reviewRevisionId = id(103);
    const normalized = await pending;

    const allowed = buildSigningMarkStencils({ ...request, normalized });
    expect(allowed.success).toBe(true);
    expect(
      buildSigningMarkStencils({
        ...request,
        normalized,
        assignment: { ...request.assignment, ...reviewScope },
        draft: { ...request.draft, ...reviewScope },
      }),
    ).toEqual({ success: false, code: "invalid_assignment" });
  });

  it("allows geometry alone when scope is absent", async () => {
    const request = await fixture("parallel");
    const { sourceSet, review } = request;
    const normalized = await freezeNormalizedPdfSet(
      writer,
      { sourceSet, review },
      raster,
    );

    expect(preflightSigningMarkLayout(normalized, review)).toEqual({
      success: true,
    });
    expect(buildSigningMarkStencils({ ...request, normalized })).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });

  it("uses current values and owns each stencil buffer", async () => {
    const request = await fixture("parallel");
    const result = buildSigningMarkStencils(request);
    assert(result.success);
    const [first, second] = result.stencils;
    expect(first.bytes.buffer).not.toBe(second.bytes.buffer);
    const previous = new Uint8Array(first.bytes);
    first.bytes.fill(0xff);

    const entry = request.draft.entries.find(
      ({ kind }) => kind === "signature",
    );
    assert(entry);
    entry.value = "Évb";
    const changed = buildSigningMarkStencils(request);
    assert(changed.success);
    expect(changed.stencils[0].bytes).not.toEqual(previous);
    entry.value = "Éva";
    const restored = buildSigningMarkStencils(request);
    assert(restored.success);
    expect(restored.stencils[0].bytes).toEqual(previous);
    expect(restored.stencils[0].bytes.buffer).not.toBe(first.bytes.buffer);
    expect(maskBase64(second)).toBe(masks.false);
  });

  it("discards the projection on either job's cancellation", async () => {
    const normalization = new AbortController();
    const request = await fixture("parallel", undefined, normalization.signal);
    const markJob = new AbortController();
    const draft = new Proxy(request.draft, {
      getOwnPropertyDescriptor(target, key) {
        markJob.abort();
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const failure = { success: false, code: "processing_unavailable" };
    expect(
      buildSigningMarkStencils({ ...request, draft, signal: markJob.signal }),
    ).toEqual(failure);
    expect(
      buildSigningMarkStencils({ ...request, signal: markJob.signal }),
    ).toEqual(failure);
    expect(
      preflightSigningMarkLayout(
        request.normalized,
        request.review,
        markJob.signal,
      ),
    ).toEqual(failure);
    normalization.abort();
    expect(buildSigningMarkStencils(request)).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });
});

const clearanceBudget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetPixels: pdfGeometryPixelsPerSet,
};

type RenderRequest = Parameters<RenderUnmarkedSigningPage>[0];

function whiteRender(request: RenderRequest) {
  const { width, height } = request.page;
  return {
    request,
    observed: { ...request.page },
    rgba: new Uint8Array(4 * width * height).fill(255),
  };
}

async function clearanceFixture(edit?: PixelEdit) {
  const controller = new AbortController();
  const { signal } = controller;
  const { normalized, review } = await fixture(
    "parallel",
    undefined,
    signal,
    makeRaster(edit),
  );
  return { normalized, review, signal, budget: clearanceBudget, controller };
}

describe("exact private signing field clearance", () => {
  it("checks all assignments in page order with an exact remaining budget", async () => {
    const input = await clearanceFixture((rgb, page, width) => {
      // The normalized page's first two fields abut in PDF points. Their
      // fractional join leaves column 46 outside both whole-pixel rectangles.
      if (page === 1 && width === 500) rgb[3 * (12 * width + 46)] = 254;
    });
    const { normalized } = input;
    const pages = normalized.documents.flatMap(({ pages }) => pages);
    const seen: RenderRequest[] = [];
    const surfaces: Uint8Array[] = [];
    const result = await checkSigningFieldClearance(
      {
        ...input,
        budget: {
          remainingSetBytes: normalized.totalBytes,
          remainingSetPages: pages.length,
          remainingSetPixels: pages.reduce(
            (sum, page) => sum + 2 * page.pixelWidth * page.pixelHeight,
            0,
          ),
        },
      },
      async (request, signal) => {
        expect(signal).toBe(input.signal);
        const { page } = request;
        expect(page.dpi).toBe(144);
        expect(request.pdf).toBe(
          normalized.documents[page.documentSlot - 1].pdf,
        );
        const render = whiteRender(request);
        if (page.documentSlot === 1 && page.pageNumber === 1) {
          expect(page.heightMillionths).toBe(300_500_001);
          render.rgba[4 * (12 * page.width + 46)] = 254;
          // The raster has a partial last row and column outside the fields.
          render.rgba[render.rgba.length - 4] = 254;
        }
        seen.push(request);
        surfaces.push(render.rgba);
        return render;
      },
    );
    expect(result).toEqual({ success: true });
    expect(Object.isFrozen(result)).toBe(true);
    const order = seen.map(({ page }) => [page.documentSlot, page.pageNumber]);
    expect(order).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(new Set(seen.map(({ job }) => job)).size).toBe(1);
    expect(surfaces.every((surface) => !surface.some(Boolean))).toBe(true);
    const repeated = await checkSigningFieldClearance(
      input,
      async () => undefined,
    );
    expect(repeated).toEqual({ success: false, code: "review_mismatch" });
  });

  const edges = [
    ["left", [161, 322], [160, 322]],
    ["right", [239, 322], [240, 322]],
    ["top", [190, 305], [190, 304]],
    ["bottom", [190, 340], [190, 341]],
  ] as const;

  it.each(edges)(
    "checks the exact %s boundary in both RGB and RGBA",
    async (_side, inside, outside) => {
      // Independent T85 vector for the initials on page 2: [161, 305, 240, 341).
      for (const [x, y] of [inside, outside]) {
        const reference = await clearanceFixture((bytes, page, width) => {
          if (page === 2) bytes[3 * (y * width + x)] = 254;
        });
        const render = await clearanceFixture();
        const expected =
          x === inside[0] && y === inside[1]
            ? { success: false, code: "background_not_white" }
            : { success: true };

        let calls = 0;
        expect(
          await checkSigningFieldClearance(reference, async (request) => {
            calls++;
            return whiteRender(request);
          }),
        ).toEqual(expected);
        expect(calls).toBe(expected.success ? 3 : 1);

        expect(
          await checkSigningFieldClearance(render, async (request) => {
            const result = whiteRender(request);
            if (request.page.pageNumber === 2) {
              result.rgba[4 * (y * request.page.width + x) + 2] = 254;
            }
            return result;
          }),
        ).toEqual(expected);
      }
    },
  );

  it.each([
    ["another signer's signature", 50, 10],
    ["optional text away from nominal ink", 48, 70],
  ] as const)("rejects a colored pixel under %s", async (_field, x, y) => {
    const input = await clearanceFixture();
    expect(
      await checkSigningFieldClearance(input, async (request) => {
        const result = whiteRender(request);
        result.rgba[4 * (y * request.page.width + x) + 1] = 190;
        return result;
      }),
    ).toEqual({ success: false, code: "background_not_white" });
  });

  it.each([
    "missing",
    "changed page",
    "wrong dimensions",
    "extra",
    "duplicate",
    "detached",
    "alpha",
  ] as const)(
    "rejects a %s render observation after a valid page",
    async (fault) => {
      const input = await clearanceFixture();
      let earlier: RenderRequest | undefined;
      let calls = 0;
      const render: RenderUnmarkedSigningPage = async (request) => {
        calls++;
        const rendered = whiteRender(request);
        if (!earlier) {
          earlier = request;
          return rendered;
        }
        switch (fault) {
          case "missing":
            return undefined;
          case "changed page":
            rendered.observed.pageObjectNumber = 3;
            break;
          case "wrong dimensions":
            rendered.observed.width += 1;
            break;
          case "extra":
            return [rendered, rendered];
          case "duplicate":
            rendered.request = earlier;
            break;
          case "detached":
            rendered.observed = new Proxy(rendered.observed, {
              ownKeys(page) {
                const { buffer } = rendered.rgba;
                const moved = structuredClone(buffer, { transfer: [buffer] });
                new Uint8Array(moved).fill(0);
                return Reflect.ownKeys(page);
              },
            });
            break;
          case "alpha":
            rendered.rgba[rendered.rgba.length - 1] = 254;
            break;
        }
        return rendered;
      };
      const result = await checkSigningFieldClearance(input, render);
      expect(result).toEqual({ success: false, code: "render_mismatch" });
      expect(calls).toBe(2);
    },
  );

  it("rejects a different job, unbound input, and exhausted budgets before render", async () => {
    const input = await clearanceFixture();
    let calls = 0;
    const render: RenderUnmarkedSigningPage = async (request) => {
      calls++;
      return whiteRender(request);
    };
    for (const invalid of [
      { ...input, signal: new AbortController().signal },
      { ...input, normalized: { ...input.normalized } },
      { ...input, review: structuredClone(input.review) },
    ]) {
      expect(await checkSigningFieldClearance(invalid, render)).toEqual({
        success: false,
        code: "review_mismatch",
      });
    }
    for (const key of Object.keys(clearanceBudget)) {
      expect(
        await checkSigningFieldClearance(
          { ...input, budget: { ...input.budget, [key]: 0 } },
          render,
        ),
      ).toEqual({ success: false, code: "processing_limit" });
    }
    expect(calls).toBe(0);
  });

  it.each(["abort", "edit"] as const)(
    "discards all evidence when the job receives an %s during render",
    async (fault) => {
      const input = await clearanceFixture();
      let calls = 0;
      const render: RenderUnmarkedSigningPage = async (request) => {
        calls++;
        await Promise.resolve();
        if (calls === 3) {
          if (fault === "abort") input.controller.abort();
          else input.review.plan.fields[0].rect.width -= 1;
        }
        return whiteRender(request);
      };
      const result = await checkSigningFieldClearance(input, render);
      expect(calls).toBe(3);
      expect(result).toEqual({
        success: false,
        code: fault === "abort" ? "processing_unavailable" : "review_mismatch",
      });
    },
  );
});

function drawingDraft(
  request: Pick<Awaited<ReturnType<typeof fixture>>, "review" | "reviewScope">,
  assignment: Parameters<typeof validateFieldSubmission>[1],
  draft: unknown,
) {
  const { review, reviewScope } = request;
  const result = validateFieldSubmission(
    { ...reviewScope, plan: review.plan },
    assignment,
    draft,
  );
  assert(result.success);
  return result.draft;
}

async function drawingFixture(
  routing: "serial" | "parallel" = "parallel",
  edit?: Parameters<typeof fixture>[1],
  prepareReview: PrepareReview = freezeDrawingReview,
  cancellation = createPdfDrawingCancellation(),
) {
  const { signal } = cancellation;
  const request = await fixture(routing, edit, signal, raster, prepareReview);
  const clearance = {
    budget: clearanceBudget,
    render: async (request: RenderRequest) => whiteRender(request),
  };
  const assignment = Object.freeze(request.assignment);
  const draft = drawingDraft(request, assignment, request.draft);
  return { ...request, assignment, draft, signal, clearance, cancellation };
}

async function revocableDrawingFixture() {
  const probe: { revoke?: () => void } = {};
  const request = await drawingFixture("parallel", undefined, (review) => {
    const { proxy, revoke } = Proxy.revocable(review.plan.fields[0], {});
    review.plan.fields[0] = proxy;
    probe.revoke = revoke;
    freezeDrawingReview(review);
  });
  assert(probe.revoke);
  return { ...request, revokeReview: probe.revoke };
}

type TestDrawingBinding = Parameters<typeof createSigningMarkDrawingJob>[0];
type TestDrawingJob = Extract<
  ReturnType<typeof createSigningMarkDrawingJob>,
  { success: true }
>;

function drawingBinding({
  normalized,
  review,
  assignment,
  draft,
  signal,
}: TestDrawingBinding) {
  return Object.freeze({ normalized, review, assignment, draft, signal });
}

async function buildDrawing(
  input: TestDrawingBinding & Parameters<TestDrawingJob["build"]>[0],
) {
  const job = createSigningMarkDrawingJob(drawingBinding(input));
  if (!job.success) return job;
  const result = await job.build(input);
  return result.success ? { ...result, discard: job.invalidate } : result;
}

function editedDrawingDraft(
  request: Awaited<ReturnType<typeof drawingFixture>>,
) {
  return drawingDraft(request, request.assignment, {
    ...request.draft,
    entries: request.draft.entries.map((entry) =>
      entry.fieldId === id(36) ? { ...entry, value: false } : entry,
    ),
  });
}

const expectedPageOne =
  "q\n0.0009765625 284.5009765625 22.998046875 15.9990234375 re W n\n" +
  "0 g\n19 0 0 12 2 286.500001 cm\n/M0 Do\nQ\n" +
  "q\n0.0009765625 264.5009765625 26.998046875 17.4990234375 re W n\n" +
  "0 g\n19 0 0 12 2 268.000001 cm\n/M4 Do\nQ\n" +
  "q\n75.0009765625 282.5009765625 24.498046875 17.9990234375 re W n\n" +
  "0 g\n12 0 0 12 77 286.500001 cm\n/M6 Do\nQ\n";
const expectedPageTwo =
  "q\n0.0009765625 289.0009765625 68.498046875 15.998046875 re W n\n" +
  "0 g\n64.5 0 0 12 2 291 cm\n/M3 Do\nQ\n" +
  "q\n80.5009765625 134.5009765625 39.498046875 17.998046875 re W n\n" +
  "0 g\n12.5 0 0 12 82.5 138.5 cm\n/M5 Do\nQ\n";
const expectedOtherDocument =
  "q\n0.0009765625 4.0009765625 15.998046875 15.998046875 re W n\n" +
  "0 g\n12 0 0 12 2 6 cm\n/M2 Do\nQ\n";

const exactDrawingBudget = {
  remainingMaskBytes: 888,
  remainingObjects: 9,
  remainingOperators: 48,
  remainingStreamBytes:
    888 +
    expectedPageOne.length +
    expectedPageTwo.length +
    expectedOtherDocument.length,
};

describe("exact private signing mark drawing", () => {
  it("projects all five kinds as exact stencil dictionaries and operations", async () => {
    const request = await drawingFixture();
    const source = request.normalized.documents[0].pdf;
    const sourceBefore = await source.arrayBuffer();
    const result = await buildDrawing({
      ...request,
      budget: exactDrawingBudget,
    });
    assert(result.success);
    const drawing = result.read();
    assert(drawing);
    expect(drawing.profile).toBe("static-mark-v1");
    expect(
      drawing.documents.map(
        ({ documentSlot, documentId, documentVersionId }) => [
          documentSlot,
          documentId,
          documentVersionId,
        ],
      ),
    ).toEqual([
      [1, id(0), id(10)],
      [2, id(1), id(11)],
    ]);
    const pages = drawing.documents.flatMap(({ pages }) => pages);
    expect(pages.map(({ operations }) => operations)).toEqual([
      expectedPageOne,
      expectedPageTwo,
      expectedOtherDocument,
    ]);
    expect(pages.map(({ pageNumber }) => pageNumber)).toEqual([1, 2, 1]);
    expect(pages.map(({ pageObjectNumber }) => pageObjectNumber)).toEqual(
      request.normalized.documents.flatMap(({ pages }) =>
        pages.map(({ objectNumber }) => objectNumber),
      ),
    );
    expect(pages.map(({ masks }) => masks.map(({ name }) => name))).toEqual([
      ["/M0", "/M4", "/M6"],
      ["/M3", "/M5"],
      ["/M2"],
    ]);
    const projected = pages.flatMap(({ masks }) => masks);
    const vectors = [
      [0, 38, 120, masks.sign],
      [4, 38, 120, masks.text],
      [6, 24, 72, masks.true],
      [3, 129, 408, masks.date],
      [5, 25, 96, masks.initials],
      [2, 24, 72, masks.false],
    ] as const;
    for (const [index, vector] of vectors.entries()) {
      const [ordinal, width, length, expected] = vector;
      const mask = projected[index];
      expect(Object.keys(mask)).toEqual([
        "reviewedOrdinal",
        "fieldId",
        "name",
        "dictionary",
        "bytes",
      ]);
      expect(mask.reviewedOrdinal).toBe(ordinal);
      expect(mask.fieldId).toBe(id(30 + ordinal));
      expect(mask.dictionary).toEqual({
        Type: "/XObject",
        Subtype: "/Image",
        ImageMask: true,
        BitsPerComponent: 1,
        Decode: [1, 0],
        Interpolate: false,
        Width: width,
        Height: 24,
        Length: length,
      });
      expect(maskBase64(mask)).toBe(expected);
    }

    // Even if a writer transfers a mask, teardown clears the remaining bytes.
    const transferred = structuredClone(projected[0].bytes, {
      transfer: [projected[0].bytes.buffer],
    });
    expect(maskBase64({ bytes: transferred })).toBe(masks.sign);
    transferred.fill(0);
    expect(result.read()).toBeUndefined();
    result.discard();
    expect(projected[1].bytes.every((byte) => byte === 0)).toBe(true);
    expect(await source.arrayBuffer()).toEqual(sourceBefore);

    expect(await buildDrawing({ ...request, clearance: undefined })).toEqual({
      success: false,
      code: "processing_unavailable",
    });
  });

  it.each(["parallel", "serial"] as const)(
    "projects only the current signer's granted pages with %s routing",
    async (routing) => {
      const request = await drawingFixture(routing);
      const assignment = Object.freeze({
        ...request.reviewScope,
        recipientId: request.other,
      });
      const draft = drawingDraft(request, assignment, {
        ...assignment,
        entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
      });
      const result = await buildDrawing({
        ...request,
        assignment,
        draft,
      });
      assert(result.success);
      const drawing = result.read();
      assert(drawing);
      const documents = drawing.documents;
      expect(documents.map(({ documentSlot }) => documentSlot)).toEqual(
        routing === "serial" ? [1] : [1, 2],
      );
      const first = documents[0].pages[0];
      expect(first.operations).toBe(
        "q\n23.5009765625 284.5009765625 24.498046875 15.9990234375 re W n\n" +
          "0 g\n6 0 0 12 25.5 286.500001 cm\n/M1 Do\nQ\n",
      );
      expect(first.masks.map(maskBase64)).toEqual([masks.other]);
      for (const page of [
        ...documents[0].pages.slice(1),
        ...(documents[1]?.pages ?? []),
      ]) {
        expect(page.operations).toBe("");
        expect(page.masks).toEqual([]);
      }
      result.discard();
    },
  );

  it("clips strictly within exactly touching whole-pixel rectangles", async () => {
    function touch(fields: EnvelopePlan["fields"]) {
      fields[1].page = 2;
      fields[1].rect = { x: 0, y: 1_000, width: 1_000, height: 1_000 };
      fields[3].rect.height = 1_000;
    }
    const main = await buildDrawing(await drawingFixture("parallel", touch));
    assert(main.success);
    expect(main.read()?.documents[0].pages[1].operations).toContain(
      "0.0009765625 274.5009765625 68.498046875 30.498046875 re W n\n",
    );
    main.discard();

    const request = await drawingFixture("parallel", touch);
    const assignment = Object.freeze({
      ...request.reviewScope,
      recipientId: request.other,
    });
    const draft = drawingDraft(request, assignment, {
      ...assignment,
      entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
    });
    const other = await buildDrawing({ ...request, assignment, draft });
    assert(other.success);
    expect(other.read()?.documents[0].pages[1].operations).toBe(
      "q\n0.0009765625 244.0009765625 39.998046875 30.498046875 re W n\n" +
        "0 g\n6 0 0 12 2 260.5 cm\n/M1 Do\nQ\n",
    );
    other.discard();
  });

  it("requires complete clearance and denies crossed inputs", async () => {
    const request = await drawingFixture();
    expect(await buildDrawing({ ...request, clearance: undefined })).toEqual({
      success: false,
      code: "clearance_required",
    });

    const inked = await drawingFixture();
    const nonwhite = await buildDrawing({
      ...inked,
      clearance: {
        ...inked.clearance,
        async render(source) {
          const result = whiteRender(source);
          // The current signer has no mark in this region of the page.
          if (source.page.documentSlot === 1 && source.page.pageNumber === 1) {
            result.rgba[4 * (10 * source.page.width + 50)] = 254;
          }
          return result;
        },
      },
    });
    expect(nonwhite).toEqual({ success: false, code: "background_not_white" });
    expect(await buildDrawing({ ...inked, clearance: undefined })).toEqual({
      success: false,
      code: "processing_unavailable",
    });

    const good = await drawingFixture();
    const other = await drawingFixture();
    for (const crossed of [
      { ...good, normalized: other.normalized },
      { ...good, review: structuredClone(good.review) },
      { ...good, signal: other.signal },
    ]) {
      expect(await buildDrawing(crossed)).toEqual({
        success: false,
        code: "review_mismatch",
      });
    }
    expect(
      await buildDrawing({
        ...good,
        assignment: Object.freeze({
          ...good.assignment,
          reviewRevisionId: id(104),
        }),
      }),
    ).toEqual({ success: false, code: "invalid_assignment" });
    expect(
      await buildDrawing({
        ...good,
        assignment: Object.freeze({
          ...good.assignment,
          recipientId: good.other,
        }),
      }),
    ).toEqual({ success: false, code: "scope_mismatch" });
  });

  it.each(Object.entries(exactDrawingBudget))(
    "denies a %s overflow even with complete clearance",
    async (key, value) => {
      const request = await drawingFixture();
      expect(
        await checkSigningFieldClearance(
          { ...request, budget: request.clearance.budget },
          request.clearance.render,
        ),
      ).toEqual({ success: true });
      expect(
        await buildDrawing({
          ...request,
          clearance: undefined,
          budget: { ...exactDrawingBudget, [key]: value - 1 },
        }),
      ).toEqual({ success: false, code: "processing_limit" });
    },
  );

  it.each(["cancel", "invalidate", "review"] as const)(
    "withholds later clearance pages after a first-page %s",
    async (change) => {
      const request = await revocableDrawingFixture();
      const job = createSigningMarkDrawingJob(drawingBinding(request));
      assert(job.success);
      const seen: number[][] = [];
      const observed: Uint8Array[] = [];
      const result = await job.build({
        clearance: {
          budget: request.clearance.budget,
          async render(source, signal) {
            expect(signal).not.toBe(request.signal);
            seen.push([source.page.documentSlot, source.page.pageNumber]);
            const observation = whiteRender(source);
            observed.push(observation.rgba);
            await Promise.resolve();
            if (change === "cancel") request.cancellation.revoke();
            if (change === "invalidate") job.invalidate();
            if (change === "review") request.revokeReview();
            return observation;
          },
        },
      });
      expect(seen).toEqual([[1, 1]]);
      expect(observed[0].every((byte) => byte === 0)).toBe(true);
      expect(result).toEqual({
        success: false,
        code:
          change === "review" ? "review_mismatch" : "processing_unavailable",
      });
      expect(
        readSigningFieldClearance(request, "normalized-or-sealed"),
      ).toBeUndefined();
      expect(await buildDrawing(request)).toEqual({
        success: false,
        code: "processing_unavailable",
      });
      expect(
        await checkSigningFieldClearance(
          {
            ...request,
            budget: request.clearance.budget,
            signal: createPdfDrawingCancellation().signal,
          },
          () => assert.fail("A different job reused the revoked clearance"),
        ),
      ).toEqual({ success: false, code: "review_mismatch" });
    },
  );

  it.each(["stopped propagation", "throwing dispatch"] as const)(
    "settles the first pending render on revocation with %s",
    async (fault) => {
      const request = await drawingFixture();
      const job = createSigningMarkDrawingJob(drawingBinding(request));
      assert(job.success);
      let publicDispatches = 0;
      if (fault === "stopped propagation") {
        request.signal.addEventListener("abort", (event) => {
          publicDispatches++;
          event.stopImmediatePropagation();
        });
      } else {
        Object.defineProperty(request.signal, "dispatchEvent", {
          value() {
            publicDispatches++;
            throw new Error("Synthetic dispatch failure");
          },
        });
      }

      const seen: number[][] = [];
      let renderStarted!: (bytes: Uint8Array) => void;
      const started = new Promise<Uint8Array>((resolve) => {
        renderStarted = resolve;
      });
      const pending = job.build({
        clearance: {
          budget: request.clearance.budget,
          render(source, signal) {
            seen.push([source.page.documentSlot, source.page.pageNumber]);
            const { rgba } = whiteRender(source);
            return new Promise((_, reject) => {
              signal.addEventListener(
                "abort",
                () => {
                  rgba.fill(0);
                  reject(new Error("Synthetic renderer cancellation"));
                },
                { once: true },
              );
              renderStarted(rgba);
            });
          },
        },
      });

      const rgba = await started;
      expect(rgba.some(Boolean)).toBe(true);
      job.invalidate();
      expect(await pending).toEqual({
        success: false,
        code: "processing_unavailable",
      });
      expect(publicDispatches).toBe(1);
      expect(rgba.every((byte) => byte === 0)).toBe(true);
      expect(seen).toEqual([[1, 1]]);
      expect(
        readSigningFieldClearance(request, "normalized-or-sealed"),
      ).toBeUndefined();
    },
  );

  it.each(["pixel", "padding"] as const)(
    "does not reissue a mask after a same-length %s edit in writer custody",
    async (part) => {
      const request = await drawingFixture();
      const result = await buildDrawing(request);
      assert(result.success);
      const drawing = result.read();
      assert(drawing);
      const { bytes, dictionary } = drawing.documents[0].pages[0].masks[0];
      expect(maskBase64({ bytes })).toBe(masks.sign);

      expect(dictionary.Width).toBe(38);
      const offset = part === "pixel" ? 0 : 4;
      bytes[offset] ^= part === "pixel" ? 0x80 : 0x01;
      expect(bytes.byteLength).toBe(dictionary.Length);
      expect(maskBase64({ bytes })).not.toBe(masks.sign);
      expect(result.read()).toBeUndefined();
      expect(bytes.some(Boolean)).toBe(true);

      result.discard();
      expect(bytes.every((byte) => byte === 0)).toBe(true);
      expect(result.read()).toBeUndefined();
    },
  );

  it("clears the remaining masks at teardown after detachment with a shadowed length", async () => {
    const request = await drawingFixture();
    const result = await buildDrawing(request);
    assert(result.success);
    const drawing = result.read();
    assert(drawing);
    const [first, ...remaining] = drawing.documents.flatMap(({ pages }) =>
      pages.flatMap(({ masks }) => masks),
    );
    Object.defineProperty(first.bytes, "byteLength", {
      value: first.dictionary.Length,
    });
    structuredClone(first.bytes, { transfer: [first.bytes.buffer] });
    Object.defineProperty(remaining[0].bytes, "fill", {
      value: () => assert.fail("Mask cleanup called a shadowed method"),
    });

    expect(result.read()).toBeUndefined();
    result.discard();
    for (const { bytes } of remaining) {
      expect(bytes.every((byte) => byte === 0)).toBe(true);
    }
  });

  it("rejects writable, configurable and accessor-based job bindings at creation", async () => {
    const request = await drawingFixture();
    const binding = drawingBinding(request);
    for (const key of Object.keys(binding)) {
      const descriptor = Object.getOwnPropertyDescriptor(binding, key);
      for (const replacement of [
        { ...descriptor, writable: true },
        { ...descriptor, configurable: true },
        {
          enumerable: true,
          get: () => assert.fail("Job read a binding accessor"),
        },
      ]) {
        const replacementBinding = Object.create(null, {
          ...Object.getOwnPropertyDescriptors(binding),
          [key]: replacement,
        }) as TestDrawingBinding;
        expect(createSigningMarkDrawingJob(replacementBinding)).toEqual({
          success: false,
          code: "review_mismatch",
        });
      }
    }
    for (const assignment of [
      { ...request.assignment },
      Object.freeze({
        ...request.assignment,
        get recipientId() {
          return assert.fail("Job read a signer accessor");
        },
      }),
    ]) {
      expect(
        createSigningMarkDrawingJob(drawingBinding({ ...request, assignment })),
      ).toEqual({ success: false, code: "invalid_assignment" });
    }
  });

  it("cannot switch assignment through a late draft getter", async () => {
    const request = await drawingFixture();
    let draftReads = 0;
    const input = new Proxy(drawingBinding(request), {
      get(target, key, receiver) {
        if (key === "draft") {
          draftReads++;
          Reflect.set(target, "assignment", {
            ...request.assignment,
            recipientId: request.other,
          });
        }
        return Reflect.get(target, key, receiver);
      },
    });
    const job = createSigningMarkDrawingJob(input);
    assert(job.success);
    const result = await job.build(request);
    assert(result.success);
    expect(result.read()?.documents[0].pages[0].masks.map(maskBase64)).toEqual([
      masks.sign,
      masks.text,
      masks.true,
    ]);
    expect(draftReads).toBe(0);
    expect(input.assignment).toBe(request.assignment);
    job.invalidate();
  });

  it("checks independent revocation after release callbacks and denies reentrant reads", async () => {
    const reviewProbe: { onRead?: () => void } = {};
    const request = await drawingFixture("parallel", undefined, (review) => {
      review.plan.fields[0] = new Proxy(review.plan.fields[0], {
        getOwnPropertyDescriptor(target, key) {
          if (key === "id") reviewProbe.onRead?.();
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      });
      freezeDrawingReview(review);
    });
    const job = createSigningMarkDrawingJob(drawingBinding(request));
    assert(job.success);
    const result = await job.build(request);
    assert(result.success);
    const assignment = Object.freeze({
      ...request.assignment,
      recipientId: request.other,
    });
    const draft = drawingDraft(request, assignment, {
      ...assignment,
      entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
    });
    const next = drawingBinding({ ...request, assignment, draft });
    expect(createSigningMarkDrawingJob(next)).toEqual({
      success: false,
      code: "review_mismatch",
    });

    const callback: {
      switched: boolean;
      reentrant?: ReturnType<typeof result.read>;
      replacement?: ReturnType<typeof createSigningMarkDrawingJob>;
    } = { switched: false };
    reviewProbe.onRead = () => {
      if (callback.switched) return;
      callback.switched = true;
      callback.reentrant = result.read();
      job.invalidate();
      callback.replacement = createSigningMarkDrawingJob(next);
    };
    expect(result.read()).toBeUndefined();
    expect(callback.switched).toBe(true);
    expect(callback.reentrant).toBeUndefined();
    expect(request.signal.aborted).toBe(true);
    expect(result.read()).toBeUndefined();

    expect(callback.replacement).toEqual({
      success: false,
      code: "processing_unavailable",
    });

    const current = await drawingFixture();
    const updated = await buildDrawing({ ...current, assignment, draft });
    assert(updated.success);
    const nextPage = updated.read()?.documents[0].pages[0];
    expect(nextPage?.masks.map(maskBase64)).toEqual([masks.other]);
    updated.discard();
  });

  it("rejects a mutable reviewed rectangle even after exact clearance", async () => {
    const request = await drawingFixture("parallel", undefined, (review) => {
      freezeDrawingReview(review, review.plan.fields[0].rect);
    });
    expect(
      await checkSigningFieldClearance(
        { ...request, budget: request.clearance.budget },
        request.clearance.render,
      ),
    ).toEqual({ success: true });

    expect(createSigningMarkDrawingJob(drawingBinding(request))).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });

  it("preserves a frozen original review with an uppercase GUID", async () => {
    const fieldId = id(30);
    const request = await drawingFixture("parallel", (fields) => {
      fields[0].id = fieldId.toUpperCase();
    });
    expect(request.review.plan.fields[0].id).toBe(fieldId.toUpperCase());
    expect(Object.isFrozen(request.review.plan.fields[0])).toBe(true);

    const result = await buildDrawing(request);
    assert(result.success);
    const page = result.read()?.documents[0].pages[0];
    expect(page?.operations).toBe(expectedPageOne);
    expect(page?.masks[0].fieldId).toBe(fieldId);
    assert(page);
    expect(maskBase64(page.masks[0])).toBe(masks.sign);
    result.discard();
  });

  it("keeps owned normalization, clearance and release independent of public cancellation getters", async () => {
    const cancellation = createPdfDrawingCancellation();
    let abortReads = 0;
    Object.defineProperty(cancellation.signal, "aborted", {
      get() {
        abortReads++;
        return false;
      },
    });
    let slotReads = 0;
    let handingOff = false;
    const restoreAbortSlot = observeNodeAbortSlot(cancellation.signal, () => {
      slotReads++;
      if (handingOff) {
        restoreAbortSlot();
        cancellation.revoke();
      }
    });
    try {
      const request = await drawingFixture(
        "parallel",
        undefined,
        freezeDrawingReview,
        cancellation,
      );
      const result = await buildDrawing(request);
      assert(result.success);

      handingOff = true;
      const page = result.read()?.documents[0].pages[0];
      expect(page?.operations).toBe(expectedPageOne);
      assert(page);
      expect(maskBase64(page.masks[0])).toBe(masks.sign);
      expect(abortReads).toBe(0);
      expect(slotReads).toBe(0);

      restoreAbortSlot();
      result.discard();
      expect(page.masks[0].bytes.every((byte) => byte === 0)).toBe(true);
      expect(abortReads).toBe(0);
    } finally {
      restoreAbortSlot();
      cancellation.revoke();
    }
  });

  it.each(["stopped propagation", "throwing dispatch"] as const)(
    "clears held masks before abort observers with %s",
    async (mode) => {
      const request = await drawingFixture();
      let held: Uint8Array[] = [];
      const allCleared = () => held.every((bytes) => !bytes.some(Boolean));
      Object.defineProperty(request.signal, "aborted", { value: false });

      let clearedOnDispatch: boolean | undefined;
      if (mode === "stopped propagation") {
        request.signal.addEventListener("abort", (event) => {
          clearedOnDispatch = allCleared();
          event.stopImmediatePropagation();
        });
      } else {
        Object.defineProperty(request.signal, "dispatchEvent", {
          value() {
            clearedOnDispatch = allCleared();
            throw new Error("Synthetic dispatch failure");
          },
        });
      }

      const result = await buildDrawing(request);
      assert(result.success);
      const drawing = result.read();
      assert(drawing);
      held = drawing.documents.flatMap(({ pages }) =>
        pages.flatMap(({ masks }) => masks.map(({ bytes }) => bytes)),
      );
      expect(allCleared()).toBe(false);

      request.cancellation.revoke();
      expect(clearedOnDispatch).toBe(true);
      expect(allCleared()).toBe(true);
      expect(result.read()).toBeUndefined();
    },
  );

  it("requires an owned signal even when a plain signal matches normalization", async () => {
    const { signal } = new AbortController();
    const request = await fixture(
      "parallel",
      undefined,
      signal,
      raster,
      freezeDrawingReview,
    );
    const assignment = Object.freeze(request.assignment);
    const draft = drawingDraft(request, assignment, request.draft);
    expect(
      createSigningMarkDrawingJob(
        drawingBinding({ ...request, assignment, draft, signal }),
      ),
    ).toEqual({ success: false, code: "review_mismatch" });
  });

  it("rejects mutable draft containers", async () => {
    const request = await drawingFixture();
    for (const draft of [
      { ...request.draft },
      Object.freeze({ ...request.draft, entries: [...request.draft.entries] }),
    ]) {
      expect(await buildDrawing({ ...request, draft })).toEqual({
        success: false,
        code: "invalid_submission",
      });
    }
  });

  it("rejects an earlier editable row before snapshotting a later row", async () => {
    const request = await drawingFixture();
    const [first, second, ...rest] = request.draft.entries;
    assert(first.kind === "signature");
    const editable = { ...first };
    const later = new Proxy(second, {
      getOwnPropertyDescriptor(target, key) {
        if (key === "value") editable.value = "B";
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const draft = Object.freeze({
      ...request.draft,
      entries: Object.freeze([editable, later, ...rest]),
    });

    expect(await buildDrawing({ ...request, draft })).toEqual({
      success: false,
      code: "invalid_submission",
    });
    expect(editable.value).toBe(first.value);
  });

  it.each(["abort", "edit", "review"] as const)(
    "invalidates an issued drawing on %s and clears its buffers",
    async (change) => {
      const request = await revocableDrawingFixture();
      const job = createSigningMarkDrawingJob(drawingBinding(request));
      assert(job.success);
      const result = await job.build(request);
      assert(result.success);
      const drawing = result.read();
      assert(drawing);
      const { bytes } = drawing.documents[0].pages[0].masks[0];
      if (change === "abort") request.cancellation.revoke();
      if (change === "edit") {
        job.invalidate();
        request.draft = editedDrawingDraft(request);
      }
      if (change === "review") {
        job.invalidate();
        request.revokeReview();
      }
      expect(bytes.every((byte) => byte === 0)).toBe(true);
      expect(result.read()).toBeUndefined();
    },
  );

  it("denies the first read and revokes the job after review binding loss", async () => {
    const request = await revocableDrawingFixture();
    const result = await buildDrawing(request);
    assert(result.success);
    request.revokeReview();

    expect(result.read()).toBeUndefined();
    expect(request.signal.aborted).toBe(true);
    expect(result.read()).toBeUndefined();
  });

  it("rejects cancellation before creation and revocation before building", async () => {
    const request = await drawingFixture();
    const binding = drawingBinding(request);
    const job = createSigningMarkDrawingJob(binding);
    assert(job.success);
    job.invalidate();
    expect(
      await job.build({
        clearance: {
          ...request.clearance,
          render: () => assert.fail("Revoked job started clearance"),
        },
      }),
    ).toEqual({ success: false, code: "processing_unavailable" });
    request.cancellation.revoke();
    Object.defineProperty(request.signal, "aborted", { value: false });
    expect(createSigningMarkDrawingJob(binding)).toEqual({
      success: false,
      code: "processing_unavailable",
    });
  });
});
