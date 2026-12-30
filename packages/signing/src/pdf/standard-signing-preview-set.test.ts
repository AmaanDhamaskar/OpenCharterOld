// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import {
  createStandardSigningPreviewDraft,
  type PreviewAuthority,
} from "./standard-signing-preview-authority.ts";
import {
  readStagedStandardSigningPreviewSet,
  stageStandardSigningPreviewSet,
} from "./standard-signing-preview-set.ts";
import {
  budget,
  observe,
  wholeSetPixels,
} from "./standard-signing-set.fixture.ts";

type Options = Parameters<typeof stageStandardSigningPreviewSet>[1];
type Request = Parameters<Options["release"]>[0];

async function setup({ partial = false, blank = false } = {}) {
  const fixture = await standardDrawingFixture({
    routing: "serial",
    blankSecondPage: blank,
    expiresAt: "2099-01-01T00:00:00.000000Z",
  });
  const { input } = fixture;
  const { reviewInput, review, storedReview } = input;
  const { companyId, envelopeId, reviewRevisionId } = reviewInput.review;
  const [first] = input.history.signatures;
  const { reviewCommitment } = first.signature;
  let head = SIGNING_EVENT_GENESIS;
  const signatures = partial ? [] : [first];
  const rows = signatures.flatMap(({ consent, signature }) =>
    [consent, signature].map((receipt) => {
      const event: SigningEvent = {
        version: 1,
        companyId,
        envelopeId,
        reviewRevisionId,
        sequence: receipt.sequence,
        occurredAt: `2026-12-30T00:00:0${receipt.sequence}.000Z`,
        type: receipt.type,
        principalKind: "recipient",
        principalId: receipt.assignmentId,
        sourceCommitment: reviewCommitment,
        evidenceId: receipt.evidenceId,
        previousDigest: head,
      };
      const digest = digestSigningEvent(event);
      assert(digest);
      head = digest;
      return { event, digest };
    }),
  );
  const selected = reviewInput.assignment.assignments[partial ? 1 : 0];
  const checkpoint = { companyId, envelopeId, head, count: rows.length };
  const history = { journalCount: rows.length, signatures };
  const snapshot = { reviewInput, storedReview, checkpoint, rows, history };
  const authority: PreviewAuthority = Object.freeze({
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewCommitment,
    role: "signer",
    sessionId: id(501),
    assignmentId: selected.assignmentId,
    principalId: selected.principalId,
    contactVersionId: selected.contactVersionId,
    journalHead: head,
    journalCount: checkpoint.count,
    deadline: performance.now() + 15_000,
  });
  const scope = { companyId, envelopeId, reviewRevisionId };
  const assignment = { ...scope, recipientId: selected.assignmentId };
  const draft = createStandardSigningPreviewDraft(
    authority,
    { ...scope, plan: review.plan },
    assignment,
  );
  const submission = input.submissions.find(
    (item) => item.draft.recipientId === selected.assignmentId,
  )?.draft;
  assert(submission);
  let draftVersion = draft.replace(submission);
  assert(draftVersion);
  const runtime = Object.freeze({});
  let liveRuntime = runtime;
  let liveAuthority = authority;
  const owner = createPdfDrawingCancellation();
  let index = 0;
  function receipt(request: Request, source = request.expected.documentSlot) {
    const { slot, frame, key } = fixture.loadPreviewSlot(source);
    return {
      reference: {
        id: id(600 + index++),
        request,
        slot,
        sessionId: authority.sessionId,
        assignmentId: authority.assignmentId,
        reviewCommitment,
        journalHead: head,
        scope: request.scope,
        targetDocumentSlot: request.target.documentSlot,
      },
      frame,
      key,
    };
  }
  const release = vi.fn(async (request: Request) => receipt(request));
  const clearance = vi.fn(fixture.clearance.render);
  const render = vi.fn(
    async (request: Parameters<Options["render"]>[0]) =>
      observe(request, {
        omitSecondDirector: !partial,
        emptyPage: blank,
        onlySecondDirector: partial,
      }).observation,
  );
  const options = {
    authority,
    runtime,
    draftVersion,
    owner: owner.signal,
    snapshot,
    current() {
      return draftVersion
        ? { authority: liveAuthority, runtime: liveRuntime, draftVersion }
        : undefined;
    },
    release,
    clearance,
    render,
    budget,
    remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
    remainingRenderPages: 18,
    remainingPixels: 14 * wholeSetPixels,
    reservedProcessBytes: 128 * 1024 * 1024,
  } satisfies Options;
  return {
    options,
    owner,
    release,
    clearance,
    render,
    receipt,
    replace(value: unknown = submission) {
      draftVersion = draft.replace(value);
    },
    changeRuntime() {
      liveRuntime = Object.freeze({});
    },
    changeAuthority() {
      liveAuthority = Object.freeze({ ...authority });
    },
    crossing: input.submissions.find((item) => item.draft !== submission)
      ?.draft,
  };
}

describe("complete standard signing previews", () => {
  it("checks every granted page of one current draft using independent observations", async () => {
    const run = await setup();
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    expect(run.release).toHaveBeenCalledTimes(8);
    expect(run.clearance).toHaveBeenCalledTimes(12);
    expect(
      run.render.mock.calls.map(([request]) => [
        request.documentSlot,
        request.pageNumber,
      ]),
    ).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
    expect(
      await readStagedStandardSigningPreviewSet(
        result,
        run.options,
        async ({ slots }) => {
          expect(slots.map(({ facts }) => facts.documentSlot)).toEqual([1, 2]);
          expect(
            slots.flatMap(({ facts }) =>
              facts.pages.flatMap(({ marks }) =>
                marks.map(({ fieldId }) => fieldId),
              ),
            ),
          ).toEqual([30, 34, 36, 33, 35, 32].map(id));
          for (const slot of slots) {
            expect(
              await slot.transferPdf((source) => {
                expect(
                  Array.from({ length: 5 }, (_, offset) =>
                    source.byteAt(offset),
                  ),
                ).toEqual([37, 80, 68, 70, 45]);
              }),
            ).toBe(true);
          }
        },
      ),
    ).toBe(true);
    expect(
      readStagedStandardSigningPreviewSet(result, run.options, () => {}),
    ).toBeUndefined();
  });

  it("includes blank pages but only hands off the other director's partial grants", async () => {
    const run = await setup({ partial: true, blank: true });
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    expect(run.release.mock.calls.map(([request]) => request.scope)).toEqual([
      "preview",
      "clearance",
      "preview",
      "clearance",
    ]);
    expect(run.render).toHaveBeenCalledTimes(2);
    expect(
      await readStagedStandardSigningPreviewSet(
        result,
        run.options,
        ({ slots }) => {
          expect(slots).toHaveLength(1);
          expect(
            slots[0].facts.pages.map(({ marks }) =>
              marks.map(({ fieldId }) => fieldId),
            ),
          ).toEqual([[id(31)], []]);
        },
      ),
    ).toBe(true);
  });

  it.each(["journal", "release", "assignment", "crossing", "viewer"] as const)(
    "refuses a crossed or stale %s",
    async (defect) => {
      const run = await setup();
      const { options } = run;
      switch (defect) {
        case "journal":
          options.snapshot.checkpoint.head = "a".repeat(64);
          break;
        case "release":
          run.release.mockImplementationOnce(async (request) =>
            run.receipt(request, 2),
          );
          break;
        case "assignment":
          run.release.mockImplementationOnce(async (request) => {
            const released = run.receipt(request);
            released.reference.assignmentId = id(999);
            return released;
          });
          break;
        case "crossing":
          run.replace(run.crossing);
          break;
        case "viewer": {
          const authority = Object.freeze({
            ...options.authority,
            role: "viewer",
          });
          Object.assign(options, {
            authority,
            current: () => ({ ...options, authority }),
          });
          break;
        }
      }
      const result = await stageStandardSigningPreviewSet(writer, options);
      expect(result.success).toBe(false);
      expect(
        readStagedStandardSigningPreviewSet(result, options, () => {}),
      ).toBeUndefined();
      expect(run.render).not.toHaveBeenCalled();
    },
  );

  it("rejects a release replay for the same slot during readback", async () => {
    const run = await setup();
    let prior: ReturnType<typeof run.receipt> | undefined;
    run.release.mockImplementation(async (request) => {
      const receipt = run.receipt(request);
      if (request.expected.documentSlot !== 1) return receipt;
      prior ??= receipt;
      return prior;
    });
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    expect(result).toEqual({ success: false, code: "review_mismatch" });
    expect(run.render).not.toHaveBeenCalled();
  });

  it("retires a complete preview at the exact review expiry", async () => {
    const run = await setup();
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    const consume = vi.fn();
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2099-01-01T00:00:00.000000Z"));
    try {
      expect(
        await readStagedStandardSigningPreviewSet(result, run.options, consume),
      ).toBe(false);
      expect(consume).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("discards a completed earlier slot when a later page pixel changes", async () => {
    const run = await setup();
    run.render.mockImplementation(async (request) => {
      const result = observe(request, { omitSecondDirector: true });
      if (request.documentSlot === 2)
        result.marked[result.marked.length - 4] = 250;
      return result.observation;
    });
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    expect(result).toEqual({ success: false, code: "render_mismatch" });
    expect(run.render).toHaveBeenCalledTimes(3);
    expect(
      readStagedStandardSigningPreviewSet(result, run.options, () => {}),
    ).toBeUndefined();
  });

  it.each([
    "remainingRenderPages",
    "remainingPixels",
    "remainingClearanceBytes",
  ] as const)("enforces the cumulative %s", async (counter) => {
    const run = await setup();
    run.options[counter] =
      counter === "remainingClearanceBytes" ? 0 : run.options[counter] - 1;
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    expect(result).toEqual({ success: false, code: "processing_limit" });
    expect(
      readStagedStandardSigningPreviewSet(result, run.options, () => {}),
    ).toBeUndefined();
  });

  it.each(["owner", "runtime", "authority", "edit"] as const)(
    "retires while waiting after %s changes",
    async (change) => {
      const run = await setup();
      let entered: (() => void) | undefined;
      const waiting = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let finish: (() => void) | undefined;
      const held = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let observation: ReturnType<typeof observe> | undefined;
      const render: Options["render"] = async (request, signal) => {
        observation = observe(request, { omitSecondDirector: true });
        entered?.();
        await Promise.race([
          held,
          new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          }),
        ]);
        return observation.observation;
      };
      const running = stageStandardSigningPreviewSet(writer, {
        ...run.options,
        render,
      });
      await Promise.race([waiting, running]);
      assert(observation);
      if (change === "owner") run.owner.revoke();
      if (change === "runtime") run.changeRuntime();
      if (change === "authority") run.changeAuthority();
      if (change === "edit") {
        run.replace(run.crossing);
        run.replace();
      }
      finish?.();
      expect(await running).toEqual({
        success: false,
        code: "processing_unavailable",
      });
      expect(observation.marked.every((byte) => byte === 0)).toBe(true);
      expect(observation.background.every((byte) => byte === 0)).toBe(true);
    },
  );

  it("revokes a running transfer after an edit back to the original draft", async () => {
    const run = await setup();
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    expect(
      await readStagedStandardSigningPreviewSet(
        result,
        run.options,
        async ({ slots }) => {
          expect(
            await slots[0].transferPdf((source, signal) => {
              expect(source.byteAt(0)).toBe(37);
              run.replace(run.crossing);
              run.replace();
              expect(signal.aborted).toBe(true);
              expect(source.byteAt(0)).toBeUndefined();
            }),
          ).toBe(false);
        },
      ),
    ).toBe(false);
  });
});
