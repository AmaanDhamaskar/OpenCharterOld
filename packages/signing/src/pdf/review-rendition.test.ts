// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createViteServer } from "vitest/node";
import { checkDocumentGrants } from "../document-grants.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import {
  digest,
  fixture,
  id,
  storedReview,
  type Fixture,
} from "../review-commitment.fixture.ts";
import { readVerifiedReviewProjection } from "../review-commitment.ts";
import { sealSharedPdf } from "../sealed/payloads.ts";
import {
  openSealedReviewRendition,
  readSealedReviewRendition,
} from "../sealed/review-rendition.ts";
import { encodeSealedPdfFrame } from "../sealed/shared-pdf-frame.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import * as fieldCoordinates from "./field-coordinates.ts";
import { mapNormalizedPdfFields } from "./field-coordinates.ts";
import {
  createPdfDrawingCancellation,
  isPdfJobAborted,
} from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  freezeNormalizedPdfSet,
  readNormalizedPdfSetForReview,
} from "./normalized-freeze.ts";
import { pdfGeometryPixelsPerSet } from "./page-geometry.ts";
import {
  openSealedReviewRenditionSet,
  type OpenReviewedSlot,
} from "./review-rendition-set.ts";
import {
  createReviewRenditionJob,
  createReviewRenditionOpener,
} from "./review-rendition.ts";
import * as signingMarks from "./signing-mark-stencils.ts";
import {
  buildSigningMarkStencils,
  preflightSigningMarkLayout,
} from "./signing-mark-stencils.ts";
import {
  checkSigningFieldClearance,
  checkStandardReopenedSigningFieldClearance,
  type RenderUnmarkedSigningPage,
} from "./signing-field-clearance.ts";
import {
  freezeDrawingReview,
  observeNodeAbortSlot,
} from "./signing-mark-drawing.fixture.ts";
import {
  createSigningMarkDrawingJob,
  createStandardReopenedSigningMarkDrawingJob,
} from "./signing-mark-drawing.ts";
import {
  checkSigningMarkPreview,
  createSigningMarkPreviewWriter,
  createStandardReopenedSigningMarkPreviewWriter,
  readCheckedSigningMarkPreview,
} from "./signing-mark-writer.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import {
  openStandardReviewRendition,
  readStandardReviewRendition,
} from "./standard-review-rendition.ts";
import {
  buildStandardReopenedSigningMarkStencils,
  mapStandardReopenedPdfFields,
  openStandardReviewRenditionSet,
  preflightStandardReopenedSigningMarkLayout,
} from "./standard-review-rendition-set.ts";
import { PdfValueReader } from "./values.ts";

const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const key = new Uint8Array(32).fill(42);
const passphrase = "Synthetic sealed review fixture";
const budget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetPixels: pdfGeometryPixelsPerSet,
};
type Mode = "standard" | "sealed";
type Purpose = "signing" | "secure-send";
type Artifact = Fixture["artifacts"][number];

async function encrypt(
  artifact: Artifact,
  parameters: Fixture["review"]["sealedKeyParameters"],
  bytes: Uint8Array,
  original: boolean,
) {
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
    resourceId,
    documentId,
    documentSlot,
    documentVersionId,
    keyVersion,
  } = artifact;
  if (artifact.mode === "sealed") {
    const purpose = original ? "document" : "normalized-pdf";
    const payload = await sealSharedPdf(
      passphrase,
      parameters,
      {
        companyId,
        envelopeId,
        reviewRevisionId,
        revision: reviewRevisionNumber,
        resourceId,
        documentId,
        documentSlot,
        sourceVersionId: documentVersionId,
        purpose,
      },
      bytes,
    );
    return encodeSealedPdfFrame(payload, purpose, budget.remainingSetBytes);
  }
  assert(keyVersion !== null);
  const purpose = original ? "input-pdf" : "normalized-pdf";
  const payload = sealEnvelopePayload(
    key,
    {
      mode: "standard",
      companyId,
      envelopeId,
      reviewRevisionId,
      resourceId,
      keyVersion,
      purpose,
    },
    bytes,
  );
  return encodeStandardPdfFrame(payload, purpose, budget.remainingSetBytes);
}

async function reviewedRenditions(
  mode: Mode,
  purpose: Purpose,
  {
    ink = 15,
    laterRevision = false,
    serialRouting = false,
    reorderProjection = false,
    allFieldKinds = false,
  } = {},
) {
  const reviewFixture = fixture(mode, purpose);
  const { assignment } = reviewFixture;
  if (serialRouting) {
    const recipientIds = assignment.review.plan.recipients
      .map(({ id }) => id)
      .reverse();
    assignment.review.plan.routing = { kind: "serial", recipientIds };
    for (const row of assignment.assignments) {
      row.routing = "serial";
      row.serialSlot = recipientIds.indexOf(row.assignmentId) + 1;
    }
  }
  if (laterRevision) {
    for (const row of [
      reviewFixture.review,
      reviewFixture.terms,
      reviewFixture.linkInventory,
      ...reviewFixture.artifacts,
      assignment.context,
      ...assignment.assignments,
      ...assignment.documents,
      ...assignment.grants,
      ...assignment.fields,
    ]) {
      row.reviewRevisionId = id(460);
      row.reviewRevisionNumber += 1;
    }
    for (const [index, artifact] of reviewFixture.artifacts.entries()) {
      artifact.resourceId = id(470 + index);
      artifact.ciphertextVersionId = id(480 + index);
    }
  }
  for (const [index, field] of assignment.fields.entries()) {
    field.width = 4_000;
    field.height = 3_000;
    if (laterRevision) field.x += 250;
    Object.assign(assignment.review.plan.fields[index].rect, {
      x: field.x,
      width: field.width,
      height: field.height,
    });
  }
  if (allFieldKinds && purpose === "signing") {
    const [first, second] = assignment.fields;
    const extra = [
      { ...first, kind: "date", x: 4_500, width: 5_000 },
      { ...first, kind: "checkbox", y: 3_500 },
      { ...second, kind: "initials", pageNumber: 2 },
      { ...second, kind: "text", pageNumber: 2, y: 3_500 },
    ];
    for (const [index, field] of extra.entries()) {
      field.fieldId = id(460 + index);
      field.fieldSlot = assignment.fields.length + 1;
      assignment.fields.push(field);
      assignment.review.plan.fields.push({
        id: field.fieldId,
        recipientId: field.assignmentId,
        documentId: field.documentId,
        page: field.pageNumber,
        kind: field.kind,
        rect: {
          x: field.x,
          y: field.y,
          width: field.width,
          height: field.height,
        },
      });
    }
  }
  if (mode === "standard" && purpose === "signing") {
    assignment.grants = assignment.grants.filter(
      ({ assignmentId, documentId }) =>
        assignment.fields.some(
          (field) =>
            field.assignmentId === assignmentId &&
            field.documentId === documentId,
        ),
    );
    if (!laterRevision) assignment.grants[0].access = "preview-only";
    assignment.review.grants = assignment.grants.map(
      ({ assignmentId, documentId, documentVersionId, access }) => ({
        recipientId: assignmentId,
        documentId,
        documentVersionId,
        access,
      }),
    );
  }

  if (purpose === "secure-send" && laterRevision) {
    assignment.grants[0].access = "preview-only";
    assignment.review.grants[0].access = "preview-only";
  }

  const checked = checkDocumentGrants(reviewFixture.assignment.review);
  assert(checked.success);
  const { review } = checked;
  const sources = await Promise.all(
    reviewFixture.assignment.documents.map(
      async ({ documentId, documentVersionId, pageCount }) => {
        const pdf = await writer.PDFDocument.create({ updateMetadata: false });
        for (let index = 0; index < pageCount; index += 1) {
          pdf.addPage([160.25, 162.75]);
        }
        const bytes = Uint8Array.from(
          await pdf.save({ useObjectStreams: false }),
        );
        return {
          documentId,
          documentVersionId,
          pageCount,
          byteLength: bytes.byteLength,
          bytes,
          snapshot: new Blob([bytes]),
        };
      },
    ),
  );
  const sourceSet = await admitPdfSourceSet(
    {
      mode,
      stage: "input",
      documents: sources.map(
        ({ documentId, documentVersionId, pageCount, byteLength }) => ({
          documentId,
          documentVersionId,
          pageCount,
          byteLength,
        }),
      ),
    },
    review,
    sources.map(({ documentId, documentVersionId, snapshot }) => ({
      documentId,
      documentVersionId,
      snapshot,
    })),
  );
  assert(sourceSet.success);
  const { companyId, envelopeId, reviewRevisionId, sealedKeyParameters } =
    reviewFixture.review;
  const normalized = await freezeNormalizedPdfSet(
    writer,
    {
      review,
      sourceSet,
      reviewScope: { companyId, envelopeId, reviewRevisionId },
    },
    async (source) => {
      let index = 0;
      return async () => {
        const page = source.geometry.pages[index++];
        if (!page) {
          return undefined;
        }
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
            return { observed, rgb: new Uint8Array(length).fill(ink) };
          },
        };
      };
    },
  );
  const plaintexts = await Promise.all(
    normalized.documents.map(
      async ({ pdf }) => new Uint8Array(await pdf.arrayBuffer()),
    ),
  );
  for (const artifact of reviewFixture.artifacts) {
    const index = artifact.documentSlot - 1;
    const original = artifact.artifactPurpose !== "normalized-pdf";
    const { frame, frameSha256 } = await encrypt(
      artifact,
      sealedKeyParameters,
      original ? sources[index].bytes : plaintexts[index],
      original,
    );
    artifact.frame = Buffer.from(frame);
    artifact.frameSha256 = Buffer.from(frameSha256, "hex");
  }

  const pinned = storedReview(reviewFixture);
  const loaded = structuredClone(reviewFixture);
  if (reorderProjection) {
    const { plan, grants, reviewedDocuments } = loaded.assignment.review;
    plan.recipients.reverse();
    grants.reverse();
    reviewedDocuments.reverse();
  }
  const verified = readVerifiedReviewProjection(loaded, pinned);
  assert(verified.success);
  const { documents, context, grantReview } = verified.projection.assignment;
  if (!reorderProjection) assert.deepEqual(review, grantReview);

  function slot({ frame, frameSha256, ...identity }: Artifact) {
    return {
      ...identity,
      pageCount: documents[identity.documentSlot - 1].pageCount,
      frameByteLength: frame.byteLength,
      frameSha256: Buffer.from(frameSha256).toString("hex"),
      sealedKeyParameters: structuredClone(sealedKeyParameters),
    };
  }

  return {
    plaintexts,
    review,
    normalized,
    context,
    verifiedAssignment: { context, grantReview },
    inputs: [1, 3].map((index) => ({
      expected: slot(reviewFixture.artifacts[index]),
      observed: slot(loaded.artifacts[index]),
      frame: Buffer.from(loaded.artifacts[index].frame),
      budget,
    })),
  };
}

it("resolves sealed stencils and clearance without Node dependencies", async () => {
  const importer = new URL("./review-rendition-set.ts", import.meta.url);
  const stub = new URL("./standard-review-rendition-unavailable.ts", importer);
  const standardOpener = "./standard-review-rendition.ts";
  const vite = await createViteServer({
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    const resolved = await vite.environments.client.pluginContainer.resolveId(
      standardOpener,
      fileURLToPath(importer),
    );
    expect(resolved?.id).toBe(fileURLToPath(stub));
  } finally {
    await vite.close();
  }

  const urls = [
    new URL("./signing-mark-stencils.ts", importer).href,
    new URL("./signing-field-clearance.ts", importer).href,
    new URL("./signing-mark-drawing.ts", importer).href,
    new URL("./signing-mark-writer.ts", importer).href,
  ];
  execFileSync(process.execPath, [
    "--input-type=module",
    "--eval",
    `
      import { registerHooks } from "node:module";
      const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
          if (specifier.startsWith("node:")) {
            throw new Error("Node-only dependency in the sealed lane");
          }
          if (specifier === ${JSON.stringify(standardOpener)}) {
            return nextResolve(${JSON.stringify(stub.href)}, context);
          }
          return nextResolve(specifier, context);
        },
      });
      try {
        for (const url of ${JSON.stringify(urls)}) await import(url);
      } finally {
        hooks.deregister();
      }
    `,
  ]);
});

describe.each([
  ["standard", "signing"],
  ["sealed", "signing"],
  ["standard", "secure-send"],
] as const)("open a %s %s review rendition", (mode, purpose) => {
  let reviewed: Awaited<ReturnType<typeof reviewedRenditions>>;
  const open =
    mode === "sealed" ? openSealedReviewRendition : openStandardReviewRendition;
  const read =
    mode === "sealed" ? readSealedReviewRendition : readStandardReviewRendition;
  const openSet =
    mode === "sealed"
      ? openSealedReviewRenditionSet
      : openStandardReviewRenditionSet;
  const mapReopened =
    mode === "sealed" ? mapNormalizedPdfFields : mapStandardReopenedPdfFields;
  const buildReopened =
    mode === "sealed"
      ? buildSigningMarkStencils
      : buildStandardReopenedSigningMarkStencils;
  const preflightReopened =
    mode === "sealed"
      ? preflightSigningMarkLayout
      : preflightStandardReopenedSigningMarkLayout;
  const secret = mode === "sealed" ? passphrase : key;
  const job = (signal = new AbortController().signal) =>
    createReviewRenditionJob(mode, signal);
  const input = () => structuredClone(reviewed.inputs[0]);
  const invalid = {
    code: "verification_failed",
    message: "verification_failed",
  };

  beforeAll(async () => {
    reviewed = await reviewedRenditions(mode, purpose);
  }, 20_000);

  const setInput = (signal = new AbortController().signal) => ({
    review: reviewed.review,
    verifiedAssignment: reviewed.verifiedAssignment,
    expectedSlots: reviewed.inputs.map(({ expected }) => expected),
    signal,
  });
  const openFromStore: OpenReviewedSlot = ({ documentSlot }, openSlot) => {
    const { observed, frame } = reviewed.inputs[documentSlot - 1];
    return openSlot(observed, frame, secret);
  };

  it("checks exact authenticated background bytes without releasing field data", async () => {
    const white = await reviewedRenditions(mode, purpose, {
      ink: 255,
      allFieldKinds: true,
    });
    const cancellation = createPdfDrawingCancellation();
    const { signal } = cancellation;
    let abortReads = 0;
    Object.defineProperty(signal, "aborted", {
      get() {
        abortReads++;
        return false;
      },
    });
    let slotReads = 0;
    const restoreAbortSlot = observeNodeAbortSlot(signal, () => {
      slotReads++;
    });
    const reopened = await openSet(
      {
        review: white.review,
        verifiedAssignment: white.verifiedAssignment,
        expectedSlots: white.inputs.map(({ expected }) => expected),
        signal,
      },
      ({ documentSlot }, openSlot) => {
        const { observed, frame } = white.inputs[documentSlot - 1];
        return openSlot(observed, frame, secret);
      },
    );
    const clearance =
      mode === "sealed"
        ? checkSigningFieldClearance
        : checkStandardReopenedSigningFieldClearance;
    const seen: number[][] = [];
    const renderer: RenderUnmarkedSigningPage = async (
      request,
      renderSignal,
    ) => {
      expect(renderSignal === signal).toBe(false);
      expect(renderSignal.aborted).toBe(false);
      const { documentSlot, pageNumber, width, height } = request.page;
      expect(new Uint8Array(await request.pdf.arrayBuffer())).toEqual(
        white.plaintexts[documentSlot - 1],
      );
      seen.push([documentSlot, pageNumber]);
      return {
        request,
        observed: { ...request.page },
        rgba: new Uint8Array(4 * width * height).fill(255),
      };
    };
    expect(
      await clearance(
        { normalized: reopened, budget, review: white.review, signal },
        renderer,
      ),
    ).toEqual({ success: true });
    const expectedPages = [
      [1, 1],
      [2, 1],
      [2, 2],
    ];
    expect(seen).toEqual(expectedPages);

    if (purpose === "signing") {
      const { companyId, envelopeId, reviewRevisionId } = white.context;
      const { recipientId } = white.review.plan.fields[0];
      const assignment = {
        companyId,
        envelopeId,
        reviewRevisionId,
        recipientId,
      };
      const values = {
        signature: "A",
        initials: "EE",
        date: "2032-02-29",
        text: " A ",
        checkbox: false,
      };
      const assigned = white.review.plan.fields.filter(
        (field) => field.recipientId === recipientId,
      );
      const validated = validateFieldSubmission(
        { companyId, envelopeId, reviewRevisionId, plan: white.review.plan },
        assignment,
        {
          ...assignment,
          entries: assigned.map(({ id: fieldId, kind }) => ({
            fieldId,
            kind,
            value: values[kind],
          })),
        },
      );
      assert(validated.success);
      const input = Object.freeze({
        normalized: reopened,
        review: white.review,
        signal,
        assignment: Object.freeze(assignment),
        draft: validated.draft,
      });
      const createJob =
        mode === "sealed"
          ? createSigningMarkDrawingJob
          : createStandardReopenedSigningMarkDrawingJob;
      expect(createJob(input)).toEqual({
        success: false,
        code: "review_mismatch",
      });
      freezeDrawingReview(white.review);
      const job = createJob(input);
      assert(job.success);
      const result = await job.build();
      assert(result.success);
      const drawing = result.read();
      assert(drawing);
      const granted = white.review.grants.filter(
        (grant) => grant.recipientId === recipientId,
      );
      expect(
        drawing.documents.map(({ documentVersionId }) => documentVersionId),
      ).toEqual(granted.map(({ documentVersionId }) => documentVersionId));
      const masks = drawing.documents.flatMap(({ pages }) =>
        pages.flatMap(({ masks }) => masks),
      );
      expect(masks.map(({ fieldId }) => fieldId).sort()).toEqual(
        assigned.map(({ id }) => id).sort(),
      );
      expect(masks.some(({ bytes }) => bytes.some(Boolean))).toBe(true);
      expect(result.read()).toBeUndefined();
      restoreAbortSlot();
      cancellation.revoke();
      expect(masks.every(({ bytes }) => !bytes.some(Boolean))).toBe(true);
      expect(result.read()).toBeUndefined();

      const previewOwner = createPdfDrawingCancellation();
      const abortPreview = vi.fn();
      previewOwner.signal.addEventListener("abort", abortPreview);
      const reopenPreview = (signal: AbortSignal) =>
        openSet(
          {
            review: white.review,
            verifiedAssignment: white.verifiedAssignment,
            expectedSlots: white.inputs.map(({ expected }) => expected),
            signal,
          },
          ({ documentSlot }, openSlot) => {
            const { observed, frame } = white.inputs[documentSlot - 1];
            return openSlot(observed, frame, secret);
          },
        );
      const previewSet = await reopenPreview(previewOwner.signal);
      const previewBinding = Object.freeze({
        ...input,
        normalized: previewSet,
        signal: previewOwner.signal,
      });
      const [createWriter, wrongLane] =
        mode === "sealed"
          ? [
              createSigningMarkPreviewWriter,
              createStandardReopenedSigningMarkPreviewWriter,
            ]
          : [
              createStandardReopenedSigningMarkPreviewWriter,
              createSigningMarkPreviewWriter,
            ];
      expect(wrongLane(writer, previewBinding)).toEqual({
        success: false,
        code: "review_mismatch",
      });
      const previewJob = createWriter(writer, previewBinding);
      assert(previewJob.success);
      const documentSlot =
        white.review.plan.documents.findIndex(
          ({ id }) => id === granted[0].documentId,
        ) + 1;
      const previewBudget = {
        remainingSetBytes: budget.remainingSetBytes,
        remainingSetPages: budget.remainingSetPages,
        remainingSetObjects: 500,
        remainingSetStreams: 500,
        remainingSetStreamBytes: budget.remainingSetBytes,
        remainingSetOperators: 5_000,
        remainingWorkingBytes: 4 * budget.remainingSetBytes,
      };
      const marked = await previewJob.write({
        documentSlot,
        budget: previewBudget,
        clearance: { budget, render: renderer },
      });
      assert(marked.success, marked.success ? undefined : marked.code);
      expect(marked).toMatchObject({
        success: true,
        mode,
        documentSlot,
        documentVersionId: granted[0].documentVersionId,
      });
      expect(marked).not.toHaveProperty("pdf");
      expect(isPdfJobAborted(previewOwner.signal)).toBe(true);
      expect(previewOwner.signal.aborted).toBe(false);
      expect(abortPreview).not.toHaveBeenCalled();

      const readbackOwner = createPdfDrawingCancellation();
      const independentlyReopened = await reopenPreview(readbackOwner.signal);
      const readback = await checkSigningMarkPreview(
        marked,
        Object.freeze({
          ...previewBinding,
          normalized: independentlyReopened,
          signal: readbackOwner.signal,
        }),
        { budget: previewBudget, clearance: { budget, render: renderer } },
      );
      assert(readback.success, readback.success ? undefined : readback.code);
      const pair = readCheckedSigningMarkPreview(readback);
      assert(pair);
      expect(pair).toMatchObject({ mode, documentSlot });
      expect(new Uint8Array(await pair.background.arrayBuffer())).toEqual(
        white.plaintexts[documentSlot - 1],
      );
      expect(pair.binding.signal).toBe(readbackOwner.signal);
      expect(readCheckedSigningMarkPreview(readback)).toBeUndefined();
      expect(seen.slice(expectedPages.length)).toEqual([
        ...expectedPages,
        ...expectedPages,
      ]);
      previewOwner.revoke();
      expect(readbackOwner.signal.aborted).toBe(true);

      const inkedSignal = new AbortController().signal;
      const inked = await openSet(setInput(inkedSignal), openFromStore);
      expect(
        await clearance(
          {
            normalized: inked,
            budget,
            review: reviewed.review,
            signal: inkedSignal,
          },
          renderer,
        ),
      ).toEqual({ success: false, code: "background_not_white" });
      expect(seen).toHaveLength(3 * expectedPages.length);
    }
    restoreAbortSlot();
    expect(abortReads).toBe(0);
    expect(slotReads).toBe(0);
  }, 20_000);

  it("maps the complete set and builds the same private stencils", async () => {
    const controller = new AbortController();
    const reopened = await openSet(setInput(controller.signal), openFromStore);
    const original = mapNormalizedPdfFields(
      reviewed.normalized,
      reviewed.review,
    );
    expect(original.success).toBe(true);
    expect(mapReopened(reopened, reviewed.review)).toEqual(original);
    expect(preflightReopened(reopened, reviewed.review)).toEqual({
      success: true,
    });
    const otherMap =
      mode === "sealed" ? mapStandardReopenedPdfFields : mapNormalizedPdfFields;
    expect(otherMap(reopened, reviewed.review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
    expect(Object.keys(reopened)).toEqual([]);
    expect(mapReopened({ ...reopened }, reviewed.review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
    expect(mapReopened(reopened, structuredClone(reviewed.review))).toEqual({
      success: false,
      code: "review_mismatch",
    });

    if (purpose === "secure-send") {
      expect(original).toEqual({ success: true, fields: [] });
    } else {
      const { companyId, envelopeId, reviewRevisionId } = reviewed.context;
      const { id: fieldId, recipientId } = reviewed.review.plan.fields[0];
      const assignment = {
        companyId,
        envelopeId,
        reviewRevisionId,
        recipientId,
      };
      const draft = {
        ...assignment,
        entries: [{ fieldId, kind: "signature", value: "A" }],
      };
      const request = { review: reviewed.review, assignment, draft };
      const stencils = buildSigningMarkStencils({
        ...request,
        normalized: reviewed.normalized,
      });
      expect(stencils).toMatchObject({
        success: true,
        stencils: [{ fieldId, documentIndex: 0 }],
      });
      expect(buildReopened({ ...request, normalized: reopened })).toEqual(
        stencils,
      );

      const otherScope = { companyId, envelopeId, reviewRevisionId: id(450) };
      const otherAssignment = { ...otherScope, recipientId };
      const otherDraft = { ...draft, ...otherAssignment };
      expect(
        validateFieldSubmission(
          { ...otherScope, plan: reviewed.review.plan },
          otherAssignment,
          otherDraft,
        ).success,
      ).toBe(true);
      const substituted = {
        normalized: reopened,
        review: reviewed.review,
        reviewScope: otherScope,
        assignment: otherAssignment,
        draft: otherDraft,
      };
      expect(buildReopened(substituted)).toEqual({
        success: false,
        code: "invalid_assignment",
      });
    }
    controller.abort();
    expect(mapReopened(reopened, reviewed.review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });

  it("reopens equivalent T79 projections and keeps T16 freshness", async () => {
    const { inputs, normalized, review, verifiedAssignment } =
      await reviewedRenditions(mode, purpose, {
        serialRouting: purpose === "signing",
        reorderProjection: true,
      });
    const { grantReview } = verifiedAssignment;
    expect(grantReview.plan.recipients).toEqual(
      [...review.plan.recipients].reverse(),
    );
    expect(grantReview.reviewedDocuments).toEqual(
      [...review.reviewedDocuments].reverse(),
    );
    expect(grantReview.grants).toEqual([...review.grants].reverse());
    expect(grantReview).not.toEqual(review);

    const input = {
      review,
      verifiedAssignment,
      expectedSlots: inputs.map(({ expected }) => expected),
      signal: new AbortController().signal,
    };
    const load = vi.fn<OpenReviewedSlot>(({ documentSlot }, openSlot) => {
      const { observed, frame } = inputs[documentSlot - 1];
      return openSlot(observed, frame, secret);
    });
    const reopened = await openSet(input, load);
    expect(load).toHaveBeenCalledTimes(inputs.length);
    const original = mapNormalizedPdfFields(normalized, review);
    expect(original.success).toBe(true);
    expect(mapReopened(reopened, review)).toEqual(original);

    const { plan } = review;
    const plans = [{ ...plan, documents: [...plan.documents].reverse() }];
    if (plan.routing.kind === "serial") {
      plans.push(
        { ...plan, fields: [...plan.fields].reverse() },
        {
          ...plan,
          routing: {
            kind: "serial",
            recipientIds: [...plan.routing.recipientIds].reverse(),
          },
        },
      );
    }
    load.mockClear();
    for (const plan of plans) {
      const substituted = { ...review, plan };
      expect(checkDocumentGrants(substituted).success).toBe(true);
      await expect(
        openSet({ ...input, review: substituted }, load),
      ).rejects.toMatchObject(invalid);
    }
    expect(load).not.toHaveBeenCalled();

    review.grants.reverse();
    expect(mapReopened(reopened, review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
  });

  it("forbids malformed or incomplete pins before opening a slot", async () => {
    const input = setInput();
    const [first, second] = input.expectedSlots;
    const load = vi.fn(openFromStore);
    for (const expectedSlots of [
      [first],
      [first, second, second],
      [first, first],
      [second, first],
      [first, { ...second, documentVersionId: first.documentVersionId }],
      [first, { ...second, resourceId: first.resourceId }],
      [first, { ...second, ciphertextVersionId: first.ciphertextVersionId }],
      [first, { ...second, sealedUploadId: id(451) }],
      [first, { ...second, pageCount: second.pageCount - 1 }],
    ]) {
      await expect(
        openSet({ ...input, expectedSlots }, load),
      ).rejects.toMatchObject(invalid);
    }
    const { context } = input.verifiedAssignment;
    for (const changed of [
      { companyId: id(452) },
      { envelopeId: id(453) },
      { reviewRevisionId: id(454) },
      { reviewRevisionNumber: context.reviewRevisionNumber + 1 },
    ]) {
      await expect(
        openSet(
          {
            ...input,
            verifiedAssignment: {
              ...input.verifiedAssignment,
              context: { ...context, ...changed },
            },
          },
          load,
        ),
      ).rejects.toMatchObject(invalid);
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("requires each live one-shot receipt and keeps partial results private", async () => {
    let firstReceipt: object | undefined;
    const foreign = await open(job(), input(), secret);
    const rejected = openSet(setInput(), async (slot, openSlot, signal) => {
      if (slot.documentSlot === 2) return foreign;
      const receipt = await openFromStore(slot, openSlot, signal);
      assert(receipt && typeof receipt === "object");
      firstReceipt = receipt;
      expect(Object.keys(receipt)).toEqual([]);
      return receipt;
    });
    await expect(rejected).rejects.toMatchObject(invalid);
    expect(firstReceipt).toBeDefined();
    expect(mapReopened(firstReceipt, reviewed.review)).toEqual({
      success: false,
      code: "review_mismatch",
    });
    await expect(
      openSet(setInput(), async (...args) => {
        const receipt = await openFromStore(...args);
        assert(receipt && typeof receipt === "object");
        return { ...receipt };
      }),
    ).rejects.toMatchObject(invalid);
    await expect(
      openSet(setInput(), async (...args) => {
        await openFromStore(...args);
        return openFromStore(...args);
      }),
    ).rejects.toMatchObject(invalid);
  });

  it("rejects substitute renditions and structural inputs", async () => {
    const injected = createReviewRenditionOpener(mode, (_frame, slot) =>
      reviewed.plaintexts[slot.documentSlot - 1].slice(),
    );
    const injectedJob = job();
    const substitute = await injected.open(injectedJob, input(), secret);
    expect(injected.read(injectedJob, substitute)).toEqual(input().expected);
    await expect(
      openSet(setInput(), async () => substitute),
    ).rejects.toMatchObject(invalid);

    const { companyId, envelopeId, reviewRevisionId } = reviewed.context;
    const reviewScope = { companyId, envelopeId, reviewRevisionId };
    const { review, normalized } = reviewed;
    const assignment = {
      ...reviewScope,
      recipientId: review.plan.recipients[0].id,
    };
    const field = review.plan.fields[0];
    const draft = {
      ...assignment,
      entries: field
        ? [{ fieldId: field.id, kind: field.kind, value: "A" }]
        : [],
    };
    const mismatch = { success: false, code: "review_mismatch" };
    const fabricated = { normalized, review, reviewScope };
    for (const value of [substitute, fabricated, { ...normalized }]) {
      expect(mapNormalizedPdfFields(value, review)).toEqual(mismatch);
      expect(mapStandardReopenedPdfFields(value, review)).toEqual(mismatch);
      expect(preflightSigningMarkLayout(value, review)).toEqual(mismatch);
      expect(preflightStandardReopenedSigningMarkLayout(value, review)).toEqual(
        mismatch,
      );
      const request = { normalized: value, review, assignment, draft };
      expect(buildSigningMarkStencils(request)).toEqual(mismatch);
      expect(buildStandardReopenedSigningMarkStencils(request)).toEqual(
        mismatch,
      );
    }
    expect(fieldCoordinates).not.toHaveProperty("mapCheckedPdfFields");
    expect(signingMarks).not.toHaveProperty(
      "preflightCheckedSigningMarkLayout",
    );
    expect(signingMarks).not.toHaveProperty("buildCheckedSigningMarkStencils");
  });

  it("binds the T16 plan and grants to the pinned T79 revision", async () => {
    const later = await reviewedRenditions(mode, purpose, {
      laterRevision: true,
    });
    const current = setInput();
    expect(later.context.reviewRevisionId).not.toBe(
      current.verifiedAssignment.context.reviewRevisionId,
    );
    expect(later.review.plan.documents).toEqual(reviewed.review.plan.documents);
    expect(later.review.reviewedDocuments).toEqual(
      reviewed.review.reviewedDocuments,
    );
    const load = vi.fn(openFromStore);
    const substitutes = [later.review];
    if (purpose === "signing") {
      substitutes.push({ ...reviewed.review, plan: later.review.plan });
    }
    if (mode === "standard") {
      substitutes.push({ ...reviewed.review, grants: later.review.grants });
    }
    for (const review of substitutes) {
      expect(review).not.toEqual(reviewed.review);
      expect(checkDocumentGrants(review).success).toBe(true);
      await expect(openSet({ ...current, review }, load)).rejects.toMatchObject(
        invalid,
      );
    }
    await expect(
      openSet(
        { ...current, verifiedAssignment: later.verifiedAssignment },
        load,
      ),
    ).rejects.toMatchObject(invalid);
    expect(load).not.toHaveBeenCalled();
  });

  it.each(["return", "throw"] as const)(
    "drains a pending rejection when the callback exits early by %s",
    async (exit) => {
      const copy = vi
        .spyOn(PdfValueReader.prototype, "copyPdfBlob")
        .mockImplementationOnce(() => {
          throw new Error("Synthetic reader failure");
        });
      const load: OpenReviewedSlot = async (...args) => {
        void openFromStore(...args);
        if (exit === "throw") throw new Error("Synthetic callback failure");
        return {};
      };
      try {
        await expect(openSet(setInput(), load)).rejects.toMatchObject(invalid);
        expect(copy).toHaveBeenCalledTimes(1);
      } finally {
        copy.mockRestore();
      }
    },
  );

  it("drains the pending open when the callback cancels", async () => {
    const controller = new AbortController();
    const load = vi.fn<OpenReviewedSlot>(async (...args) => {
      void openFromStore(...args);
      controller.abort();
      return {};
    });
    await expect(
      openSet(setInput(controller.signal), load),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("rechecks the original plan during opening and grants on every use", async () => {
    const load = vi.fn(async (...args: Parameters<typeof openFromStore>) => {
      const receipt = await openFromStore(...args);
      reviewed.review.plan.documents.reverse();
      return receipt;
    });
    try {
      await expect(openSet(setInput(), load)).rejects.toMatchObject(invalid);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      reviewed.review.plan.documents.reverse();
    }

    const reopened = await openSet(setInput(), openFromStore);
    const originalGrants = reviewed.review.grants;
    try {
      reviewed.review.grants = [...originalGrants].reverse();
      expect(mapReopened(reopened, reviewed.review)).toEqual({
        success: false,
        code: "review_mismatch",
      });
    } finally {
      reviewed.review.grants = originalGrants;
    }
  });

  it("cancels the whole set after its first successful open", async () => {
    const controller = new AbortController();
    const load = vi.fn(async (...args: Parameters<typeof openFromStore>) => {
      const receipt = await openFromStore(...args);
      controller.abort();
      return receipt;
    });
    await expect(
      openSet(setInput(controller.signal), load),
    ).rejects.toHaveProperty("code", "processing_unavailable");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("enforces the aggregate projections and measures remaining pixels", async () => {
    const input = setInput();
    const bytes = input.expectedSlots.reduce(
      (total, slot) => total + slot.frameByteLength - 33,
      0,
    );
    const load = vi.fn(openFromStore);
    for (const limits of [
      { remainingSetBytes: bytes - 1 },
      { remainingSetPages: 2 },
      { remainingSetPixels: 2 },
    ]) {
      await expect(
        openSet({ ...input, budget: { ...budget, ...limits } }, load),
      ).rejects.toHaveProperty("code", "processing_limit");
    }
    expect(load).not.toHaveBeenCalled();
    const pixels = 321 * 326;
    await expect(
      openSet(
        {
          ...input,
          budget: { ...budget, remainingSetPixels: pixels * 3 - 1 },
        },
        load,
      ),
    ).rejects.toHaveProperty("code", "processing_limit");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("binds the exact immutable measurement to the original job and slot", async () => {
    const controller = new AbortController();
    const current = job(controller.signal);
    const pinned = input();
    const result = await open(current, pinned, secret);
    expect(result).toMatchObject({
      byteLength: pinned.frame.length - 33,
      pageCount: 1,
    });
    expect(Buffer.from(await result.pdf.arrayBuffer())).toEqual(
      Buffer.from(reviewed.plaintexts[0]),
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(read(current, result))).toBe(true);
    expect(read(current, result)).toEqual(pinned.expected);
    expect(read(current, { ...result })).toBeUndefined();
    expect(read(job(controller.signal), result)).toBeUndefined();
    expect(read({ ...current }, result)).toBeUndefined();
    expect(
      readNormalizedPdfSetForReview(result, reviewed.review),
    ).toBeUndefined();
    controller.abort();
    expect(read(current, result)).toBeUndefined();
  });

  it("rejects changed identities, versions, slot projections and lengths", async () => {
    const current = job();
    const pinned = input();
    for (const changed of [
      { companyId: id(401) },
      { envelopeId: id(402) },
      { reviewRevisionId: id(403) },
      { reviewRevisionNumber: 5 },
      { purpose: purpose === "signing" ? "secure-send" : "signing" },
      { documentVersionId: id(404) },
      { resourceId: id(405) },
      { ciphertextVersionId: id(406) },
      { sealedUploadId: id(407) },
      { keyVersion: 87 },
      { frameByteLength: pinned.frame.byteLength - 1 },
      { frameSha256: "f".repeat(64) },
      { pageCount: 2 },
    ]) {
      await expect(
        open(
          current,
          { ...pinned, observed: { ...pinned.observed, ...changed } },
          secret,
        ),
      ).rejects.toMatchObject(invalid);
    }
    await expect(
      open(
        current,
        { ...reviewed.inputs[1], expected: pinned.expected },
        secret,
      ),
    ).rejects.toMatchObject(invalid);
    await expect(
      open(current, { ...pinned, expected: pinned.observed }, secret),
    ).rejects.toMatchObject(invalid);
  });

  it("rejects buffer views in metadata before enumerating them", async () => {
    const pinned = input();
    const bytes = new Uint8Array(32 * 1024);
    const view = new DataView(bytes.buffer);
    const ownKeys = vi.spyOn(Reflect, "ownKeys");
    try {
      for (const malformed of [
        { ...pinned, expected: bytes },
        { ...pinned, observed: bytes },
        { ...pinned, budget: bytes },
        {
          ...pinned,
          expected: { ...pinned.expected, sealedKeyParameters: bytes },
        },
        { ...pinned, expected: view },
      ]) {
        await expect(open(job(), malformed, secret)).rejects.toMatchObject(
          invalid,
        );
      }
      expect(
        ownKeys.mock.calls.some(
          ([target]) => target === bytes || target === view,
        ),
      ).toBe(false);
    } finally {
      ownKeys.mockRestore();
    }
  });

  it("rejects wrong credentials, authenticated context and non-rendition purposes", async () => {
    const current = job();
    const pinned = input();
    const wrong =
      mode === "sealed" ? passphrase + " altered" : new Uint8Array(32);
    await expect(open(current, pinned, wrong)).rejects.toMatchObject(invalid);
    const changed =
      mode === "sealed"
        ? {
            sealedKeyParameters: {
              version: 1,
              iterations: 600_000,
              salt: "1".repeat(32),
            },
          }
        : { keyVersion: 88 };
    for (const context of [changed, { resourceId: id(410) }]) {
      const expected = { ...pinned.expected, ...context };
      await expect(
        open(
          current,
          { ...pinned, expected, observed: { ...expected } },
          secret,
        ),
      ).rejects.toMatchObject(invalid);
    }
    const other = await encrypt(
      {
        ...pinned.expected,
        frame: Buffer.from(pinned.frame),
        frameSha256: digest(pinned.frame),
      },
      pinned.expected.sealedKeyParameters,
      reviewed.plaintexts[0],
      true,
    );
    const expected = {
      ...pinned.expected,
      frameByteLength: other.frame.byteLength,
      frameSha256: other.frameSha256,
    };
    const nonRendition = {
      ...expected,
      artifactPurpose: mode === "sealed" ? "document" : "input-pdf",
    };
    for (const slot of [nonRendition, expected]) {
      await expect(
        open(
          current,
          {
            ...pinned,
            expected: slot,
            observed: { ...slot },
            frame: other.frame,
          },
          secret,
        ),
      ).rejects.toMatchObject(invalid);
    }
  });

  it("checks the full digest and authenticates ciphertext and tag separately", async () => {
    const current = job();
    const pinned = input();
    for (const index of [17, pinned.frame.length - 1]) {
      const frame = pinned.frame.slice();
      frame[index] ^= 1;
      await expect(
        open(current, { ...pinned, frame }, secret),
      ).rejects.toMatchObject(invalid);
      const expected = {
        ...pinned.expected,
        frameSha256: digest(frame).toString("hex"),
      };
      await expect(
        open(
          current,
          { ...pinned, expected, observed: { ...expected }, frame },
          secret,
        ),
      ).rejects.toMatchObject(invalid);
    }
  });

  it("enforces actual page counts and remaining byte, page and pixel limits", async () => {
    const current = job();
    const pinned = input();
    const expected = { ...pinned.expected, pageCount: 2 };
    await expect(
      open(current, { ...pinned, expected, observed: { ...expected } }, secret),
    ).rejects.toMatchObject(invalid);
    for (const changed of [
      { remainingSetBytes: pinned.frame.length - 34 },
      { remainingSetPages: 0 },
      { remainingSetPixels: 1 },
    ]) {
      await expect(
        open(
          current,
          { ...pinned, budget: { ...pinned.budget, ...changed } },
          secret,
        ),
      ).rejects.toHaveProperty("code", "processing_limit");
    }
  });

  it("uses snapshots across asynchronous work and drops cancelled results", async () => {
    const pinned = input();
    const current = job();
    const mutableKey = key.slice();
    const pending = open(
      current,
      pinned,
      mode === "sealed" ? passphrase : mutableKey,
    );
    mutableKey.fill(0);
    pinned.frame.fill(0);
    pinned.expected.resourceId = id(412);
    pinned.observed.documentVersionId = id(413);
    pinned.budget.remainingSetPixels = 0;
    if (pinned.expected.sealedKeyParameters) {
      pinned.expected.sealedKeyParameters.salt = "e".repeat(32);
    }
    const result = await pending;
    expect(read(current, result)).toEqual(reviewed.inputs[0].expected);

    const controller = new AbortController();
    const cancelled = open(job(controller.signal), input(), secret);
    controller.abort();
    await expect(cancelled).rejects.toHaveProperty(
      "code",
      "processing_unavailable",
    );
  });

  it("rejects a separately authenticated background of identical geometry", async () => {
    const current = job();
    const pinned = input();
    const { inputs } = await reviewedRenditions(mode, purpose, { ink: 31 });
    const alternative = inputs[0];
    const first = await open(current, pinned, secret);
    const other = await open(job(), alternative, secret);
    expect(first.pages[0].widthMillionths).toBe(other.pages[0].widthMillionths);
    expect(first.pages[0].heightMillionths).toBe(
      other.pages[0].heightMillionths,
    );
    const firstImage = await first.pages[0].image.bytes.arrayBuffer();
    const otherImage = await other.pages[0].image.bytes.arrayBuffer();
    expect(Buffer.from(firstImage)).not.toEqual(Buffer.from(otherImage));
    await expect(
      open(current, { ...pinned, frame: alternative.frame }, secret),
    ).rejects.toMatchObject(invalid);
    for (const observed of [alternative.observed, pinned.observed]) {
      await expect(
        openSet(setInput(), (_slot, openSlot) => {
          return openSlot(observed, alternative.frame, secret);
        }),
      ).rejects.toMatchObject(invalid);
    }
  });
});
