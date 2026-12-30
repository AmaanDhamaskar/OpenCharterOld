// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import * as payloads from "../envelope-payloads.ts";
import * as fieldSubmissions from "../field-submissions.ts";
import {
  createPdfDrawingCancellation,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";
import { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import type { SigningMarkRenderRequest } from "./signing-mark-pixel-proof.ts";
import { readbackChunkBytes } from "./signing-mark-readback-profile.ts";
import {
  expectedOtherDocument,
  expectedPageOne,
  expectedPageTwo,
  id,
  masks,
  writer,
} from "./signing-mark-preview.fixture.ts";
import * as candidates from "./standard-signing-candidate.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import {
  checkStandardSigningCandidate,
  readCheckedStandardSigningCandidate,
} from "./standard-signing-readback.ts";
import {
  readStagedStandardSigningSet,
  stageStandardSigningSet,
} from "./standard-signing-set.ts";

const budget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 32 * 1024 * 1024,
};
const slotPixels = 500 * 602 + 801 * 610;
const wholeSetPixels = slotPixels + 40 * 40;
const mismatch = { success: false, code: "review_mismatch" };
const unavailable = { success: false, code: "processing_unavailable" };
const verificationFailed = { success: false, code: "verification_failed" };
const renderMismatch = { success: false, code: "render_mismatch" };

type Fixture = Awaited<ReturnType<typeof standardDrawingFixture>>;
type Options = Parameters<typeof checkStandardSigningCandidate>[2];

function approvalWorkingBytes({ submissions, review }: Fixture["input"]) {
  return (
    4_096 +
    4_096 * submissions.length +
    256 * review.plan.fields.length +
    submissions.reduce(
      (sum, { fields }) => sum + 32 * fields.ciphertext.length,
      0,
    )
  );
}

async function write(fixture: Fixture, slot = 1) {
  const selection = {
    documentSlot: slot,
    documentId: id(slot - 1),
    documentVersionId: id(slot + 9),
  };
  const job = candidates.createStandardSigningCandidateJob(
    writer,
    fixture.input,
  );
  assert(job.success);
  const handoff = await job.write({
    ...selection,
    budget,
    clearance: fixture.clearance,
  });
  assert(handoff.success);
  return { handoff, selection };
}

// Independent stencil vectors from the fixture font and placement. No
// drawing commands, parsed masks or writer stencils drive the observations.
const firstPage = [
  [30, 4, 4, 38, masks.sign],
  [31, 51, 4, 12, masks.other],
  [34, 4, 41, 38, masks.text],
  [36, 154, 4, 24, masks.true],
] as const;
const secondPage = [
  [33, 4, 4, 129, masks.date],
  [35, 165, 309, 25, masks.initials],
] as const;
const otherSlot = [[32, 4, 4, 24, masks.false]] as const;

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function observe(
  request: SigningMarkRenderRequest,
  { omitSecondDirector = false, emptyPage = false } = {},
) {
  const { width, height } = request;
  const background = new Uint8Array(4 * width * height).fill(255);
  const marked = background.slice();
  const vectors =
    request.documentSlot === 2
      ? otherSlot
      : request.pageNumber === 1
        ? firstPage
        : emptyPage
          ? []
          : secondPage;
  const marks = [];
  for (const [field, left, top, columns, ink] of vectors) {
    if (field === 31 && omitSecondDirector) continue;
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

type Selection = {
  slot?: number;
  emptyPage?: boolean;
  secondDirectorValue?: string;
};

async function prepare({
  slot = 1,
  emptyPage = false,
  secondDirectorValue,
}: Selection = {}) {
  const fixture = await standardDrawingFixture({
    routing: "serial",
    reverse: true,
    blankSecondPage: emptyPage,
  });
  const { handoff, selection } = await write(fixture, slot);
  const independent = await fixture.independent(secondDirectorValue);
  const options = {
    ...selection,
    budget,
    remainingRenderPages: 3 + 2 * (slot === 1 ? 2 : 1),
    remainingRenderPixels:
      2 * (wholeSetPixels + (slot === 1 ? slotPixels : 1600)),
    runtime: Object.freeze({}),
    deadline: performance.now() + 15_000,
    clearance: fixture.clearance.render,
  };
  return { fixture, handoff, independent, options };
}

describe("private standard candidate readback", () => {
  it.each([
    { slot: 1, emptyPage: false },
    { slot: 1, emptyPage: true },
    { slot: 2, emptyPage: false },
  ])("checks every page of %j", async (selection) => {
    const { fixture, handoff, independent, options } = await prepare(selection);
    const pairs: ReturnType<typeof observe>[] = [];
    const render = vi.fn(async (request: SigningMarkRenderRequest) => {
      const pair = observe(request, selection);
      pairs.push(pair);
      return pair.observation;
    });
    try {
      const run = { ...options, render };
      if (selection.emptyPage) {
        run.remainingRenderPages += pdfProcessingLimits.pagesPerSet;
      }
      const result = await checkStandardSigningCandidate(
        handoff,
        independent.input,
        run,
      );
      assert(result.success, result.success ? undefined : result.code);
      expect(result).toEqual({ success: true });
      const { runtime } = options;
      const evidence = readCheckedStandardSigningCandidate(result, runtime);
      assert(evidence);
      const [firstRequest] = render.mock.calls[0];
      expect(evidence.pdf).toBe(firstRequest.marked.pdf);
      expect(
        render.mock.calls.every(
          ([request]) =>
            request.job === firstRequest.job &&
            request.runtime === runtime &&
            request.marked.pdf === evidence.pdf,
        ),
      ).toBe(true);
      expect(evidence.pixels).toMatchObject({
        documentSlot: options.documentSlot,
        documentId: options.documentId,
        documentVersionId: options.documentVersionId,
        pages: pairs.map(({ expected }) => expected),
      });
      expect(evidence.usage).toMatchObject({
        bytes: evidence.pdf.size,
        renderPages: options.remainingRenderPages,
        renderPixels: options.remainingRenderPixels,
      });
      const pdf = new Uint8Array(await evidence.pdf.arrayBuffer());
      const { start, end } = evidence.coverage.reservation;
      expect(evidence.coverage.fileSha256).toBe(digest(pdf));
      expect(evidence.coverage.tokenSha256).toBe(
        digest(pdf.subarray(start, end)),
      );
      expect(evidence.coverage.coveredSha256).toBe(
        createHash("sha256")
          .update(pdf.subarray(0, start))
          .update(pdf.subarray(end))
          .digest("hex"),
      );
      expect(
        pairs.every(
          ({ background, marked }) =>
            background.byteLength === 0 && marked.byteLength === 0,
        ),
      ).toBe(true);
      expect(handoff.read()).toBeUndefined();
      expect(
        await checkStandardSigningCandidate(handoff, independent.input, run),
      ).toEqual(mismatch);
      fixture.cancellation.revoke();
      expect(evidence.retirementSignal.aborted).toBe(true);
      expect(
        readCheckedStandardSigningCandidate(result, runtime),
      ).toBeUndefined();
    } finally {
      independent.owner.revoke();
    }
  });

  it.each(["missing", "changed", "assignment", "consent", "slot"] as const)(
    "denies %s independent evidence before either renderer",
    async (which) => {
      const { handoff, independent, options } = await prepare();
      const { input } = independent;
      const { runtime } = options;
      const [first, second] = input.submissions;
      const facts = input.history.signatures;
      let submissions = input.submissions;
      let history = input.history;
      if (which === "missing") submissions = Object.freeze([first]);
      if (which === "changed") {
        const entries = Object.freeze(
          second.draft.entries.map((entry) =>
            entry.kind === "signature"
              ? Object.freeze({ ...entry, value: "C" })
              : entry,
          ),
        );
        submissions = Object.freeze([
          first,
          Object.freeze({
            ...second,
            draft: Object.freeze({ ...second.draft, entries }),
          }),
        ]);
      }
      if (which === "assignment") {
        submissions = Object.freeze([
          first,
          Object.freeze({
            ...second,
            signature: Object.freeze({
              ...second.signature,
              assignmentId: first.signature.assignmentId,
            }),
          }),
        ]);
      }
      if (which === "consent") {
        const consent = Object.freeze({
          ...facts[0].consent,
          receiptId: id(599),
        });
        const signature = Object.freeze({
          ...facts[0].signature,
          consentReceiptId: consent.receiptId,
        });
        history = Object.freeze({
          ...history,
          signatures: Object.freeze([
            Object.freeze({ consent, signature }),
            facts[1],
          ]),
        });
        submissions = Object.freeze(
          submissions.map((row) =>
            row.signature.receiptId === signature.receiptId
              ? Object.freeze({ ...row, signature })
              : row,
          ),
        );
      }
      const clearance = vi.fn(options.clearance);
      const render = vi.fn();
      try {
        const result = await checkStandardSigningCandidate(
          handoff,
          Object.freeze({ ...input, history, submissions }),
          {
            ...options,
            documentSlot: which === "slot" ? 2 : options.documentSlot,
            clearance,
            render,
          },
        );
        expect(result).toEqual(
          which === "consent" || which === "slot"
            ? mismatch
            : { success: false, code: "invalid_submission" },
        );
        expect(clearance).not.toHaveBeenCalled();
        expect(render).not.toHaveBeenCalled();
        expect(
          readCheckedStandardSigningCandidate(result, runtime),
        ).toBeUndefined();
      } finally {
        independent.owner.revoke();
      }
    },
  );

  it("bounds supplied drafts before T17 validation or opening", async () => {
    const { fixture, handoff, independent, options } = await prepare();
    const { input } = independent;
    const [first, second] = input.submissions;
    const entries = Object.freeze([
      ...second.draft.entries,
      first.draft.entries[0],
    ]);
    const submissions = Object.freeze([
      first,
      Object.freeze({
        ...second,
        draft: Object.freeze({ ...second.draft, entries }),
      }),
    ]);
    const validate = vi.spyOn(fieldSubmissions, "validateFieldSubmission");
    const openPayload = vi.spyOn(payloads, "openEnvelopePayload");
    const clearance = vi.fn(options.clearance);
    const render = vi.fn();
    try {
      const result = await checkStandardSigningCandidate(
        handoff,
        Object.freeze({ ...input, submissions }),
        { ...options, clearance, render },
      );
      expect(result).toEqual({ success: false, code: "invalid_submission" });
      expect(validate).not.toHaveBeenCalled();
      expect(openPayload).not.toHaveBeenCalled();
      expect(clearance).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
    } finally {
      validate.mockRestore();
      openPayload.mockRestore();
      independent.owner.revoke();
      fixture.cancellation.revoke();
    }
  });

  it("denies an authenticated value change in another slot", async () => {
    const { fixture, handoff, independent, options } = await prepare({
      slot: 2,
      secondDirectorValue: "C",
    });
    const { input } = independent;
    const clearance = vi.fn(options.clearance);
    const render = vi.fn();
    try {
      expect(input.history).toEqual(fixture.input.history);
      expect(input.submissions[0].draft).toEqual(
        fixture.input.submissions[0].draft,
      );
      const result = await checkStandardSigningCandidate(handoff, input, {
        ...options,
        clearance,
        render,
      });
      expect(result).toEqual(mismatch);
      expect(clearance).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      expect(
        readCheckedStandardSigningCandidate(result, options.runtime),
      ).toBeUndefined();
    } finally {
      independent.owner.revoke();
    }
  });

  const changes = [
    "mark",
    "structure",
    "reservation",
    "coverage",
    "background",
  ];
  it.each(changes)(
    "rejects changed %s without rendering the candidate",
    async (which) => {
      const { handoff, independent, options } = await prepare();
      const original =
        candidates.readStandardSigningCandidateForReadback(handoff);
      assert(original);
      const { artifact } = original;
      const file = Buffer.from(await artifact.pdf.arrayBuffer());
      if (which === "mark") {
        const mask = Buffer.from(masks.other, "base64");
        const offset = file.indexOf(mask);
        assert(offset > 0);
        file.fill(0, offset, offset + mask.length);
      }
      if (which === "structure") {
        const offset = file.indexOf("/CropBox");
        assert(offset > 0);
        file.write("/CaseBox", offset);
      }
      if (which === "reservation") {
        file[artifact.coverage.reservation.start + 1] = 49;
      }
      const claim = Object.freeze({
        ...artifact,
        pdf: Object.freeze(new Blob([Uint8Array.from(file)])),
        coverage:
          which === "coverage"
            ? Object.freeze({
                ...artifact.coverage,
                coveredSha256: "0".repeat(64),
              })
            : artifact.coverage,
        originalBackground:
          which === "background"
            ? Object.freeze(
                new Blob([new Uint8Array(artifact.originalBackground.size)]),
              )
            : artifact.originalBackground,
      });
      const read = vi
        .spyOn(candidates, "readStandardSigningCandidateForReadback")
        .mockReturnValue(Object.freeze({ ...original, artifact: claim }));
      const render = vi.fn();
      try {
        expect(
          await checkStandardSigningCandidate(handoff, independent.input, {
            ...options,
            render,
          }),
        ).toEqual(which === "background" ? mismatch : verificationFailed);
        expect(render).not.toHaveBeenCalled();
      } finally {
        read.mockRestore();
        independent.owner.revoke();
      }
    },
  );

  const faults = ["missing ink", "late pixel", "changed runtime", "cancelled"];
  it.each(faults)("clears all observations and denies %s", async (which) => {
    const { fixture, handoff, independent, options } = await prepare();
    const { runtime } = options;
    const pairs: ReturnType<typeof observe>[] = [];
    const render: Options["render"] = async (request, signal) => {
      const pair = observe(request, {
        omitSecondDirector: which === "missing ink",
      });
      pairs.push(pair);
      if (request.pageNumber === 2) {
        if (which === "late pixel") pair.marked[pair.marked.length - 4] = 254;
        if (which === "changed runtime") {
          pair.observation.markedObserved.runtime = {};
        }
        if (which === "cancelled") {
          fixture.cancellation.revoke();
          expect(signal.aborted).toBe(true);
        }
      }
      return pair.observation;
    };
    const run = { ...options, render };
    const result = await checkStandardSigningCandidate(
      handoff,
      independent.input,
      run,
    );
    const expected = which === "cancelled" ? unavailable : renderMismatch;
    expect(result).toEqual(expected);
    expect(pairs).toHaveLength(which === "missing ink" ? 1 : 2);
    for (const { background, marked } of pairs) {
      for (const bytes of [background, marked]) {
        const cleared = bytes.byteLength === 0 || bytes.every((n) => n === 0);
        expect(cleared).toBe(true);
      }
    }
    const checked = readCheckedStandardSigningCandidate(result, runtime);
    expect(checked).toBeUndefined();
    expect(independent.owner.signal.aborted).toBe(true);
  });

  it("revokes completed evidence on a different runtime", async () => {
    const { handoff, independent, options } = await prepare();
    const result = await checkStandardSigningCandidate(
      handoff,
      independent.input,
      {
        ...options,
        render: async (request) => observe(request).observation,
      },
    );
    assert(result.success);
    expect(readCheckedStandardSigningCandidate(result, {})).toBeUndefined();
    expect(independent.owner.signal.aborted).toBe(true);
    expect(
      readCheckedStandardSigningCandidate(result, options.runtime),
    ).toBeUndefined();
  });

  it("charges approvals, masks and native digest inputs", async () => {
    const measure = await standardDrawingFixture();
    const { handoff } = await write(measure);
    const artifact = handoff.read();
    assert(artifact);
    const backgrounds = measure.fresh.documents.reduce(
      (sum, { pdf }) => sum + pdf.size,
      0,
    );
    const structuralBytes =
      6 * artifact.pdf.size +
      artifact.originalBackground.size +
      backgrounds +
      5 * PDF_SEAL_TOKEN_LENGTH +
      2 * readbackChunkBytes;
    const operations =
      expectedPageOne +
      expectedPageTwo +
      expectedOtherDocument +
      "q\n23.5009765625 284.5009765625 24.498046875 15.9990234375 re W n\n" +
      "0 g\n6 0 0 12 25.5 286.500001 cm\n/M1 Do\nQ\n";
    const stencils = [...firstPage, ...secondPage, ...otherSlot].reduce(
      (sum, [, , , , mask]) => sum + Buffer.byteLength(mask, "base64"),
      0,
    );
    const digestFootprints = [...firstPage, ...secondPage].reduce(
      (sum, [, , , width]) => sum + 4 * width * 24,
      0,
    );
    const exact =
      structuralBytes +
      approvalWorkingBytes(measure.input) +
      2 * operations.length +
      stencils +
      8 * slotPixels +
      digestFootprints +
      3 * (4 * 801 * 610);

    for (const deficit of [1, 0]) {
      const { handoff, independent, options } = await prepare();
      const render = vi.fn(
        async (request: SigningMarkRenderRequest) =>
          observe(request).observation,
      );
      try {
        const result = await checkStandardSigningCandidate(
          handoff,
          independent.input,
          {
            ...options,
            budget: { ...budget, remainingWorkingBytes: exact - deficit },
            render,
          },
        );
        if (deficit) {
          expect(result).toEqual({ success: false, code: "processing_limit" });
          expect(render).not.toHaveBeenCalled();
        } else {
          expect(result.success).toBe(true);
          expect(render).toHaveBeenCalledTimes(2);
        }
      } finally {
        independent.owner.revoke();
      }
    }
  });

  it("rejects low working bytes before opening entered fields", async () => {
    const { handoff, independent, options } = await prepare();
    const openPayload = vi.spyOn(payloads, "openEnvelopePayload");
    const clearance = vi.fn(options.clearance);
    const render = vi.fn();
    try {
      const result = await checkStandardSigningCandidate(
        handoff,
        independent.input,
        {
          ...options,
          budget: { ...budget, remainingWorkingBytes: 1 },
          clearance,
          render,
        },
      );
      expect(result).toEqual({ success: false, code: "processing_limit" });
      expect(openPayload).not.toHaveBeenCalled();
      expect(clearance).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
      expect(independent.owner.signal.aborted).toBe(true);
    } finally {
      openPayload.mockRestore();
      independent.owner.revoke();
    }
  });

  it("rejects a one-byte approval deficit before payload opening", async () => {
    const measured = await prepare();
    const artifact = measured.handoff.read();
    assert(artifact);
    const { normalized, review, signal } = measured.independent.input;
    const backgrounds = readSigningFieldBackgrounds(
      normalized,
      review,
      signal,
      "standard",
    );
    assert(backgrounds);
    const backgroundBytes = backgrounds.reduce(
      (sum, { pdf }) => sum + pdf.size,
      0,
    );
    const measuredPages = [500 * 602, 801 * 610, 40 * 40];
    const images = backgrounds.flatMap(({ images }) => images);
    const clearanceScratch = Math.max(
      ...images.map(({ size }, index) => 10 * measuredPages[index] + size),
    );
    const resident =
      artifact.pdf.size + artifact.originalBackground.size + backgroundBytes;
    const readbackScratch =
      5 * artifact.pdf.size +
      5 * PDF_SEAL_TOKEN_LENGTH +
      2 * readbackChunkBytes;
    const outer = resident + Math.max(clearanceScratch, readbackScratch);
    const exact = outer + approvalWorkingBytes(measured.independent.input);
    measured.independent.owner.revoke();
    measured.fixture.cancellation.revoke();

    for (const deficit of [1, 0]) {
      const { fixture, handoff, independent, options } = await prepare();
      const openPayload = vi.spyOn(payloads, "openEnvelopePayload");
      const clearance = vi.fn(options.clearance);
      const render = vi.fn();
      try {
        const result = await checkStandardSigningCandidate(
          handoff,
          independent.input,
          {
            ...options,
            budget: { ...budget, remainingWorkingBytes: exact - deficit },
            clearance,
            render,
          },
        );
        expect(result).toEqual({ success: false, code: "processing_limit" });
        expect(render).not.toHaveBeenCalled();
        if (deficit) {
          expect(openPayload).not.toHaveBeenCalled();
          expect(clearance).not.toHaveBeenCalled();
        } else {
          // The exact approval allowance passes the outer gate and permits
          // authentication. Later stages still need their own allowance.
          expect(openPayload).toHaveBeenCalledTimes(
            independent.input.submissions.length,
          );
        }
      } finally {
        openPayload.mockRestore();
        independent.owner.revoke();
        fixture.cancellation.revoke();
      }
    }
  });

  it.each(["pixels", "pages", "objects"] as const)(
    "denies exhausted %s before handing off candidate pixels",
    async (which) => {
      const { handoff, independent, options } = await prepare();
      const render = vi.fn();
      const result = await checkStandardSigningCandidate(
        handoff,
        independent.input,
        {
          ...options,
          budget: {
            ...budget,
            remainingSetObjects:
              which === "objects" ? 18 : budget.remainingSetObjects,
          },
          remainingRenderPages:
            options.remainingRenderPages - Number(which === "pages"),
          remainingRenderPixels:
            options.remainingRenderPixels - Number(which === "pixels"),
          render,
        },
      );
      expect(result).toEqual({ success: false, code: "processing_limit" });
      expect(render).not.toHaveBeenCalled();
      expect(independent.owner.signal.aborted).toBe(true);
    },
  );
});

type SetOptions = Parameters<typeof stageStandardSigningSet>[1];

async function setFixture() {
  const fixture = await standardDrawingFixture({
    routing: "serial",
    reverse: true,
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
    journalHead: "a".repeat(64),
    history: input.history,
    reviewCommitment: input.history.signatures[0].signature.reviewCommitment,
    deadline: performance.now() + 15_000,
    owner: owner.signal,
    slots,
  });
  const runtime = Object.freeze({});
  const render = vi.fn(
    async (request: SigningMarkRenderRequest) => observe(request).observation,
  );
  type SetSelection = Parameters<SetOptions["open"]>[0];
  const open = vi.fn(async ({ signal, reopen }: SetSelection) => ({
    attempt,
    input: await fixture.openIndependent(signal, undefined, reopen),
  }));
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

describe("private standard signing set", () => {
  it("checks two directors and two PDFs before staging the set", async () => {
    const { owner, options, attempt, runtime, slots, render, open } =
      await setFixture();
    const clearance = vi.fn(
      async (...args: Parameters<SetOptions["clearance"]>) => {
        expect(args[2]).toBe(runtime);
        return options.clearance(args[0]);
      },
    );
    try {
      const result = await stageStandardSigningSet(writer, {
        ...options,
        clearance,
      });
      assert(result.success, result.success ? undefined : result.code);
      expect(result).toEqual({ success: true });
      expect(await stageStandardSigningSet(writer, options)).toEqual(
        unavailable,
      );
      const replay = vi.fn();
      const forged = { success: true };
      expect(
        readStagedStandardSigningSet(forged, attempt, runtime, replay),
      ).toBeUndefined();

      const consumed = await readStagedStandardSigningSet(
        result,
        attempt,
        runtime,
        async (evidence) => {
          expect(evidence.attemptId).toBe(attempt.attemptId);
          expect(evidence.journalHead).toBe(attempt.journalHead);
          const checkedSlots = evidence.slots.map(
            ({ pixels }) => pixels.documentSlot,
          );
          expect(checkedSlots).toEqual([1, 2]);
          expect(open.mock.calls).toHaveLength(4);
          const [write, readback, nextWrite] = open.mock.calls.map(
            ([selection]) => selection,
          );
          const firstBytes = evidence.slots[0].usage.bytes;
          expect(nextWrite.remainingWorkingBytes).toBeLessThan(
            write.remainingWorkingBytes - 2 * firstBytes,
          );
          expect(readback.remainingWorkingBytes).toBeLessThan(
            write.remainingWorkingBytes - firstBytes,
          );
          expect(clearance).toHaveBeenCalledTimes(12);
          expect(render).toHaveBeenCalledTimes(3);
          for (const [index, checked] of evidence.slots.entries()) {
            const slot = slots[index];
            const pages = render.mock.calls
              .map(([request]) => request)
              .filter(({ documentSlot }) => documentSlot === slot.documentSlot);
            expect(checked.pixels).toMatchObject({
              ...slot,
              pages: pages.map((request) => observe(request).expected),
            });
            expect(checked).not.toHaveProperty("pdf");
            const bytes = await checked.readPdf();
            assert(bytes);
            expect(await checked.readPdf()).toBeUndefined();
            expect(checked.coverage.fileSha256).toBe(digest(bytes));
            for (const { marked } of pages) {
              const rendered = new Uint8Array(await marked.pdf.arrayBuffer());
              expect(digest(rendered)).toBe(checked.coverage.fileSha256);
            }
            const { reservation } = checked.coverage;
            const token = bytes.subarray(reservation.start, reservation.end);
            expect(Buffer.from(token).toString()).toBe(
              `<${"0".repeat(PDF_SEAL_TOKEN_LENGTH - 2)}>`,
            );
            expect(checked.coverage.tokenSha256).toBe(digest(token));
            const covered = Buffer.concat([
              bytes.subarray(0, reservation.start),
              bytes.subarray(reservation.end),
            ]);
            expect(checked.coverage.coveredSha256).toBe(digest(covered));
          }
          expect(
            readStagedStandardSigningSet(result, attempt, runtime, replay),
          ).toBeUndefined();
          expect(evidence.isCurrent()).toBe(true);
        },
      );
      expect(consumed).toBe(true);
      expect(owner.signal.aborted).toBe(true);
      expect(replay).not.toHaveBeenCalled();
    } finally {
      owner.revoke();
    }
  });

  it("keeps a second attempt out of the same artifact process", async () => {
    const first = await setFixture();
    const second = await setFixture();
    try {
      const pending = stageStandardSigningSet(writer, first.options);
      expect(await stageStandardSigningSet(writer, second.options)).toEqual(
        unavailable,
      );
      expect(second.open).not.toHaveBeenCalled();
      expect((await pending).success).toBe(true);
    } finally {
      first.owner.revoke();
      second.owner.revoke();
    }
  });

  it("holds the process lease until cancelled work settles", async () => {
    const first = await setFixture();
    const second = await setFixture();
    let finish = () => {};
    const gate = new Promise<void>((resolve) => {
      finish = () => resolve();
    });
    try {
      const pending = stageStandardSigningSet(writer, {
        ...first.options,
        async open() {
          await gate;
          throw new Error("Synthetic cancelled input load");
        },
      });
      first.owner.revoke();
      expect(await stageStandardSigningSet(writer, second.options)).toEqual(
        unavailable,
      );
      expect(second.open).not.toHaveBeenCalled();
      finish();
      expect(await pending).toEqual(unavailable);
      const replacement = await stageStandardSigningSet(writer, second.options);
      expect(replacement.success).toBe(true);
    } finally {
      finish();
      first.owner.revoke();
      second.owner.revoke();
    }
  });

  const slotChanges = [
    "missing",
    "extra",
    "duplicate",
    "reordered",
    "substituted",
  ] as const;
  it.each(slotChanges)("denies a %s slot before opening", async (change) => {
    const { options, slots, open } = await setFixture();
    const [first, second] = slots;
    const third = {
      ...second,
      documentSlot: 3,
      documentId: id(2),
      documentVersionId: id(12),
    };
    const requested = {
      missing: [first],
      extra: [first, second, third],
      duplicate: [first, { ...first, documentSlot: 2 }],
      reordered: [second, first],
      substituted: [first, { ...second, documentVersionId: id(412) }],
    };
    expect(
      await stageStandardSigningSet(writer, {
        ...options,
        slots: requested[change],
      }),
    ).toEqual(mismatch);
    expect(open).not.toHaveBeenCalled();
  });

  it("denies a getter or a mutable slot before opening", async () => {
    const { options, attempt, slots, open, owner } = await setFixture();
    const read = vi.fn(() => attempt.deadline);
    const active = Object.freeze({
      ...attempt,
      get deadline() {
        return read();
      },
    });
    const mutable = Object.freeze({
      ...attempt,
      slots: Object.freeze([{ ...slots[0] }, slots[1]]),
    });
    const unfrozenHistory = Object.freeze({
      ...attempt,
      history: { ...attempt.history },
    });
    for (const invalid of [active, mutable, unfrozenHistory]) {
      expect(
        await stageStandardSigningSet(writer, { ...options, attempt: invalid }),
      ).toEqual(mismatch);
    }
    expect(read).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    owner.revoke();
  });

  it.each(["receipt", "history", "review", "attempt", "approval"] as const)(
    "discards the entire set after a changed %s in the second slot",
    async (change) => {
      const { options, attempt, fixture, owner, render } = await setFixture();
      const opened: AbortSignal[] = [];
      const result = await stageStandardSigningSet(writer, {
        ...options,
        async open(selection) {
          const { signal, slot, reopen } = selection;
          opened.push(signal);
          const changed = slot.documentSlot === 2;
          const input = await fixture.openIndependent(
            signal,
            changed && change === "approval" ? "C" : undefined,
            reopen,
          );
          if (!changed) return { attempt, input };
          if (change === "attempt") {
            return {
              attempt: Object.freeze({ ...attempt, attemptId: id(401) }),
              input,
            };
          }
          if (change === "receipt") {
            const [first, ...rest] = input.history.signatures;
            const consent = Object.freeze({
              ...first.consent,
              receiptId: id(480),
            });
            const signature = Object.freeze({
              ...first.signature,
              consentReceiptId: consent.receiptId,
            });
            const signatures = Object.freeze([
              Object.freeze({ consent, signature }),
              ...rest,
            ]);
            const submissions = Object.freeze(
              input.submissions.map((row) =>
                row.signature.receiptId === signature.receiptId
                  ? Object.freeze({ ...row, signature })
                  : row,
              ),
            );
            return {
              attempt,
              input: Object.freeze({
                ...input,
                history: Object.freeze({ ...input.history, signatures }),
                submissions,
              }),
            };
          }
          if (change === "history") {
            return {
              attempt,
              input: Object.freeze({
                ...input,
                history: Object.freeze({ ...input.history, journalCount: 5 }),
              }),
            };
          }
          if (change === "review") {
            const altered = fixture.changedGrant();
            return {
              attempt,
              input: Object.freeze({
                ...altered,
                normalized: input.normalized,
                signal,
              }),
            };
          }
          return { attempt, input };
        },
      });
      expect(result).toEqual(mismatch);
      expect(render).toHaveBeenCalledTimes(2);
      expect(owner.signal.aborted).toBe(true);
      expect(
        opened.every(
          (signal) =>
            readPdfDrawingCancellation(signal)?.retirementSignal.aborted,
        ),
      ).toBe(true);
    },
  );

  it.each(["render", "reopen", "pixels", "objects", "process"] as const)(
    "enforces the aggregate %s allowance",
    async (limit) => {
      const { options, owner, render } = await setFixture();
      const bounds = {
        render: { remainingRenderPages: options.remainingRenderPages - 1 },
        reopen: {
          budget: {
            ...options.budget,
            remainingSetPages: options.budget.remainingSetPages - 1,
          },
        },
        pixels: { remainingPixels: options.remainingPixels - 1 },
        objects: { budget: { ...budget, remainingSetObjects: 20 } },
        process: { reservedProcessBytes: 384 * 1024 * 1024 },
      };
      expect(
        await stageStandardSigningSet(writer, { ...options, ...bounds[limit] }),
      ).toEqual({ success: false, code: "processing_limit" });
      expect(render.mock.calls.length).toBeLessThan(3);
      expect(owner.signal.aborted).toBe(true);
    },
  );

  it.each(["cancel", "runtime", "deadline"] as const)(
    "rejects late %s even after checking the first slot",
    async (change) => {
      const { options, attempt, runtime, owner } = await setFixture();
      let qualified = runtime;
      const clock =
        change === "deadline" ? vi.spyOn(performance, "now") : undefined;
      try {
        const result = await stageStandardSigningSet(writer, {
          ...options,
          current: () => ({ attempt, runtime: qualified }),
          async render(request) {
            const observation = observe(request).observation;
            if (request.documentSlot === 2) {
              if (change === "cancel") owner.revoke();
              if (change === "runtime") qualified = Object.freeze({});
              if (change === "deadline") {
                clock?.mockReturnValue(attempt.deadline);
              }
            }
            return observation;
          },
        });
        expect(result).toEqual(unavailable);
        expect(owner.signal.aborted).toBe(true);
      } finally {
        clock?.mockRestore();
        owner.revoke();
      }
    },
  );

  it("retires the unread set when either slot owner retires", async () => {
    const { options, attempt, runtime, open } = await setFixture();
    const result = await stageStandardSigningSet(writer, options);
    assert(result.success);
    const checked = open.mock.calls[1][0];
    const owner = readPdfDrawingCancellation(checked.signal);
    assert(owner);
    owner.revoke();
    expect(
      readStagedStandardSigningSet(result, attempt, runtime, vi.fn()),
    ).toBeUndefined();
  });

  it("holds the process until the retired consumer settles", async () => {
    const first = await setFixture();
    const second = await setFixture();
    let handOff = () => {};
    let finish = () => {};
    const ready = new Promise<void>((resolve) => {
      handOff = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    try {
      const result = await stageStandardSigningSet(writer, first.options);
      assert(result.success);
      const consuming = readStagedStandardSigningSet(
        result,
        first.attempt,
        first.runtime,
        async (lease) => {
          const bytes = await lease.slots[0].readPdf();
          handOff();
          await gate;
          expect(bytes?.byteLength).toBe(0);
          expect(lease.retirementSignal.aborted).toBe(true);
          expect(lease.isCurrent()).toBe(false);
          expect(await lease.slots[1].readPdf()).toBeUndefined();
        },
      );
      assert(consuming);
      await ready;
      first.owner.revoke();
      expect(await stageStandardSigningSet(writer, second.options)).toEqual(
        unavailable,
      );
      expect(second.open).not.toHaveBeenCalled();
      finish();
      expect(await consuming).toBe(false);
      const replacement = await stageStandardSigningSet(writer, second.options);
      expect(replacement.success).toBe(true);
    } finally {
      finish();
      first.owner.revoke();
      second.owner.revoke();
    }
  });

  it("reserves reopen work before the loader can open a frame", async () => {
    const { options, fixture, attempt, owner } = await setFixture();
    const frame = vi.fn();
    try {
      const result = await stageStandardSigningSet(writer, {
        ...options,
        budget: { ...options.budget, remainingSetPages: 2 },
        async open({ signal, reopen }) {
          const input = await fixture.openIndependent(
            signal,
            undefined,
            (selection, openSlot) =>
              reopen(selection, (...args) => {
                frame();
                return openSlot(...args);
              }),
          );
          return { attempt, input };
        },
      });
      expect(result).toEqual({ success: false, code: "processing_limit" });
      expect(frame).not.toHaveBeenCalled();
    } finally {
      owner.revoke();
    }
  });

  it("rechecks the runtime during a digest after rendering", async () => {
    const { options, attempt, runtime, owner } = await setFixture();
    let qualified = runtime;
    let renderingFinished = false;
    let digests = 0;
    const digestBytes = crypto.subtle.digest.bind(crypto.subtle);
    const digestSpy = vi
      .spyOn(crypto.subtle, "digest")
      .mockImplementation(async (algorithm, bytes) => {
        const digest = await digestBytes(algorithm, bytes);
        if (renderingFinished) {
          digests += 1;
          qualified = Object.freeze({});
        }
        return digest;
      });
    try {
      const result = await stageStandardSigningSet(writer, {
        ...options,
        current: () => ({ attempt, runtime: qualified }),
        async render(request) {
          const observation = observe(request).observation;
          if (request.documentSlot === 2) renderingFinished = true;
          return observation;
        },
      });
      expect(result).toEqual(unavailable);
      expect(digests).toBe(1);
      expect(owner.signal.aborted).toBe(true);
    } finally {
      digestSpy.mockRestore();
      owner.revoke();
    }
  });
});
