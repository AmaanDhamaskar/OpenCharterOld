// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { OpenPdfRaster } from "./normalized-background.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import { pdfGeometryPixelsPerSet } from "./page-geometry.ts";
import type { RenderUnmarkedSigningPage } from "./signing-field-clearance.ts";
import { freezeDrawingReview } from "./signing-mark-drawing.fixture.ts";
import { admitPdfSourceSet } from "./source-admission.ts";

const require = createRequire(import.meta.url);

export const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");

export type PixelEdit = (
  bytes: Uint8Array,
  page: number,
  width: number,
) => void;
type Review = ReturnType<typeof inspectorControlSet>["review"];
type PrepareReview = (review: Review) => void;

export function makeRaster(edit?: PixelEdit): OpenPdfRaster {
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

export const raster = makeRaster();

export function id(index: number) {
  return `ad940000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

export async function fixture(
  routing: "serial" | "parallel",
  edit?: (fields: EnvelopePlan["fields"]) => void,
  signal?: AbortSignal,
  openRaster = raster,
  prepareReview?: PrepareReview,
  companyId = id(100),
  documentIdentity?: (index: number) => string,
) {
  const { projection, review, sources } = inspectorControlSet({
    mode: "sealed",
    documentIdentity,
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
    companyId,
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
export const masks = {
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

export const clearanceBudget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetPixels: pdfGeometryPixelsPerSet,
};

export type RenderRequest = Parameters<RenderUnmarkedSigningPage>[0];

export function whiteRender(request: RenderRequest) {
  const { width, height } = request.page;
  return {
    request,
    observed: { ...request.page },
    rgba: new Uint8Array(4 * width * height).fill(255),
  };
}

export function drawingDraft(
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

export async function drawingFixture(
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

export const expectedPageOne =
  "q\n0.0009765625 284.5009765625 22.998046875 15.9990234375 re W n\n" +
  "0 g\n19 0 0 12 2 286.500001 cm\n/M0 Do\nQ\n" +
  "q\n0.0009765625 264.5009765625 26.998046875 17.4990234375 re W n\n" +
  "0 g\n19 0 0 12 2 268.000001 cm\n/M4 Do\nQ\n" +
  "q\n75.0009765625 282.5009765625 24.498046875 17.9990234375 re W n\n" +
  "0 g\n12 0 0 12 77 286.500001 cm\n/M6 Do\nQ\n";
export const expectedPageTwo =
  "q\n0.0009765625 289.0009765625 68.498046875 15.998046875 re W n\n" +
  "0 g\n64.5 0 0 12 2 291 cm\n/M3 Do\nQ\n" +
  "q\n80.5009765625 134.5009765625 39.498046875 17.998046875 re W n\n" +
  "0 g\n12.5 0 0 12 82.5 138.5 cm\n/M5 Do\nQ\n";
export const expectedOtherDocument =
  "q\n0.0009765625 4.0009765625 15.998046875 15.998046875 re W n\n" +
  "0 g\n12 0 0 12 2 6 cm\n/M2 Do\nQ\n";
