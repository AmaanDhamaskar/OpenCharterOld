// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { SigningMarkRenderRequest } from "./signing-mark-pixel-proof.ts";
import { id, masks } from "./signing-mark-preview.fixture.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import type { stageStandardSigningSet } from "./standard-signing-set.ts";

export const budget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 32 * 1024 * 1024,
};
export const slotPixels = 500 * 602 + 801 * 610;
export const wholeSetPixels = slotPixels + 40 * 40;

// Independent stencil vectors from the fixture font and placement. No
// drawing commands, parsed masks or writer stencils drive the observations.
export const firstPage = [
  [30, 4, 4, 38, masks.sign],
  [31, 51, 4, 12, masks.other],
  [34, 4, 41, 38, masks.text],
  [36, 154, 4, 24, masks.true],
] as const;
export const secondPage = [
  [33, 4, 4, 129, masks.date],
  [35, 165, 309, 25, masks.initials],
] as const;
export const otherSlot = [[32, 4, 4, 24, masks.false]] as const;
const signedConsentSlot = [[32, 4, 4, 12, masks.other]] as const;

export function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function observe(
  request: SigningMarkRenderRequest,
  {
    omitSecondDirector = false,
    emptyPage = false,
    onlySecondDirector = false,
    signedConsent = false,
  } = {},
) {
  const { width, height } = request;
  const background = new Uint8Array(4 * width * height).fill(255);
  const marked = background.slice();
  const vectors =
    request.documentSlot === 2
      ? signedConsent
        ? signedConsentSlot
        : otherSlot
      : request.pageNumber === 1
        ? firstPage
        : emptyPage
          ? []
          : secondPage;
  const marks = [];
  for (const [field, left, top, columns, ink] of vectors) {
    if (field === 31 && omitSecondDirector) continue;
    if (field !== 31 && onlySecondDirector) continue;
    const mask = Buffer.from(ink, "base64");
    const rowBytes = Math.ceil(columns / 8);
    const footprint = new Uint8Array(4 * columns * 24).fill(255);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < columns; x++) {
        if ((mask[y * rowBytes + (x >> 3)] & (128 >> (x % 8))) === 0) continue;
        const offset = 4 * ((top + y) * width + left + x);
        marked.fill(0, offset, offset + 3);
        const local = 4 * (y * columns + x);
        footprint.fill(0, local, local + 3);
      }
    }
    marks.push({ fieldId: id(field), markSha256: digest(footprint) });
  }
  function observed(surface: SigningMarkRenderRequest["marked"]) {
    return {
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
    };
  }
  return {
    background,
    marked,
    observation: {
      request,
      backgroundObserved: observed(request.background),
      markedObserved: observed(request.marked),
      backgroundRgba: background.buffer,
      markedRgba: marked.buffer,
    },
    expected: {
      backgroundSha256: digest(background),
      pageSha256: digest(marked),
      marks,
    },
  };
}

type SetOptions = Parameters<typeof stageStandardSigningSet>[1];

type DrawingFixture = Awaited<ReturnType<typeof standardDrawingFixture>>;

export async function standardSetFixture(
  fixtureOptions: Parameters<typeof standardDrawingFixture>[0] = {},
  readJournalHead?: (input: DrawingFixture["input"]) => string,
) {
  const fixture = await standardDrawingFixture({
    routing: "serial",
    reverse: true,
    ...fixtureOptions,
  });
  const owner = createPdfDrawingCancellation();
  const slots = Object.freeze(
    [1, 2].map((documentSlot) =>
      Object.freeze({
        documentSlot,
        documentId: id(documentSlot - 1),
        documentVersionId: id(documentSlot + 9),
      }),
    ),
  );
  const { input } = fixture;
  const attempt = Object.freeze({
    attemptId: id(400),
    companyId: input.reviewInput.review.companyId,
    envelopeId: input.reviewInput.review.envelopeId,
    reviewRevisionId: input.reviewInput.review.reviewRevisionId,
    journalHead: readJournalHead?.(input) ?? "a".repeat(64),
    history: input.history,
    reviewCommitment: input.history.signatures[0].signature.reviewCommitment,
    deadline: performance.now() + 15_000,
    owner: owner.signal,
    slots,
  });
  const runtime = Object.freeze({});
  const render = async (request: SigningMarkRenderRequest) =>
    observe(request).observation;
  type SetSelection = Parameters<SetOptions["open"]>[0];
  const open = async ({ signal, reopen }: SetSelection) => ({
    attempt,
    input: await fixture.openIndependent(signal, undefined, reopen),
  });
  const options = {
    attempt,
    slots,
    runtime,
    current: () => ({ attempt, runtime }),
    budget: { ...budget, remainingSetPages: 15 },
    remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
    remainingRenderPages: 18,
    remainingPixels: 14 * wholeSetPixels,
    reservedProcessBytes: 128 * 1024 * 1024,
    open,
    clearance: fixture.clearance.render,
    render,
  };
  return { attempt, fixture, options, owner, render, open, runtime, slots };
}
