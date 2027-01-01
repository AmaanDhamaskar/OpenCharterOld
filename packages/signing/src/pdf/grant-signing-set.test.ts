// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
import { grantJournalFixture } from "../grant-recipient-journal-progress.fixture.ts";
import * as grantProgress from "../grant-recipient-journal-progress.ts";
import { grantOcfIdMaxLength } from "../grant-signing-coverage.ts";
import { kinds, type Kind } from "../review-grant-link.fixture.ts";
import { verifyGrantInstrumentFields } from "./grant-instrument-fields.ts";
import {
  protectGrantDraft,
  reviewWithGrantOrigin,
} from "./grant-signing.fixture.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { openStandardReviewRenditionSet } from "./review-rendition-set.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import { createGrantSigningCandidateJob } from "./standard-signing-candidate.ts";
import { checkGrantSigningCandidate } from "./standard-signing-readback.ts";
import {
  budget,
  digest,
  observe,
  standardSetFixture,
} from "./standard-signing-set.fixture.ts";
import {
  readLiveGrantSigningSet,
  readLiveStandardSigningSet,
  readStagedGrantSigningSet,
  readStagedStandardSigningSet,
  stageGrantSigningSet,
  stageStandardSigningSet,
} from "./standard-signing-set.ts";

type Options = Parameters<typeof stageGrantSigningSet>[1];
type Selection = Parameters<Options["open"]>[0];
const mismatch = { success: false, code: "review_mismatch" };

async function fixture(
  kind: Kind,
  wrongVersion = false,
  ocfIds?: Parameters<typeof reviewWithGrantOrigin>[2],
) {
  const standard = await standardSetFixture({
    routing: kind === "posted-equity-grant" ? "parallel" : "serial",
    signSecondDocument: true,
  });
  const { input, keyVersion } = standard.fixture;
  const { envelopeKey } = input;
  const { linked, origin } = reviewWithGrantOrigin(
    input.reviewInput,
    kind,
    ocfIds,
  );
  const journal = grantJournalFixture(linked, origin);
  const drafts = journal.assignmentIds.map((assignmentId) => {
    const { signature } = journal.sign(assignmentId);
    const submitted = input.submissions.find(
      ({ draft }) => draft.recipientId === assignmentId,
    );
    assert(submitted);
    return { signature, draft: submitted.draft };
  });
  const submitted = drafts.map(({ signature, draft }) =>
    protectGrantDraft(signature, draft, keyVersion, envelopeKey),
  );
  const index = drafts.findIndex(({ draft }) =>
    draft.entries.some(({ fieldId }) => fieldId === id(30)),
  );
  const signer = drafts[index];
  assert(signer);
  function replace(omitInstrument: boolean) {
    return submitted.map((row, rowIndex) =>
      rowIndex === index
        ? protectGrantDraft(
            signer.signature,
            {
              ...signer.draft,
              entries: signer.draft.entries.filter(
                ({ fieldId }) => !omitInstrument || fieldId !== id(30),
              ),
            },
            keyVersion,
            envelopeKey,
          )
        : row,
    );
  }
  const checkpoint = journal.checkpoint();
  const records = {
    reviewInput: linked,
    storedReview: journal.stored,
    checkpoint,
    rows: journal.rows,
    history: journal.history(),
    submissions: submitted,
    envelopeKey,
  };
  const selectedOrigin = structuredClone(origin);
  if (wrongVersion) {
    selectedOrigin.binding.sources.instrument.documentVersionId = id(99);
  }
  const attempt = Object.freeze({
    ...standard.attempt,
    selectedOrigin,
    history: structuredClone(records.history),
    journalHead: checkpoint.head,
    reviewCommitment: signer.signature.reviewCommitment,
  });
  const { owner, runtime, slots } = standard;
  const renditions = slots.map(({ documentSlot }) =>
    standard.fixture.loadPreviewSlot(documentSlot),
  );
  const open = vi.fn(async ({ signal, reopen }: Selection) => ({
    attempt,
    input: Object.freeze({
      ...structuredClone(records),
      signal,
      review: input.review,
      normalized: await reopen(
        {
          review: input.review,
          verifiedAssignment: {
            context: linked.assignment.context,
            grantReview: input.review,
          },
          expectedSlots: renditions.map(({ slot }) => slot),
          signal,
        },
        async ({ documentSlot }, openSlot) => {
          const { slot, frame, key } = renditions[documentSlot - 1];
          return openSlot(slot, frame, key);
        },
      ),
    }),
  }));
  const render = vi.fn(async (request: Parameters<Options["render"]>[0]) => {
    return observe(request, { signedConsent: true }).observation;
  });
  const options: Options = {
    ...standard.options,
    attempt,
    current: () => ({ attempt, runtime }),
    open,
    render,
  };
  return {
    attempt,
    open,
    options,
    owner,
    records,
    render,
    replace,
    runtime,
    slots,
    standard,
    dispose() {
      owner.revoke();
      standard.fixture.cancellation.revoke();
    },
  };
}

describe("private grant signing set", () => {
  it.each(kinds)("checks both marked PDFs for %s", async (kind) => {
    const run = await fixture(kind);
    const { attempt, open, options, records, render, runtime, slots } = run;
    let lease: object | undefined;
    try {
      const proof = verifyGrantInstrumentFields({
        ...records,
        selectedOrigin: attempt.selectedOrigin,
      });
      assert(proof.success);
      const result = await stageGrantSigningSet(writer, options);
      assert(result.success, result.success ? undefined : result.code);
      expect(result).toEqual({ success: true });
      const phases = open.mock.calls.map(([{ slot, phase }]) => [
        slot.documentSlot,
        phase,
      ]);
      expect(phases).toEqual([
        [1, "write"],
        [1, "readback"],
        [2, "write"],
        [2, "readback"],
      ]);
      const ignore = vi.fn();
      expect(
        readStagedStandardSigningSet(result, attempt, runtime, ignore),
      ).toBeUndefined();

      const consumed = await readStagedGrantSigningSet(
        result,
        attempt,
        runtime,
        async (set) => {
          lease = set;
          expect(readLiveStandardSigningSet(set)).toBeUndefined();
          expect(readLiveGrantSigningSet(set)).toMatchObject({
            set,
            grantBinding: proof.binding,
            runtime,
            attempt: {
              attemptId: attempt.attemptId,
              journalHead: attempt.journalHead,
            },
          });
          const checkedSlots = set.slots.map(
            ({ pixels }) => pixels.documentSlot,
          );
          expect(checkedSlots).toEqual([1, 2]);
          for (const [index, checked] of set.slots.entries()) {
            const slot = slots[index];
            const requests = render.mock.calls
              .map(([request]) => request)
              .filter(({ documentSlot }) => documentSlot === slot.documentSlot);
            const pages = requests.map(
              (request) => observe(request, { signedConsent: true }).expected,
            );
            expect(checked.pixels).toMatchObject({ ...slot, pages });
            const transferred = await checked.transferPdf((source) => {
              const bytes = Uint8Array.from(
                { length: source.byteLength },
                (_, offset) => {
                  const byte = source.byteAt(offset);
                  assert(byte !== undefined);
                  return byte;
                },
              );
              try {
                expect(digest(bytes)).toBe(checked.coverage.fileSha256);
              } finally {
                bytes.fill(0);
              }
            });
            expect(transferred).toBe(true);
          }
        },
      );
      expect(consumed).toBe(true);
      assert(lease);
      expect(readLiveGrantSigningSet(lease)).toBeUndefined();
    } finally {
      run.dispose();
    }
  });

  it.each(["write", "readback"] as const)(
    "reserves long grant review encodings before T278 during %s",
    async (phase) => {
      const run = await fixture("posted-equity-grant", false, {
        transactionId: "T".repeat(grantOcfIdMaxLength),
        securityId: "S".repeat(grantOcfIdMaxLength),
        issuerId: "I".repeat(grantOcfIdMaxLength),
        stakeholderId: "H".repeat(grantOcfIdMaxLength),
      });
      const writing = createPdfDrawingCancellation();
      const reading = createPdfDrawingCancellation();
      const checkReview = vi.spyOn(
        grantProgress,
        "readGrantRecipientJournalProgressSnapshot",
      );
      const limited = { success: false, code: "processing_limit" };
      const { attempt, options, records, runtime, slots } = run;
      const slot = slots[0];
      const available = 8 * 1024 * 1024;
      function reopen(phase: Selection["phase"], signal: AbortSignal) {
        return run.open({
          attempt,
          slot,
          phase,
          signal,
          remainingWorkingBytes: available,
          reopen: openStandardReviewRenditionSet,
        });
      }

      try {
        const proof = verifyGrantInstrumentFields({
          ...records,
          selectedOrigin: attempt.selectedOrigin,
        });
        assert(proof.success);
        checkReview.mockClear();

        const source = await reopen("write", writing.signal);
        const job = createGrantSigningCandidateJob(writer, source.input, {
          frozen: attempt,
          reserveApprovalWorkingBytes: (bytes) =>
            phase !== "write" || bytes <= available,
          approve: (binding) => binding === proof.binding,
          measureCandidate: () => undefined,
          reserveObjects: () => true,
          requireCurrent: () => undefined,
        });
        if (phase === "write") {
          expect(job).toEqual(limited);
          expect(checkReview).not.toHaveBeenCalled();
          return;
        }

        assert(job.success);
        const handoff = await job.write({
          ...slot,
          budget: options.budget,
          clearance: run.standard.fixture.clearance,
        });
        assert(handoff.success);
        expect(checkReview).toHaveBeenCalledTimes(1);
        checkReview.mockClear();

        const independent = await reopen("readback", reading.signal);
        const clearance = vi.fn(run.standard.fixture.clearance.render);
        const result = await checkGrantSigningCandidate(
          handoff,
          independent.input,
          {
            ...slot,
            frozen: attempt,
            budget: { ...budget, remainingWorkingBytes: available },
            runtime,
            deadline: attempt.deadline,
            remainingRenderPages: options.remainingRenderPages,
            remainingRenderPixels: options.remainingPixels,
            clearance,
            render: run.render,
          },
        );
        expect(result).toEqual(limited);
        expect(checkReview).not.toHaveBeenCalled();
        expect(clearance).not.toHaveBeenCalled();
        expect(run.render).not.toHaveBeenCalled();
      } finally {
        checkReview.mockRestore();
        reading.revoke();
        writing.revoke();
        run.dispose();
      }
    },
  );

  it.each(kinds)("rejects a wrong instrument version for %s", async (kind) => {
    const run = await fixture(kind, true);
    try {
      expect(await stageGrantSigningSet(writer, run.options)).toEqual(mismatch);
      expect(run.render).not.toHaveBeenCalled();
    } finally {
      run.dispose();
    }
  });

  it.each(kinds)("requires an instrument signature for %s", async (kind) => {
    const run = await fixture(kind);
    const submissions = run.replace(true);
    try {
      const result = await stageGrantSigningSet(writer, {
        ...run.options,
        async open(selection) {
          const loaded = await run.open(selection);
          return {
            ...loaded,
            input: Object.freeze({ ...loaded.input, submissions }),
          };
        },
      });
      expect(result).toEqual(mismatch);
      expect(run.render).not.toHaveBeenCalled();
    } finally {
      run.dispose();
    }
  });

  it("rejects another valid wrapper at independent readback", async () => {
    const run = await fixture("posted-equity-grant");
    const { selectedOrigin } = run.attempt;
    try {
      const submissions = run.replace(false);
      const alternate = verifyGrantInstrumentFields({
        ...run.records,
        submissions,
        selectedOrigin,
      });
      const original = verifyGrantInstrumentFields({
        ...run.records,
        selectedOrigin,
      });
      assert(alternate.success && original.success);
      expect(alternate.binding).not.toBe(original.binding);
      const result = await stageGrantSigningSet(writer, {
        ...run.options,
        async open(selection) {
          const loaded = await run.open(selection);
          if (selection.phase === "write") return loaded;
          return {
            ...loaded,
            input: Object.freeze({ ...loaded.input, submissions }),
          };
        },
      });
      expect(result).toEqual(mismatch);
      expect(run.render).not.toHaveBeenCalled();
    } finally {
      run.dispose();
    }
  });

  it("denies a legacy grant input and a crossed attempt", async () => {
    const run = await fixture("pending-equity-grant");
    const { attempt } = run;
    try {
      const legacy = await stageStandardSigningSet(writer, {
        ...run.standard.options,
        attempt,
      });
      expect(legacy).toEqual(mismatch);
      const result = await stageGrantSigningSet(writer, {
        ...run.options,
        async open(selection) {
          const loaded = await run.open(selection);
          return {
            ...loaded,
            attempt: selection.phase === "readback" ? { ...attempt } : attempt,
          };
        },
      });
      expect(result).toEqual(mismatch);
    } finally {
      run.dispose();
    }
  });

  it("retires the lease when the active runtime changes", async () => {
    const run = await fixture("pending-equity-grant");
    const { attempt, owner, runtime } = run;
    let current = runtime;
    try {
      const result = await stageGrantSigningSet(writer, {
        ...run.options,
        current: () => ({ attempt, runtime: current }),
      });
      assert(result.success, result.success ? undefined : result.code);
      const consumed = await readStagedGrantSigningSet(
        result,
        attempt,
        runtime,
        async (set) => {
          expect(readLiveGrantSigningSet(set)).toBeDefined();
          current = Object.freeze({});
          expect(readLiveGrantSigningSet(set)).toBeUndefined();
          const receive = vi.fn();
          expect(await set.slots[0].transferPdf(receive)).toBe(false);
          expect(receive).not.toHaveBeenCalled();
        },
      );
      expect(consumed).toBe(false);
      expect(owner.signal.aborted).toBe(true);
    } finally {
      run.dispose();
    }
  });

  it("retires the set when the second candidate fails", async () => {
    const run = await fixture("posted-equity-grant");
    const { attempt, owner, runtime } = run;
    try {
      const visited: number[] = [];
      const result = await stageGrantSigningSet(writer, {
        ...run.options,
        async render(request) {
          visited.push(request.documentSlot);
          return observe(request, {
            signedConsent: true,
            onlySecondDirector: request.documentSlot === 2,
          }).observation;
        },
      });
      expect(visited).toEqual([1, 1, 2]);
      expect(result).toEqual({ success: false, code: "render_mismatch" });
      expect(owner.signal.aborted).toBe(true);
      const receive = vi.fn();
      expect(
        readStagedGrantSigningSet(result, attempt, runtime, receive),
      ).toBeUndefined();
    } finally {
      run.dispose();
    }
  });
});
