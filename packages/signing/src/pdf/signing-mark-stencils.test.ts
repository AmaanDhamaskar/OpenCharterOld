// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import type { OpenPdfRaster } from "./normalized-background.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import {
  buildSigningMarkStencils,
  preflightSigningMarkLayout,
} from "./signing-mark-stencils.ts";
import { admitPdfSourceSet } from "./source-admission.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");

const raster: OpenPdfRaster = async (source) => {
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
        return { observed, rgb: new Uint8Array(length).fill(255) };
      },
    };
  };
};

function id(index: number) {
  return `ad940000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

async function fixture(
  routing: "serial" | "parallel",
  edit?: (fields: EnvelopePlan["fields"]) => void,
  signal?: AbortSignal,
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
    raster,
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
