// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  createDraftDisplay,
  readReadyDraftDisplay,
} from "../draft/preview-display.ts";
import {
  encodeStandardEnteredFields,
  prepareStandardSigningSubmission as prepareSubmission,
} from "../draft/standard-submission.ts";
import { openEnvelopePayload } from "../envelope-payloads.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import {
  fixture as commitmentFixture,
  storedReview as storedReviewFixture,
} from "../review-commitment.fixture.ts";
import { computeReviewCommitment } from "../review-commitment.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import { openSigningMetadata } from "../signing-metadata.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import {
  createStandardSigningPreviewDraft,
  type PreviewAuthority,
} from "./standard-signing-preview-authority.ts";
import {
  readPreviewSubmissionLease,
  readStagedStandardSigningPreviewSet,
  stageStandardSigningPreviewSet,
} from "./standard-signing-preview-set.ts";
import {
  budget,
  observe,
  standardSetFixture,
  wholeSetPixels,
} from "./standard-signing-set.fixture.ts";
import { stageStandardSigningSet } from "./standard-signing-set.ts";

type Options = Parameters<typeof stageStandardSigningPreviewSet>[1];
type Request = Parameters<Options["authorizeRelease"]>[0];
type AuthorizedRelease = Parameters<Options["loadRelease"]>[0];
type Shutdown = Parameters<Options["shutdownResource"]>[0];
type ResourceJob = Shutdown["job"];
const unavailable = { success: false, code: "processing_unavailable" };
let nextReceiptId = 600;

function deferred<T>() {
  let finish: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    finish = resolve;
  });
  return {
    promise,
    resolve(value: T) {
      finish?.(value);
    },
  };
}

async function setup({
  partial = false,
  blank = false,
  earlierRelease = false,
  consented = false,
  routing = "serial" as "serial" | "parallel",
} = {}) {
  const fixture = await standardDrawingFixture({
    routing,
    blankSecondPage: blank,
    expiresAt: "2099-01-01T00:00:00.000000Z",
  });
  const { input } = fixture;
  const { reviewInput, storedReview } = input;
  const { companyId, envelopeId, reviewRevisionId } = reviewInput.review;
  const [first] = input.history.signatures;
  const { reviewCommitment } = first.signature;
  let head = SIGNING_EVENT_GENESIS;
  const signatures = partial || routing === "parallel" ? [] : [first];
  const rows: { event: SigningEvent; digest: string }[] = [];
  function append(
    type: SigningEvent["type"],
    assignmentId: string,
    evidenceId: string,
  ) {
    const sequence = rows.length + 1;
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence,
      occurredAt: `2020-01-01T00:00:0${sequence}.000Z`,
      type,
      principalKind: "recipient",
      principalId: assignmentId,
      sourceCommitment: reviewCommitment,
      evidenceId,
      previousDigest: head,
    };
    const digest = digestSigningEvent(event);
    assert(digest);
    head = digest;
    rows.push({ event, digest });
    return { event, digest };
  }
  for (const { consent, signature } of signatures) {
    for (const { type, assignmentId, evidenceId } of [consent, signature]) {
      append(type, assignmentId, evidenceId);
    }
  }
  const selected = reviewInput.assignment.assignments[partial ? 1 : 0];
  const sessionId = id(501);
  const flowId = id(520);
  const verificationOperationId = id(521);
  const disclosureOperationId = id(522);

  function committedConsent() {
    append("verified", selected.assignmentId, verificationOperationId);
    if (routing === "parallel") {
      const other = reviewInput.assignment.assignments.find(
        ({ assignmentId }) => assignmentId !== selected.assignmentId,
      );
      assert(other);
      append("consented", other.assignmentId, id(523));
    }
    const { event, digest } = append(
      "consented",
      selected.assignmentId,
      id(524),
    );
    const documents = reviewInput.assignment.documents.flatMap((doc) =>
      reviewInput.assignment.grants
        .filter(
          (grant) =>
            grant.assignmentId === selected.assignmentId &&
            grant.documentId === doc.documentId,
        )
        .map(({ documentId, documentVersionId, access }) => ({
          documentId,
          documentVersionId,
          access,
        })),
    );
    return {
      ...reviewInput.assignment.context,
      reviewCommitment,
      assignmentId: selected.assignmentId,
      signerPrincipalId: selected.principalId,
      contactVersionId: selected.contactVersionId,
      sessionId,
      flowId,
      verificationOperationId,
      disclosureOperationId,
      operationId: id(525),
      receiptId: id(526),
      evidenceId: event.evidenceId,
      accepted: true,
      consentVersion: 1,
      documents,
      sequence: event.sequence,
      previousDigest: event.previousDigest,
      eventDigest: digest,
      occurredAt: event.occurredAt,
    };
  }
  const consent = consented ? committedConsent() : undefined;
  const checkpoint = { companyId, envelopeId, head, count: rows.length };
  const history = { journalCount: rows.length, signatures };
  const snapshot = { reviewInput, storedReview, checkpoint, rows, history };
  const authority: PreviewAuthority = Object.freeze({
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewCommitment,
    role: "signer",
    sessionId,
    assignmentId: selected.assignmentId,
    principalId: selected.principalId,
    contactVersionId: selected.contactVersionId,
    journalHead: head,
    journalCount: checkpoint.count,
    deadline: performance.now() + 15_000,
  });
  const draft = createStandardSigningPreviewDraft(authority, snapshot);
  assert(draft);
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
  function receipt(request: Request, source = request.expected.documentSlot) {
    const { slot } = fixture.loadPreviewSlot(source);
    return {
      id: id(nextReceiptId++),
      request,
      slot,
      sessionId: authority.sessionId,
      assignmentId: authority.assignmentId,
      reviewCommitment,
      journalHead: head,
      phase: request.phase,
      scope: request.scope,
      targetDocumentSlot: request.target.documentSlot,
      expiresAt:
        earlierRelease &&
        request.phase === "readback" &&
        request.scope === "preview" &&
        request.target.documentSlot === 1
          ? request.deadline - 1_000
          : request.deadline,
    };
  }
  function bytes(source: number) {
    const { frame, key } = fixture.loadPreviewSlot(source);
    return { frame, key };
  }
  const authorizeRelease = vi.fn(async (request: Request) => receipt(request));
  const loadRelease = vi.fn(async ({ slot }: AuthorizedRelease) =>
    bytes(slot.documentSlot),
  );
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
    current: vi.fn(() =>
      draftVersion
        ? { authority: liveAuthority, runtime: liveRuntime, draftVersion }
        : undefined,
    ),
    authorizeRelease,
    loadRelease,
    clearance,
    render,
    shutdownResource: async () => undefined,
    budget,
    remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
    remainingRenderPages: 18,
    remainingPixels: 14 * wholeSetPixels,
    reservedProcessBytes: 128 * 1024 * 1024,
  } satisfies Options;
  return {
    options,
    owner,
    authorizeRelease,
    loadRelease,
    clearance,
    render,
    receipt,
    bytes,
    submission,
    consent,
    exchange: { flowId, verificationOperationId, disclosureOperationId },
    envelopeKey: input.envelopeKey,
    keyVersion: fixture.keyVersion,
    changedGrant: fixture.changedGrant,
    replace(value: unknown = submission) {
      draftVersion = draft.replace(value);
      return draftVersion;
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
    expect(run.authorizeRelease).toHaveBeenCalledTimes(8);
    expect(run.loadRelease).toHaveBeenCalledTimes(8);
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
    expect(
      run.authorizeRelease.mock.calls.map(([request]) => request.scope),
    ).toEqual(["preview", "clearance", "preview", "clearance"]);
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

  it.each([
    "journal",
    "release",
    "assignment",
    "frame",
    "phase",
    "expiry",
    "crossing",
    "viewer",
  ] as const)("refuses a crossed or stale %s", async (defect) => {
    const run = await setup();
    const { options } = run;
    switch (defect) {
      case "journal":
        options.snapshot.checkpoint.head = "a".repeat(64);
        break;
      case "release":
        run.authorizeRelease.mockImplementationOnce(async (request) =>
          run.receipt(request, 2),
        );
        break;
      case "assignment":
        run.authorizeRelease.mockImplementationOnce(async (request) => {
          const released = run.receipt(request);
          released.assignmentId = id(999);
          return released;
        });
        break;
      case "frame":
        run.loadRelease.mockImplementationOnce(async () => run.bytes(2));
        break;
      case "phase":
        run.authorizeRelease.mockImplementationOnce(async (request) => ({
          ...run.receipt(request),
          phase: "readback",
        }));
        break;
      case "expiry":
        run.authorizeRelease.mockImplementationOnce(async (request) => ({
          ...run.receipt(request),
          expiresAt: performance.now(),
        }));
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
  });

  it("creates draft versions only from the exact authenticated geometry", async () => {
    const { options } = await setup();
    const { authority, snapshot } = options;
    const altered = structuredClone(snapshot.reviewInput);
    const field = altered.assignment.review.plan.fields[0];
    field.rect.y += 20;
    altered.assignment.fields[0].y = field.rect.y;
    const commitment = computeReviewCommitment(altered);
    assert(commitment.success);
    expect(commitment.commitment).not.toEqual(
      snapshot.storedReview.reviewCommitment,
    );
    expect(
      createStandardSigningPreviewDraft(authority, {
        reviewInput: altered,
        storedReview: snapshot.storedReview,
      }),
    ).toBeUndefined();
    expect(
      createStandardSigningPreviewDraft(authority, {
        reviewInput: altered,
        storedReview: {
          ...snapshot.storedReview,
          reviewCommitment: commitment.commitment,
        },
      }),
    ).toBeUndefined();
  });

  it("rejects a release replay for the same slot during readback", async () => {
    const run = await setup();
    let prior: ReturnType<typeof run.receipt> | undefined;
    run.authorizeRelease.mockImplementation(async (request) => {
      const receipt = run.receipt(request);
      if (request.expected.documentSlot !== 1) return receipt;
      prior ??= receipt;
      return prior;
    });
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    expect(result).toEqual({ success: false, code: "review_mismatch" });
    expect(run.render).not.toHaveBeenCalled();
  });

  it("rejects a spent release ID echoed with a fresh draft request", async () => {
    const run = await setup();
    let spent: string | undefined;
    run.authorizeRelease.mockImplementationOnce(async (request) => {
      const receipt = run.receipt(request);
      spent = receipt.id;
      return receipt;
    });
    run.loadRelease.mockRejectedValueOnce(new Error("unavailable"));
    const first = await stageStandardSigningPreviewSet(writer, run.options);
    expect(first.success).toBe(false);
    assert(spent);

    const draftVersion = run.replace();
    assert(draftVersion);
    const owner = createPdfDrawingCancellation();
    run.authorizeRelease.mockImplementationOnce(async (request) => ({
      ...run.receipt(request),
      id: spent ?? "",
    }));
    const replay = await stageStandardSigningPreviewSet(writer, {
      ...run.options,
      owner: owner.signal,
      draftVersion,
    });
    expect(replay).toEqual({ success: false, code: "review_mismatch" });
    expect(run.loadRelease).toHaveBeenCalledTimes(1);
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
      await setImmediate();
      expect(observation.marked.every((byte) => byte === 0)).toBe(true);
      expect(observation.background.every((byte) => byte === 0)).toBe(true);
    },
  );

  it("retires a stalled release authorization and admits the next preview", async () => {
    const run = await setup();
    const next = await setup({ partial: true });
    const waiting = deferred<void>();
    const entered = deferred<Request>();
    run.authorizeRelease.mockImplementationOnce(async (request) => {
      entered.resolve(request);
      await waiting.promise;
      return run.receipt(request);
    });

    const staging = stageStandardSigningPreviewSet(writer, run.options);
    const request = await entered.promise;
    run.owner.revoke();
    expect(await staging).toEqual(unavailable);
    expect(request.signal.aborted).toBe(true);
    await setImmediate();
    const later = await stageStandardSigningPreviewSet(writer, next.options);
    expect(later.success).toBe(true);
    next.owner.revoke();
    waiting.resolve(undefined);
    await setImmediate();
    expect(run.loadRelease).not.toHaveBeenCalled();
  });

  it.each(["release", "clearance", "pixels"] as const)(
    "admits a new set after confirmed cleanup of a stalled %s",
    async (kind) => {
      const run = await setup({ partial: true });
      const next = await setup({ partial: true });
      const sealing = await standardSetFixture();
      const waiting = deferred<void>();
      const entered = deferred<ResourceJob>();
      const stopping = deferred<Shutdown>();
      const confirm = deferred<void>();
      const latePixels: Uint8Array[] = [];
      let active: ResourceJob | undefined;

      async function stall(job: ResourceJob) {
        active = job;
        entered.resolve(job);
        await waiting.promise;
      }

      const staging = stageStandardSigningPreviewSet(writer, {
        ...run.options,
        async loadRelease(receipt, job) {
          const bytes = await run.loadRelease(receipt);
          if (kind === "release") await stall(job);
          return bytes;
        },
        async clearance(request, _signal, _runtime, job) {
          const observation = await run.clearance(request);
          if (kind === "clearance") {
            latePixels.push(observation.rgba);
            await stall(job);
          }
          return observation;
        },
        async render(request, _signal, job) {
          const observation = await run.render(request);
          if (kind === "pixels") {
            latePixels.push(
              new Uint8Array(observation.backgroundRgba),
              new Uint8Array(observation.markedRgba),
            );
            await stall(job);
          }
          return observation;
        },
        async shutdownResource(request) {
          stopping.resolve(request);
          await confirm.promise;
          expect(request.job).toBe(active);
          active = undefined;
          return { request, released: true };
        },
      });
      try {
        const job = await entered.promise;
        expect(job.kind).toBe(kind);
        run.owner.revoke();
        expect(await staging).toEqual(unavailable);
        const shutdown = await stopping.promise;
        expect(shutdown.job).toBe(job);
        expect(job.signal.aborted).toBe(true);
        expect(
          await stageStandardSigningPreviewSet(writer, next.options),
        ).toEqual(unavailable);
        expect(await stageStandardSigningSet(writer, sealing.options)).toEqual(
          unavailable,
        );
        expect(next.authorizeRelease).not.toHaveBeenCalled();
        expect(active).toBe(job);

        confirm.resolve(undefined);
        await setImmediate();
        const later = await stageStandardSigningPreviewSet(writer, {
          ...next.options,
          async loadRelease(receipt) {
            expect(active).toBeUndefined();
            return next.loadRelease(receipt);
          },
        });
        assert(later.success, later.success ? undefined : later.code);

        waiting.resolve(undefined);
        await setImmediate();
        const loadCount = { release: 1, clearance: 2, pixels: 4 };
        expect(run.loadRelease).toHaveBeenCalledTimes(loadCount[kind]);
        expect(run.render).toHaveBeenCalledTimes(kind === "pixels" ? 1 : 0);
        for (const bytes of latePixels) {
          expect(bytes.every((byte) => byte === 0)).toBe(true);
        }
        expect(await stageStandardSigningSet(writer, sealing.options)).toEqual(
          unavailable,
        );
      } finally {
        run.owner.revoke();
        confirm.resolve(undefined);
        waiting.resolve(undefined);
        next.owner.revoke();
        sealing.owner.revoke();
      }
    },
  );

  it.each(["denied", "wrong job", "late"] as const)(
    "keeps the process reserved after a %s shutdown response until the byte load drains",
    async (response) => {
      const run = await setup({ partial: true });
      const next = await setup({ partial: true });
      const waiting = deferred<void>();
      const entered = deferred<void>();
      const stopped = deferred<void>();
      const confirm = deferred<void>();
      const staging = stageStandardSigningPreviewSet(writer, {
        ...run.options,
        async loadRelease(receipt) {
          entered.resolve(undefined);
          await waiting.promise;
          return run.loadRelease(receipt);
        },
        async shutdownResource(request) {
          if (response === "late") {
            request.signal.addEventListener(
              "abort",
              () => stopped.resolve(undefined),
              { once: true },
            );
            await confirm.promise;
          } else {
            stopped.resolve(undefined);
          }
          return {
            request:
              response === "wrong job"
                ? { ...request, job: { ...request.job } }
                : request,
            released: response !== "denied",
          };
        },
      });
      try {
        await entered.promise;
        run.owner.revoke();
        expect(await staging).toEqual(unavailable);
        await stopped.promise;
        confirm.resolve(undefined);
        await setImmediate();
        const busy = await stageStandardSigningPreviewSet(writer, next.options);
        expect(busy).toEqual(unavailable);
        expect(next.authorizeRelease).not.toHaveBeenCalled();
      } finally {
        run.owner.revoke();
        confirm.resolve(undefined);
        waiting.resolve(undefined);
      }
      await setImmediate();
      const later = await stageStandardSigningPreviewSet(writer, next.options);
      expect(later.success).toBe(true);
      next.owner.revoke();
      expect(run.clearance).not.toHaveBeenCalled();
    },
  );

  it("retires stalled handoff callbacks and disables their byte reader", async () => {
    const run = await setup({ partial: true });
    const next = await setup({ partial: true });
    const waiting = deferred<void>();
    const entered = deferred<() => number | undefined>();
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    const consuming = readStagedStandardSigningPreviewSet(
      result,
      run.options,
      async ({ slots }) => {
        await slots[0].transferPdf(async (source) => {
          entered.resolve(() => source.byteAt(0));
          await waiting.promise;
        });
        await waiting.promise;
      },
    );
    const read = await entered.promise;
    expect(read()).toBe(37);
    run.owner.revoke();
    expect(await consuming).toBe(false);
    expect(read()).toBeUndefined();
    const later = await stageStandardSigningPreviewSet(writer, next.options);
    expect(later.success).toBe(true);
    next.owner.revoke();
    waiting.resolve(undefined);
  });

  it("drains and detaches a late Blob read before releasing the process", async () => {
    const run = await setup({ partial: true });
    const next = await setup({ partial: true });
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    const entered = deferred<void>();
    const waiting = deferred<ArrayBuffer>();
    const transfer = vi.fn();
    const read = vi
      .spyOn(Blob.prototype, "arrayBuffer")
      .mockImplementationOnce(() => {
        entered.resolve(undefined);
        return waiting.promise;
      });
    const consuming = readStagedStandardSigningPreviewSet(
      result,
      run.options,
      async ({ slots }) => {
        await slots[0].transferPdf(transfer);
      },
    );
    await entered.promise;
    read.mockRestore();

    run.owner.revoke();
    expect(await consuming).toBe(false);
    const bytes = Uint8Array.of(37).buffer;
    try {
      const busy = await stageStandardSigningPreviewSet(writer, next.options);
      expect(busy).toEqual(unavailable);
    } finally {
      waiting.resolve(bytes);
    }
    await setImmediate();
    expect(bytes.byteLength).toBe(0);
    expect(transfer).not.toHaveBeenCalled();
    const later = await stageStandardSigningPreviewSet(writer, next.options);
    expect(later.success).toBe(true);
    next.owner.revoke();
  });

  it("shares the process reservation with standard finalization in both directions", async () => {
    const run = await setup({ partial: true });
    const next = await setup({ partial: true });
    const sealing = await standardSetFixture();
    const result = await stageStandardSigningPreviewSet(writer, run.options);
    assert(result.success, result.success ? undefined : result.code);
    try {
      expect(await stageStandardSigningSet(writer, sealing.options)).toEqual(
        unavailable,
      );
    } finally {
      run.owner.revoke();
    }
    const staged = await stageStandardSigningSet(writer, sealing.options);
    assert(staged.success, staged.success ? undefined : staged.code);
    try {
      const busy = await stageStandardSigningPreviewSet(writer, next.options);
      expect(busy).toEqual(unavailable);
    } finally {
      sealing.owner.revoke();
    }
    const later = await stageStandardSigningPreviewSet(writer, next.options);
    expect(later.success).toBe(true);
    next.owner.revoke();
  });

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

type Lease = Parameters<
  Parameters<typeof readStagedStandardSigningPreviewSet>[2]
>[0];
type PreviewRun = Awaited<ReturnType<typeof setup>>;

function displayFixture(run: PreviewRun, lease: Lease) {
  const slots = lease.display.scope();
  assert(slots);
  const controller = new AbortController();
  const { authority, draftVersion } = run.options;
  const job = Object.freeze({
    operation: "preview-fields" as const,
    jobId: "1".repeat(32),
    challenge: "2".repeat(64),
    bindingDigest: "3".repeat(64),
    binding: Object.freeze({
      sessionId: authority.sessionId,
      assignmentId: authority.assignmentId,
      reviewRevisionId: authority.reviewRevisionId,
      reviewCommitment: authority.reviewCommitment,
      draftVersion,
    }),
    resultSetDigest: "4".repeat(64),
    slots,
    nextSendSeq: 12,
    nextReceiveSeq: 20,
    generation: Object.freeze({}),
    port: Object.freeze({}),
    pane: Object.freeze({}),
    signal: controller.signal,
    deadline: authority.deadline - 500,
  });
  const view = {
    job,
    authority,
    draftVersion,
    releaseIds: slots.map(({ releaseIds }) => releaseIds),
    pane: job.pane,
    visible: true,
    slot: 0,
    page: 0,
    values: run.submission.entries.slice(0, 0),
  };
  let now = performance.now();
  let seq = job.nextReceiveSeq;
  const readTime = vi.fn(() => now);
  const display = createDraftDisplay(() => view, readTime);

  function select(slot: number, page: number) {
    view.slot = slot;
    view.page = page;
    const fields = new Set(
      lease.slots[slot].facts.pages[page].marks.map(({ fieldId }) => fieldId),
    );
    view.values = run.submission.entries.filter(({ fieldId }) =>
      fields.has(fieldId),
    );
  }

  function request(slot: number, page: number) {
    select(slot, page);
    const message = display.request(slot, page);
    assert(message);
    const reply = {
      ...message,
      type: "presented" as const,
      seq: seq++,
      pixelDigest: lease.slots[slot].facts.pages[page].pageSha256,
    };
    return { message, reply };
  }

  function receive(reply: unknown) {
    return display.receive(job.generation, job.port, reply, 0);
  }

  function cover() {
    for (const [slot, fact] of lease.slots.entries()) {
      for (const [page] of fact.facts.pages.entries()) {
        expect(receive(request(slot, page).reply)).toBe(true);
      }
    }
    expect(display.isReady()).toBe(true);
  }

  select(0, 0);
  return {
    controller,
    display,
    job,
    view,
    request,
    receive,
    cover,
    handoff: lease.display,
    lease,
    isLeaseCurrent: lease.isCurrent,
    readTime,
    advance(milliseconds: number) {
      now += milliseconds;
    },
    advanceTo(timestamp: number) {
      now = timestamp;
    },
  };
}

async function withDisplay(
  exercise: (
    fixture: ReturnType<typeof displayFixture>,
    run: PreviewRun,
  ) => void,
  options?: Parameters<typeof setup>[0],
) {
  const run = await setup(options);
  const result = await stageStandardSigningPreviewSet(writer, run.options);
  assert(result.success, result.success ? undefined : result.code);
  const exercised: { completed: boolean; failure?: { error: unknown } } = {
    completed: false,
  };
  await readStagedStandardSigningPreviewSet(result, run.options, (lease) => {
    const fixture = displayFixture(run, lease);
    try {
      exercise(fixture, run);
      exercised.completed = true;
    } catch (error) {
      exercised.failure = { error };
    } finally {
      fixture.display.clear();
    }
  });
  if (exercised.failure) throw exercised.failure.error;
  assert(exercised.completed);
}

describe("current guest draft display", () => {
  it("requires exact complete coverage, with a fresh checked digest on every presentation", async () => {
    await withDisplay(({ display, handoff, job, request, receive }) => {
      expect(display.accept(handoff, job)).toBe(true);
      expect(handoff.scope()).toBeUndefined();
      const first = request(0, 0);
      expect(first.message).toEqual({
        v: 1,
        type: "present",
        jobId: job.jobId,
        challenge: job.challenge,
        bindingDigest: job.bindingDigest,
        resultSetDigest: job.resultSetDigest,
        seq: job.nextSendSeq,
        slot: 0,
        page: 0,
        viewId: 1,
      });
      expect(display.request(0, 1)).toBeUndefined();
      expect(display.isReady()).toBe(false);
      expect(receive(first.reply)).toBe(true);
      expect(receive(request(1, 0).reply)).toBe(true);
      expect(display.isReady()).toBe(false);
      const last = request(0, 1);
      expect(last.message.viewId).toBe(3);
      expect(last.message.seq).toBe(job.nextSendSeq + 2);
      expect(receive(last.reply)).toBe(true);
      expect(display.isReady()).toBe(true);

      const revisit = request(0, 0);
      expect(display.isReady()).toBe(false);
      expect(receive(revisit.reply)).toBe(true);
      expect(display.isReady()).toBe(true);
      const changed = request(0, 0);
      expect(receive({ ...changed.reply, pixelDigest: "f".repeat(64) })).toBe(
        false,
      );
      expect(receive(changed.reply)).toBe(false);
      expect(display.isReady()).toBe(false);
    });
  });

  it("includes blank pages and excludes ungranted documents", async () => {
    await withDisplay(
      ({ display, handoff, job, view, request, receive }) => {
        expect(job.slots).toHaveLength(1);
        expect(display.accept(handoff, job)).toBe(true);
        expect(receive(request(0, 0).reply)).toBe(true);
        expect(display.isReady()).toBe(false);
        const blank = request(0, 1);
        expect(view.values).toEqual([]);
        expect(receive(blank.reply)).toBe(true);
        expect(display.isReady()).toBe(true);
        expect(display.request(1, 0)).toBeUndefined();
        expect(display.isReady()).toBe(false);
      },
      { partial: true, blank: true },
    );
  });

  it("rejects a checked handoff crossed with an incomplete accepted result", async () => {
    await withDisplay(({ display, handoff, job }) => {
      const crossed = Object.freeze({ ...job, slots: job.slots.slice(1) });
      expect(display.accept({}, job)).toBe(false);
      expect(display.accept(handoff, crossed)).toBe(false);
      expect(display.accept(handoff, job)).toBe(false);
      expect(display.isReady()).toBe(false);
    });
  });

  it.each([
    ["sessionId", id(999)],
    ["assignmentId", id(999)],
    ["reviewRevisionId", id(999)],
    ["reviewCommitment", "f".repeat(64)],
    ["draftVersion", Object.freeze({})],
  ] as const)(
    "rejects an accepted job with a crossed %s and matching slots",
    async (key, stale) => {
      await withDisplay(({ display, handoff, job, view }) => {
        const crossed = Object.freeze({
          ...job,
          jobId: "f".repeat(32),
          bindingDigest: "e".repeat(64),
          binding: Object.freeze({ ...job.binding, [key]: stale }),
        });
        view.job = crossed;
        expect(display.accept(handoff, crossed)).toBe(false);
        expect(display.request(0, 0)).toBeUndefined();
        expect(display.isReady()).toBe(false);
      });
    },
  );

  it.each(["ready", "pending"] as const)(
    "retires %s display at an earlier committed readback release expiry",
    async (state) => {
      await withDisplay(
        (
          {
            display,
            handoff,
            job,
            request,
            receive,
            cover,
            isLeaseCurrent,
            advanceTo,
          },
          run,
        ) => {
          const receipt = run.loadRelease.mock.calls
            .map(([release]) => release)
            .find(({ request, expiresAt }) => expiresAt < request.deadline);
          assert(receipt);
          expect(receipt.request.phase).toBe("readback");
          expect(receipt.request.scope).toBe("preview");
          expect(receipt.expiresAt).toBeLessThan(receipt.request.deadline);
          expect(receipt.expiresAt).toBeLessThan(job.deadline);
          expect(job.slots[0].releaseIds).toContain(receipt.id);
          expect(display.accept(handoff, job)).toBe(true);
          advanceTo(receipt.expiresAt - 1);
          cover();
          const pending = state === "pending" ? request(0, 0) : undefined;

          const clock = vi
            .spyOn(performance, "now")
            .mockReturnValue(receipt.expiresAt);
          try {
            advanceTo(receipt.expiresAt);
            expect(isLeaseCurrent()).toBe(true);
            if (pending) expect(receive(pending.reply)).toBe(false);
            expect(display.isReady()).toBe(false);
            expect(display.request(0, 0)).toBeUndefined();
          } finally {
            clock.mockRestore();
          }
        },
        { earlierRelease: true },
      );
    },
  );

  it.each([
    "wrong-port",
    "wrong-generation",
    "crossed-reply",
    "sequence",
    "result-set",
    "challenge",
    "extra-key",
    "extra-port",
    "deadline",
    "values",
    "replay",
  ] as const)("denies an invalid presentation (%s)", async (defect) => {
    await withDisplay(
      ({ display, handoff, job, request, receive, view, advance }) => {
        expect(display.accept(handoff, job)).toBe(true);
        const { reply } = request(0, 0);
        const values = view.values;
        switch (defect) {
          case "wrong-port":
            expect(display.receive(job.generation, {}, reply, 0)).toBe(false);
            break;
          case "wrong-generation":
            expect(display.receive({}, job.port, reply, 0)).toBe(false);
            break;
          case "crossed-reply":
            expect(receive({ ...reply, slot: 1, viewId: 2 })).toBe(false);
            break;
          case "sequence":
            expect(receive({ ...reply, seq: reply.seq + 1 })).toBe(false);
            break;
          case "result-set":
            expect(receive({ ...reply, resultSetDigest: "f".repeat(64) })).toBe(
              false,
            );
            break;
          case "challenge":
            expect(receive({ ...reply, challenge: "f".repeat(64) })).toBe(
              false,
            );
            break;
          case "extra-key":
            expect(receive({ ...reply, bytes: new ArrayBuffer(1) })).toBe(
              false,
            );
            break;
          case "extra-port":
            expect(display.receive(job.generation, job.port, reply, 1)).toBe(
              false,
            );
            break;
          case "deadline":
            advance(5_000);
            expect(receive(reply)).toBe(false);
            break;
          case "values":
            view.values = [];
            expect(receive(reply)).toBe(false);
            break;
          case "replay":
            expect(receive(reply)).toBe(true);
            expect(receive(reply)).toBe(false);
            break;
        }
        expect(display.isReady()).toBe(false);
        view.values = values;
        const ignored =
          defect === "wrong-port" || defect === "wrong-generation";
        expect(receive(reply)).toBe(ignored);
      },
    );
  });

  it.each([
    "authority",
    "release",
    "job",
    "hidden-pane",
    "wrong-pane",
    "replaced-values",
    "edit",
    "expiry",
    "lease-cancellation",
    "frame-teardown",
    "clear",
  ] as const)("retires display at use (%s)", async (change) => {
    await withDisplay(
      (
        { display, handoff, job, view, cover, receive, controller, advance },
        run,
      ) => {
        expect(display.accept(handoff, job)).toBe(true);
        cover();
        const snapshot = { ...view };
        switch (change) {
          case "authority":
            run.changeAuthority();
            break;
          case "release":
            view.releaseIds = [[id(999), id(998)], view.releaseIds[1]];
            break;
          case "job":
            view.job = Object.freeze({ ...job, generation: {} });
            break;
          case "hidden-pane":
            view.visible = false;
            break;
          case "wrong-pane":
            view.pane = {};
            break;
          case "replaced-values":
            view.values = view.values.map((entry) =>
              entry.kind === "checkbox"
                ? { ...entry, value: !entry.value }
                : entry,
            );
            expect(view.values).not.toEqual(snapshot.values);
            break;
          case "edit":
            expect(
              run.replace({
                ...run.submission,
                entries: run.submission.entries.map((entry) =>
                  entry.kind === "text"
                    ? { ...entry, value: "REVISED" }
                    : entry,
                ),
              }),
            ).toBeDefined();
            expect(run.replace()).not.toBe(run.options.draftVersion);
            break;
          case "expiry":
            advance(15_000);
            break;
          case "lease-cancellation":
            run.owner.revoke();
            break;
          case "frame-teardown":
            controller.abort();
            break;
          case "clear":
            display.clear();
            break;
        }
        expect(display.isReady()).toBe(false);
        Object.assign(view, snapshot);
        expect(display.isReady()).toBe(false);
        expect(
          receive({
            v: 1,
            type: "presented",
            jobId: job.jobId,
            challenge: job.challenge,
            bindingDigest: job.bindingDigest,
            resultSetDigest: job.resultSetDigest,
            seq: job.nextReceiveSeq + 2,
            slot: 1,
            page: 0,
            viewId: 3,
            pixelDigest: job.slots[1].pageDigests[0],
          }),
        ).toBe(false);
        expect(display.request(1, 0)).toBeUndefined();
        expect(display.accept(handoff, job)).toBe(false);
      },
    );
  });
});

type SubmissionOptions = Parameters<typeof prepareSubmission>[0];
type DisplayFixture = ReturnType<typeof displayFixture>;
const noSubmission = { success: false, code: "submission_unavailable" };

function submissionFixture(
  { display, handoff, job, cover, lease }: DisplayFixture,
  run: PreviewRun,
  present = true,
) {
  const { consent, envelopeKey } = run;
  assert(consent);
  expect(display.accept(handoff, job)).toBe(true);
  if (present) cover();
  const presentation = readReadyDraftDisplay(display, handoff);
  const { authority, draftVersion, snapshot } = run.options;
  const operationId = id(527);
  const live = Object.freeze({
    ...run.exchange,
    authority,
    operationId,
    snapshot,
    consent,
  });
  const confirmation = Object.freeze({
    command: "confirm-signature",
    accepted: true,
    operationId,
    sessionId: authority.sessionId,
    consentReceiptId: consent.receiptId,
    draftVersion,
    presentation: presentation ?? ({} as NonNullable<typeof presentation>),
  } satisfies SubmissionOptions["confirmation"]);
  const cancellation = new AbortController();
  const companyKey = new Uint8Array(32).fill(73);
  const options = {
    lease,
    display,
    confirmation,
    current: () => live,
    signal: cancellation.signal,
    envelopeKey,
    companyKey,
    address: { transport: "direct", value: "2001:DB8::2" },
  } satisfies SubmissionOptions;
  return { options, live, cancellation };
}

describe("standard signature preparation", () => {
  it.each([
    {
      routing: "serial",
      address: { transport: "direct", value: "2001:DB8::2" },
      expected: { addressSource: "direct", ipAddress: "2001:DB8::2" },
    },
    {
      routing: "parallel",
      address: { transport: "authenticated-ingress", value: ["192.0.2.5"] },
      expected: { addressSource: "trusted-proxy", ipAddress: "192.0.2.5" },
    },
    {
      routing: "parallel",
      address: {
        transport: "authenticated-ingress",
        value: ["192.0.2.5", "192.0.2.6"],
      },
      expected: { addressSource: "unavailable", ipAddress: null },
    },
  ] as const)("protects $routing signing with $expected", async (test) => {
    await withDisplay(
      (display, run) => {
        const { options, live } = submissionFixture(display, run);
        const prepared = prepareSubmission({
          ...options,
          address: test.address,
        });
        assert(prepared.success);
        expect(prepared.operationId).toBe(live.operationId);
        expect(prepared.consentReceiptId).toBe(live.consent.receiptId);
        expect(prepared.evidenceId).not.toBe(live.consent.evidenceId);
        expect(prepared.fieldKeyVersion).toBe(run.keyVersion);
        const { companyId, envelopeId, reviewRevisionId, assignmentId } =
          live.authority;
        const scope = {
          companyId,
          envelopeId,
          reviewRevisionId,
          mode: "standard",
          resourceId: prepared.evidenceId,
        } as const;
        const fieldContext = {
          ...scope,
          keyVersion: run.keyVersion,
          purpose: "entered-fields",
        } as const;
        const addressContext = {
          ...scope,
          assignmentId,
          purpose: "signing-evidence",
        } as const;
        const fields = openEnvelopePayload(
          options.envelopeKey,
          fieldContext,
          prepared.enteredFields,
        );
        try {
          expect(fields.toString("utf8")).toBe(JSON.stringify(run.submission));
          const kinds = run.submission.entries.map(({ kind }) => kind);
          expect(new Set(kinds)).toEqual(
            new Set(["signature", "initials", "date", "text", "checkbox"]),
          );
        } finally {
          fields.fill(0);
        }
        expect(
          openSigningMetadata(
            options.companyKey,
            addressContext,
            prepared.addressEvidence,
          ),
        ).toEqual({ purpose: "signing-evidence", ...test.expected });

        expect(() =>
          openEnvelopePayload(
            options.companyKey,
            fieldContext,
            prepared.enteredFields,
          ),
        ).toThrow("Unable to open envelope payload.");
        expect(() =>
          openEnvelopePayload(
            options.envelopeKey,
            { ...fieldContext, resourceId: live.consent.evidenceId },
            prepared.enteredFields,
          ),
        ).toThrow("Unable to open envelope payload.");
        expect(() =>
          openSigningMetadata(
            options.envelopeKey,
            addressContext,
            prepared.addressEvidence,
          ),
        ).toThrow("Unable to open signing metadata.");
        expect(() =>
          openSigningMetadata(
            options.companyKey,
            { ...addressContext, assignmentId: id(999) },
            prepared.addressEvidence,
          ),
        ).toThrow("Unable to open signing metadata.");
        expect(() =>
          openSigningMetadata(
            options.companyKey,
            { ...addressContext, resourceId: live.consent.evidenceId },
            prepared.addressEvidence,
          ),
        ).toThrow("Unable to open signing metadata.");
        expect(prepareSubmission(options)).toEqual(noSubmission);
      },
      { consented: true, routing: test.routing },
    );
  });

  it("rejects missing, stale or crossed consent and authority", async () => {
    await withDisplay(
      (display, run) => {
        const { options, live } = submissionFixture(display, run);
        const { consent, snapshot } = live;
        const changed = run.changedGrant();
        const viewer = commitmentFixture("standard", "secure-send");
        const sealed = commitmentFixture("sealed");
        const reversed = [...consent.documents].reverse();
        for (const altered of [
          { consent: undefined },
          { consent: { ...consent, evidenceId: id(998) } },
          { consent: { ...consent, receiptId: id(998) } },
          { consent: { ...consent, sessionId: id(998) } },
          { consent: { ...consent, contactVersionId: id(998) } },
          { consent: { ...consent, assignmentId: id(998) } },
          { consent: { ...consent, verificationOperationId: id(998) } },
          { consent: { ...consent, disclosureOperationId: id(998) } },
          { consent: { ...consent, occurredAt: "2020-01-01T00:00:00.000Z" } },
          { consent: { ...consent, eventDigest: "f".repeat(64) } },
          { consent: { ...consent, documents: consent.documents.slice(1) } },
          { consent: { ...consent, documents: reversed } },
          { snapshot: { ...snapshot, rows: [] } },
          { snapshot: { ...snapshot, checkpoint: {} } },
          { snapshot: { ...snapshot, ...changed } },
          {
            snapshot: {
              ...snapshot,
              reviewInput: viewer,
              storedReview: storedReviewFixture(viewer),
            },
          },
          {
            snapshot: {
              ...snapshot,
              reviewInput: sealed,
              storedReview: storedReviewFixture(sealed),
            },
          },
        ]) {
          const current = Object.freeze({ ...live, ...altered });
          expect(
            prepareSubmission({
              ...options,
              current: () => current,
            }),
          ).toEqual(noSubmission);
        }
      },
      { consented: true },
    );
  });

  it("requires all pages and a separate exact confirmation", async () => {
    await withDisplay(
      (display, run) => {
        const { options } = submissionFixture(display, run, false);
        expect(prepareSubmission(options)).toEqual(noSubmission);
        display.cover();
        const { handoff } = display;
        const evidence = readReadyDraftDisplay(display.display, handoff);
        assert(evidence);
        expect(prepareSubmission(options)).toEqual(noSubmission);
        const confirmed = Object.freeze({
          ...options.confirmation,
          presentation: evidence,
        });
        for (const confirmation of [
          { ...confirmed, accepted: false as true },
          { ...confirmed, draftVersion: {} },
          { ...confirmed, operationId: id(999) },
          { ...confirmed, presentation: Object.freeze({ ...evidence }) },
        ]) {
          expect(
            prepareSubmission({
              ...options,
              confirmation: Object.freeze(confirmation),
            }),
          ).toEqual(noSubmission);
        }
        const change = display.request(0, 0);
        expect(display.receive(change.reply)).toBe(true);
        expect(
          prepareSubmission({ ...options, confirmation: confirmed }),
        ).toEqual(noSubmission);
      },
      { consented: true },
    );
  });

  it("retires confirmation after editing back to earlier values", async () => {
    await withDisplay(
      (display, run) => {
        const { options } = submissionFixture(display, run);
        expect(
          run.replace({
            ...run.submission,
            entries: run.submission.entries.map((entry) =>
              entry.kind === "checkbox"
                ? { ...entry, value: !entry.value }
                : entry,
            ),
          }),
        ).toBeDefined();
        expect(run.replace()).not.toBe(run.options.draftVersion);
        expect(prepareSubmission(options)).toEqual(noSubmission);
      },
      { consented: true },
    );
  });

  it.each(["abort", "release", "key"])(
    "discards both records on %s",
    async (failure) => {
      await withDisplay(
        (display, run) => {
          const { options, live, cancellation } = submissionFixture(
            display,
            run,
          );
          if (failure === "key") {
            expect(
              prepareSubmission({
                ...options,
                companyKey: options.envelopeKey,
              }),
            ).toEqual(noSubmission);
            expect(prepareSubmission(options)).toEqual(noSubmission);
            return;
          }
          const earliest = run.loadRelease.mock.calls
            .map(([release]) => release)
            .find(({ request, expiresAt }) => expiresAt < request.deadline);
          assert(earliest);
          const clock = vi.spyOn(performance, "now");
          const current = vi.fn(() => live);
          current.mockImplementationOnce(() => live);
          current.mockImplementationOnce(() => live);
          current.mockImplementationOnce(() => {
            if (failure === "abort") {
              cancellation.abort();
            } else {
              clock.mockReturnValue(earliest.expiresAt);
              display.advanceTo(earliest.expiresAt);
            }
            return live;
          });
          try {
            const prepared = prepareSubmission({ ...options, current });
            expect(prepared).toEqual(noSubmission);
            expect(current).toHaveBeenCalledTimes(3);
          } finally {
            clock.mockRestore();
          }
        },
        { consented: true, earlierRelease: true },
      );
    },
  );

  it.each(["retirement", "expiry"] as const)(
    "rejects independent display %s during the last live lease read",
    async (failure) => {
      await withDisplay(
        (display, run) => {
          const { options } = submissionFixture(display, run);
          const current = run.options.current;
          const live = current();
          const retire = vi.fn(() => {
            if (failure === "retirement") display.controller.abort();
            else display.advanceTo(display.job.deadline);
            return live;
          });
          const prepared = prepareSubmission({
            ...options,
            address: {
              transport: "direct",
              get value() {
                current
                  .mockReturnValueOnce(live)
                  .mockImplementationOnce(retire);
                return options.address.value;
              },
            },
          });
          expect(retire).toHaveBeenCalledTimes(1);
          expect(readPreviewSubmissionLease(display.lease)).toBeDefined();
          expect(options.signal.aborted).toBe(false);
          expect(prepared).toEqual(noSubmission);
        },
        { consented: true },
      );
    },
  );

  it.each(["retirement", "expiry"] as const)(
    "rejects lease %s during the last display clock read",
    async (failure) => {
      await withDisplay(
        (display, run) => {
          const { options } = submissionFixture(display, run);
          const earliest = run.loadRelease.mock.calls
            .map(([release]) => release)
            .find(({ request, expiresAt }) => expiresAt < request.deadline);
          assert(earliest);
          const timestamp = display.readTime();
          const clock = vi.spyOn(performance, "now");
          const retire = vi.fn(() => {
            if (failure === "retirement") run.owner.revoke();
            else clock.mockReturnValue(earliest.expiresAt);
            return timestamp;
          });
          try {
            const prepared = prepareSubmission({
              ...options,
              address: {
                transport: "direct",
                get value() {
                  display.readTime
                    .mockReturnValueOnce(timestamp)
                    .mockReturnValueOnce(timestamp)
                    .mockImplementationOnce(retire);
                  return options.address.value;
                },
              },
            });
            expect(retire).toHaveBeenCalledTimes(1);
            expect(readPreviewSubmissionLease(display.lease)).toBeUndefined();
            expect(display.controller.signal.aborted).toBe(false);
            expect(options.signal.aborted).toBe(false);
            expect(prepared).toEqual(noSubmission);
          } finally {
            clock.mockRestore();
          }
        },
        { consented: true, earlierRelease: true },
      );
    },
  );

  it("rejects the T92 deadline after the last display read", async () => {
    await withDisplay(
      (display, run) => {
        const { options } = submissionFixture(display, run);
        const timestamp = display.readTime();
        expect(timestamp).toBeLessThan(display.job.deadline);
        const clock = vi.spyOn(performance, "now");
        const finalSample = vi.fn(() => display.job.deadline);
        try {
          const prepared = prepareSubmission({
            ...options,
            address: {
              transport: "direct",
              get value() {
                display.readTime
                  .mockReturnValueOnce(timestamp)
                  .mockReturnValueOnce(timestamp)
                  .mockImplementationOnce(() => {
                    clock.mockImplementation(finalSample);
                    return timestamp;
                  });
                return options.address.value;
              },
            },
          });
          expect(prepared).toEqual(noSubmission);
          expect(finalSample).toHaveBeenCalledTimes(1);
          expect(readPreviewSubmissionLease(display.lease)).toBeDefined();
          expect(display.controller.signal.aborted).toBe(false);
          expect(options.signal.aborted).toBe(false);
        } finally {
          clock.mockRestore();
        }
      },
      { consented: true },
    );
  });

  it("bounds the byte size even when individual fields are valid", () => {
    const base = commitmentFixture("standard", "signing", 1, 1);
    const { plan } = base.assignment.review;
    const { id: recipientId } = plan.recipients[0];
    const [{ id: documentId }] = plan.documents;
    const scope = {
      companyId: base.review.companyId,
      envelopeId: base.review.envelopeId,
      reviewRevisionId: base.review.reviewRevisionId,
    };
    const fields = Array.from({ length: 70 }, (_, index) => ({
      id: id(800 + index),
      recipientId,
      documentId,
      page: 1,
      kind: "text",
      rect: { x: index * 100, y: 200, width: 70, height: 70 },
    }));
    const assignment = { ...scope, recipientId };
    const reviewed = {
      ...scope,
      plan: { ...plan, fields: [...plan.fields, ...fields] },
    };
    const entries = [
      { fieldId: plan.fields[0].id, kind: "signature", value: "A" },
      ...fields.map(({ id: fieldId }) => ({
        fieldId,
        kind: "text",
        value: "é".repeat(512),
      })),
    ];
    const checked = validateFieldSubmission(reviewed, assignment, {
      ...assignment,
      entries,
    });
    assert(checked.success);
    expect(encodeStandardEnteredFields(checked.draft)).toBeUndefined();
  });
});
