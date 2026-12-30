// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import {
  fixture as commitmentFixture,
  storedReview,
} from "../review-commitment.fixture.ts";
import { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import {
  expectedOtherDocument,
  expectedPageOne,
  expectedPageTwo,
  masks,
  whiteRender,
  writer,
} from "./signing-mark-preview.fixture.ts";
import {
  prepareMarkWriter,
  readMarkWriterBudget,
} from "./signing-mark-writer-document.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import { createStandardSigningMarkDrawingJob } from "./standard-signing-mark-drawing.ts";
import { pdfStreamLimits } from "./streams.ts";

const otherMark =
  "q\n23.5009765625 284.5009765625 24.498046875 15.9990234375 re W n\n" +
  "0 g\n6 0 0 12 25.5 286.500001 cm\n/M1 Do\nQ\n";
const firstMarkEnd = expectedPageOne.indexOf("Q\n") + 2;
const combinedPageOne =
  expectedPageOne.slice(0, firstMarkEnd) +
  otherMark +
  expectedPageOne.slice(firstMarkEnd);

type Input = Parameters<typeof createStandardSigningMarkDrawingJob>[0];

const unavailable = { success: false, code: "processing_unavailable" };
const mismatch = { success: false, code: "review_mismatch" };
const invalidSubmission = { success: false, code: "invalid_submission" };

function replaceSubmissions(input: Input, submissions: readonly unknown[]) {
  return Object.freeze({ ...input, submissions: Object.freeze(submissions) });
}

describe("complete standard signing drawing", () => {
  it.each([
    { routing: "parallel", reverse: false },
    { routing: "parallel", reverse: true },
    { routing: "serial", reverse: false },
    { routing: "serial", reverse: true },
  ] as const)(
    "uses field order under $routing routing with reverse=$reverse",
    async (options) => {
      const { input, clearance, cancellation } =
        await standardDrawingFixture(options);
      try {
        const { normalized, review, signal } = input;
        const set = readPdfFieldSetForReview(normalized, review, "standard");
        const backgrounds = readSigningFieldBackgrounds(
          normalized,
          review,
          signal,
          "standard",
        );
        const budget = readMarkWriterBudget({
          remainingSetBytes: pdfProcessingLimits.bytesPerSet,
          remainingSetPages: pdfProcessingLimits.pagesPerSet,
          remainingSetObjects: 500,
          remainingSetStreams: 500,
          remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
          remainingSetOperators: 5_000,
          remainingWorkingBytes: 4 * pdfProcessingLimits.bytesPerSet,
        });
        assert(set && backgrounds && budget?.success);
        const measure = backgrounds.map((background, index) =>
          prepareMarkWriter(
            writer,
            set.normalized,
            background,
            index + 1,
            budget.data,
          ),
        );
        const job = createStandardSigningMarkDrawingJob(input);
        assert(job.success, job.success ? undefined : job.code);
        const render = vi.fn(clearance.render);
        const usage = vi.fn<NonNullable<Parameters<typeof job.build>[1]>>(
          (documents, staged) =>
            measure.every((size, index) =>
              Boolean(size(documents.get(index), staged)),
            ),
        );
        const result = await job.build(
          { clearance: { ...clearance, render } },
          usage,
        );
        assert(result.success, result.success ? undefined : result.code);
        expect(render).toHaveBeenCalledTimes(3);
        expect(usage).toHaveBeenCalledTimes(1);
        const [documents, staged, geometry] = usage.mock.calls[0];
        expect(
          geometry.map(
            ({ reviewedOrdinal, documentIndex, page, x, y, width }) => [
              reviewedOrdinal,
              documentIndex,
              page,
              x,
              y,
              width,
            ],
          ),
        ).toEqual([
          [0, 0, 1, 4, 4, 38],
          [1, 0, 1, 51, 4, 12],
          [2, 1, 1, 4, 4, 24],
          [3, 0, 2, 4, 4, 129],
          [4, 0, 1, 4, 41, 38],
          [5, 0, 2, 165, 309, 25],
          [6, 0, 1, 154, 4, 24],
        ]);
        const operationBytes =
          combinedPageOne.length +
          expectedPageTwo.length +
          expectedOtherDocument.length;
        expect(staged).toBe(936 + 2 * operationBytes);
        expect(documents.get(0)).toMatchObject({
          streams: 8,
          operators: 48,
          streamBytes: 864 + combinedPageOne.length + expectedPageTwo.length,
        });
        expect(documents.get(1)).toMatchObject({
          streams: 2,
          operators: 8,
          streamBytes: 72 + expectedOtherDocument.length,
        });

        const drawing = result.read();
        assert(drawing);
        expect(
          drawing.documents.map(({ documentSlot, pages }) => [
            documentSlot,
            pages.map(({ pageNumber, operations, masks }) => [
              pageNumber,
              operations,
              masks.map(({ reviewedOrdinal, bytes }) => [
                reviewedOrdinal,
                Buffer.from(bytes).toString("base64"),
              ]),
            ]),
          ]),
        ).toEqual([
          [
            1,
            [
              [
                1,
                combinedPageOne,
                [
                  [0, masks.sign],
                  [1, masks.other],
                  [4, masks.text],
                  [6, masks.true],
                ],
              ],
              [
                2,
                expectedPageTwo,
                [
                  [3, masks.date],
                  [5, masks.initials],
                ],
              ],
            ],
          ],
          [2, [[1, expectedOtherDocument, [[2, masks.false]]]]],
        ]);
        expect(result.read()).toBeUndefined();
        expect(result.readForReadback()).toBeUndefined();
        expect(await job.build({ clearance })).toEqual(unavailable);
        expect(createStandardSigningMarkDrawingJob(input)).toEqual(mismatch);
        const stagedMasks = drawing.documents.flatMap(({ pages }) =>
          pages.flatMap(({ masks }) => masks),
        );
        cancellation.revoke();
        expect(stagedMasks).toHaveLength(7);
        for (const { bytes } of stagedMasks) {
          expect(bytes.every((byte) => byte === 0)).toBe(true);
        }
      } finally {
        cancellation.revoke();
      }
    },
  );

  it("joins authenticated drafts to exact committed receipts", async () => {
    const { input, cancellation } = await standardDrawingFixture();
    try {
      const [first, second] = input.submissions;
      const changed = Object.freeze({
        ...first.draft,
        entries: Object.freeze(
          first.draft.entries.map((entry) =>
            entry.kind === "signature"
              ? Object.freeze({ ...entry, value: "Z" })
              : entry,
          ),
        ),
      });
      const omitted = Object.freeze({
        ...first.draft,
        entries: Object.freeze(first.draft.entries.slice(1)),
      });
      const crossedReceipt = Object.freeze({
        ...first.signature,
        consentReceiptId: second.signature.consentReceiptId,
      });
      const { companyId, envelopeId, reviewRevisionId } = first.draft;
      const crossedFields = Object.freeze(
        sealEnvelopePayload(
          input.envelopeKey,
          {
            mode: "standard",
            companyId,
            envelopeId,
            reviewRevisionId,
            keyVersion: input.reviewInput.envelope.keyVersion,
            purpose: "entered-fields",
            resourceId: second.signature.evidenceId,
          },
          Buffer.from(JSON.stringify(first.draft), "utf8"),
        ),
      );
      for (const rows of [
        [first],
        [first, second, second],
        [first, first],
        [Object.freeze({ ...first, draft: second.draft }), second],
        [Object.freeze({ ...first, draft: changed }), second],
        [Object.freeze({ ...first, draft: omitted }), second],
        [Object.freeze({ ...first, signature: crossedReceipt }), second],
        [
          Object.freeze({ signature: first.signature, draft: first.draft }),
          second,
        ],
        [Object.freeze({ ...first, fields: second.fields }), second],
        [Object.freeze({ ...first, fields: crossedFields }), second],
        [Object.freeze({ ...first, fields: {} }), second],
      ]) {
        expect(
          createStandardSigningMarkDrawingJob(replaceSubmissions(input, rows)),
        ).toEqual(invalidSubmission);
      }
      const { signatures, journalCount } = input.history;
      for (const facts of [
        [signatures[0], signatures[0]],
        [signatures[1], signatures[0]],
        [{ ...signatures[0], consent: signatures[1].consent }, signatures[1]],
      ]) {
        expect(
          createStandardSigningMarkDrawingJob(
            Object.freeze({
              ...input,
              history: { journalCount, signatures: facts },
            }),
          ),
        ).toEqual({ success: false, code: "invalid_history" });
      }
      expect(
        createStandardSigningMarkDrawingJob(
          Object.freeze({
            ...input,
            history: { journalCount, signatures: signatures.slice(0, 1) },
          }),
        ),
      ).toEqual({ success: false, code: "standard_signatures_required" });
    } finally {
      cancellation.revoke();
    }
  });

  it("requires the complete standard stage and persisted set", async () => {
    const { input, fresh, changedGrant, cancellation } =
      await standardDrawingFixture();
    try {
      expect(createStandardSigningMarkDrawingJob(changedGrant())).toEqual(
        mismatch,
      );
      for (const normalized of [fresh, {}]) {
        expect(
          createStandardSigningMarkDrawingJob(
            Object.freeze({ ...input, normalized }),
          ),
        ).toEqual(mismatch);
      }

      const viewer = commitmentFixture("standard", "secure-send");
      expect(
        createStandardSigningMarkDrawingJob(
          Object.freeze({
            ...input,
            reviewInput: viewer,
            storedReview: storedReview(viewer),
            history: { journalCount: 0, signatures: [] },
          }),
        ),
      ).toEqual({ success: false, code: "standard_signatures_required" });

      const sealed = commitmentFixture("sealed");
      const stored = storedReview(sealed);
      const reviewCommitment = Buffer.from(stored.reviewCommitment).toString(
        "hex",
      );
      const signatures = input.history.signatures.map(
        ({ signature, consent }, index) => {
          const { assignmentId, principalId, contactVersionId } =
            sealed.assignment.assignments[index];
          const scope = {
            ...sealed.assignment.context,
            assignmentId,
            signerPrincipalId: principalId,
            contactVersionId,
            reviewCommitment,
          };
          return {
            signature: { ...signature, ...scope },
            consent: { ...consent, ...scope },
          };
        },
      );
      expect(
        createStandardSigningMarkDrawingJob(
          Object.freeze({
            ...input,
            reviewInput: sealed,
            storedReview: stored,
            history: { journalCount: 4, signatures },
          }),
        ),
      ).toEqual({ success: false, code: "standard_signatures_required" });
    } finally {
      cancellation.revoke();
    }
  });

  it("rejects a different frame for the same review and PDF", async () => {
    const { input, cancellation } = await standardDrawingFixture({
      differentFrame: true,
    });
    try {
      expect(createStandardSigningMarkDrawingJob(input)).toEqual(mismatch);
    } finally {
      cancellation.revoke();
    }
  });

  it("preflights the cumulative mask budget", async () => {
    const { input, clearance, cancellation } = await standardDrawingFixture();
    try {
      const job = createStandardSigningMarkDrawingJob(input);
      assert(job.success);
      const preflight = vi.fn(() => true);
      expect(
        await job.build(
          {
            clearance,
            budget: {
              remainingMaskBytes: 900,
              remainingObjects: 2 * pdfStreamLimits.streams,
              remainingOperators: 2 * pdfSourceOperatorLimits.operators,
              remainingStreamBytes: 2 * pdfStreamLimits.rawBytes,
            },
          },
          preflight,
        ),
      ).toEqual({ success: false, code: "processing_limit" });
      expect(preflight).not.toHaveBeenCalled();
      expect(await job.build({ clearance })).toEqual(unavailable);
    } finally {
      cancellation.revoke();
    }
  });

  it.each([
    { decision: "omitted", approve: undefined },
    { decision: "denied", approve: () => false },
    { decision: "undefined", approve: () => undefined },
    { decision: "truthy", approve: () => 1 },
  ])(
    "requires affirmative writer preflight when the decision is $decision",
    async ({ approve }) => {
      const { input, clearance, cancellation } =
        await standardDrawingFixture();
      try {
        const job = createStandardSigningMarkDrawingJob(input);
        assert(job.success);
        const preflight = vi.fn(() => approve?.() as boolean);
        const result = approve
          ? await job.build({ clearance }, preflight)
          : await job.build({ clearance });
        expect(result).toEqual({ success: false, code: "processing_limit" });
        expect(preflight).toHaveBeenCalledTimes(approve ? 1 : 0);
        expect(cancellation.signal.aborted).toBe(true);
        expect(await job.build({ clearance }, () => true)).toEqual(unavailable);
      } finally {
        cancellation.revoke();
      }
    },
  );

  it("rejects ink in the second signer's field", async () => {
    const { input, clearance, cancellation } = await standardDrawingFixture();
    try {
      const job = createStandardSigningMarkDrawingJob(input);
      assert(job.success);
      const render = vi.fn(
        async (request: Parameters<typeof whiteRender>[0]) => {
          const observation = whiteRender(request);
          observation.rgba[4 * 50] = 254;
          return observation;
        },
      );
      const preflight = vi.fn(() => true);
      expect(
        await job.build({ clearance: { ...clearance, render } }, preflight),
      ).toEqual({ success: false, code: "background_not_white" });
      expect(render).toHaveBeenCalledTimes(1);
      expect(preflight).not.toHaveBeenCalled();
    } finally {
      cancellation.revoke();
    }
  });

  it("cancels the renderer and clears its transfer on revocation", async () => {
    const { input, clearance, cancellation } = await standardDrawingFixture();
    const job = createStandardSigningMarkDrawingJob(input);
    assert(job.success);
    let started: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    let observation: ReturnType<typeof whiteRender> | undefined;
    const render = vi.fn(
      (request: Parameters<typeof whiteRender>[0], signal: AbortSignal) => {
        const owned = whiteRender(request);
        observation = owned;
        started();
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve(owned), {
            once: true,
          });
        });
      },
    );
    try {
      const pending = job.build({ clearance: { ...clearance, render } });
      await entered;
      cancellation.revoke();
      expect(await pending).toEqual(unavailable);
      expect(render).toHaveBeenCalledTimes(1);
      expect(observation?.rgba.every((byte) => byte === 0)).toBe(true);
    } finally {
      cancellation.revoke();
    }
  });
});
