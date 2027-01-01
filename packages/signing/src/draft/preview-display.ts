// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { validateFieldSubmission } from "../field-submissions.ts";
import { isPdfJobAborted } from "../pdf/job-cancellation.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { recordData } from "../sealed/browser-data.ts";

type Entry = Extract<
  ReturnType<typeof validateFieldSubmission>,
  { success: true }
>["draft"]["entries"][number];
type Release = Readonly<{ id: string; expiresAt: number }>;
type SlotIdentity = Readonly<{
  documentSlot: number;
  documentId: string;
  documentVersionId: string;
  resourceId: string;
  ciphertextVersionId: string;
}>;
type CheckedSlot = SlotIdentity &
  Readonly<{
    releases: readonly Release[];
    pages: readonly Readonly<{
      pixelDigest: string;
      fieldIds: readonly string[];
    }>[];
  }>;
type DraftBinding = Readonly<{
  sessionId: string;
  assignmentId: string;
  reviewRevisionId: string;
  reviewCommitment: string;
  draftVersion: object;
}>;
type CheckedPreview = Readonly<{
  authority: object;
  binding: DraftBinding;
  slots: readonly CheckedSlot[];
  values: readonly Entry[];
  retirementSignal: AbortSignal;
  isCurrent: () => boolean;
  deadline: number;
}>;
type ResultSlot = SlotIdentity &
  Readonly<{
    releaseIds: readonly string[];
    pageDigests: readonly string[];
  }>;

type AcceptedJob = Readonly<{
  operation: "preview-fields";
  jobId: string;
  challenge: string;
  bindingDigest: string;
  // The parent supplies this from the verified T92 job, alongside its digest.
  binding: DraftBinding;
  resultSetDigest: string;
  slots: readonly ResultSlot[];
  nextSendSeq: number;
  nextReceiveSeq: number;
  generation: object;
  port: object;
  pane: object;
  signal: AbortSignal;
  deadline: number;
}>;

type Page = Readonly<{ slot: number; page: number }>;
type VisibleReview = Page &
  Readonly<{
    job: AcceptedJob;
    authority: object;
    draftVersion: object;
    releaseIds: readonly (readonly string[])[];
    pane: object;
    visible: boolean;
    values: readonly Entry[];
  }>;

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const counter = z.int().positive().lt(Number.MAX_SAFE_INTEGER);
const presented = z.strictObject({
  v: z.literal(1),
  type: z.literal("presented"),
  jobId: z.string().regex(/^[0-9a-f]{32}$/),
  challenge: digest,
  seq: counter,
  bindingDigest: digest,
  resultSetDigest: digest,
  slot: z.int().min(0).lt(pdfProcessingLimits.documents),
  page: z.int().min(0).lt(pdfProcessingLimits.pagesPerDocument),
  viewId: counter,
  pixelDigest: digest,
});
type Present = Readonly<
  Omit<z.output<typeof presented>, "type" | "pixelDigest"> & {
    type: "present";
  }
>;

type ReadyEvidence = Readonly<{
  jobId: string;
  bindingDigest: string;
  resultSetDigest: string;
  viewId: number;
}>;

const readyDisplays = new WeakMap<
  object,
  Readonly<{
    readReady: (handoff: object) => ReadyEvidence | undefined;
    isCurrentAt: (evidence: ReadyEvidence, timestamp: number) => boolean;
  }>
>();

/** Resolve evidence for this exact checked handoff and current presentation. */
export function readReadyDraftDisplay(display: object, handoff: object) {
  return readyDisplays.get(display)?.readReady(handoff);
}

/** Check the same presentation after all live reads using the shared clock. */
export function isReadyDraftDisplayCurrentAt(
  display: object,
  evidence: ReadyEvidence,
  timestamp: number,
) {
  return readyDisplays.get(display)?.isCurrentAt(evidence, timestamp) === true;
}

const checked = new WeakMap<
  object,
  Readonly<{
    preview: CheckedPreview;
    slots: readonly ResultSlot[];
    forget: () => void;
  }>
>();

function readScope(this: object) {
  const source = checked.get(this);
  return source?.preview.isCurrent() ? source.slots : undefined;
}

/** Read the checked source only in the trusted broker before transport. */
export function readCheckedDraftDisplaySource(handoff: object) {
  const source = checked.get(handoff)?.preview;
  return source?.isCurrent() ? source : undefined;
}

/** Register the private, single-use handoff inside the complete T238 lease. */
export function registerCheckedDraftDisplay(preview: CheckedPreview) {
  const slots = Object.freeze(
    preview.slots.map(
      ({
        documentSlot,
        documentId,
        documentVersionId,
        resourceId,
        ciphertextVersionId,
        releases,
        pages,
      }) =>
        Object.freeze({
          documentSlot,
          documentId,
          documentVersionId,
          resourceId,
          ciphertextVersionId,
          releaseIds: Object.freeze(releases.map(({ id }) => id)),
          pageDigests: Object.freeze(
            pages.map(({ pixelDigest }) => pixelDigest),
          ),
        }),
    ),
  );
  function forget() {
    checked.delete(handoff);
    preview.retirementSignal.removeEventListener("abort", forget);
  }
  const handoff = Object.freeze({ scope: readScope });
  if (!preview.retirementSignal.aborted) {
    checked.set(handoff, { preview, slots, forget });
    preview.retirementSignal.addEventListener("abort", forget, { once: true });
  }
  return handoff;
}

function sameList(actual: readonly string[], expected: readonly string[]) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((value, index) => actual[index] === value)
  );
}

function matchesResult(
  actual: readonly ResultSlot[],
  slots: readonly ResultSlot[],
) {
  return (
    Array.isArray(actual) &&
    actual.length === slots.length &&
    slots.every((expected, index) => {
      const slot = actual[index];
      return (
        slot?.documentSlot === expected.documentSlot &&
        slot.documentId === expected.documentId &&
        slot.documentVersionId === expected.documentVersionId &&
        slot.resourceId === expected.resourceId &&
        slot.ciphertextVersionId === expected.ciphertextVersionId &&
        sameList(slot.releaseIds, expected.releaseIds) &&
        sameList(slot.pageDigests, expected.pageDigests)
      );
    })
  );
}

type Active = {
  job: AcceptedJob;
  jobSignal: AbortSignal;
  leaseSignal: AbortSignal;
  handoff: object;
  preview: CheckedPreview;
  slots: readonly ResultSlot[];
  values: ReadonlyMap<string, Entry>;
  visited: readonly Uint8Array[];
  remaining: number;
  deadline: number;
  lastTime: number;
  sendSeq: number;
  receiveSeq: number;
  pending?: Readonly<{ request: Present; deadline: number }>;
  shown?: Page & { evidence: ReadyEvidence };
  timer?: ReturnType<typeof setTimeout>;
  retire: () => void;
};

/** Own a private display record for one trusted parent. */
export function createDraftDisplay(
  observe: () => VisibleReview | undefined,
  now = () => performance.now(),
  onRetire?: () => void,
) {
  let active: Active | undefined;
  let viewId = 0;

  function clear() {
    active?.retire();
  }

  function time(state: Active) {
    const value = now();
    if (
      !Number.isFinite(value) ||
      value < state.lastTime ||
      value >= (state.pending?.deadline ?? state.deadline)
    ) {
      state.retire();
      return undefined;
    }
    state.lastTime = value;
    return value;
  }

  function arm(state: Active) {
    clearTimeout(state.timer);
    const value = time(state);
    if (value === undefined) return;
    const deadline = state.pending?.deadline ?? state.deadline;
    state.timer = setTimeout(() => arm(state), Math.ceil(deadline - value));
  }

  function current(state: Active) {
    try {
      if (time(state) === undefined) return undefined;
      const view = observe();
      if (
        view?.job === state.job &&
        view.pane === state.job.pane &&
        view.visible === true &&
        view.authority === state.preview.authority &&
        view.draftVersion === state.preview.binding.draftVersion &&
        matchesResult(view.job.slots, state.slots) &&
        Array.isArray(view.releaseIds) &&
        view.releaseIds.length === state.slots.length &&
        state.slots.every(({ releaseIds }, index) =>
          sameList(view.releaseIds[index], releaseIds),
        ) &&
        !state.jobSignal.aborted &&
        !state.leaseSignal.aborted &&
        state.preview.isCurrent() &&
        active === state &&
        time(state) !== undefined
      ) {
        return view;
      }
    } catch {
      // Loss of trusted observations retires the display.
    }
    state.retire();
    return undefined;
  }

  function matchesValues(state: Active, page: Page, view: VisibleReview) {
    if (view.slot !== page.slot || view.page !== page.page) return false;
    const fields = state.preview.slots[page.slot]?.pages[page.page]?.fieldIds;
    if (!fields || !Array.isArray(view.values)) return false;
    if (view.values.length !== fields.length) return false;
    const expected = new Set(fields);
    return (
      view.values.every((observed) => {
        if (!observed) return false;
        const { fieldId, kind, value } = observed;
        const entry = state.values.get(fieldId);
        return (
          expected.delete(fieldId) &&
          entry !== undefined &&
          entry.kind === kind &&
          entry.value === value
        );
      }) && expected.size === 0
    );
  }

  function accept(handoff: object, job: AcceptedJob) {
    clear();
    const found = checked.get(handoff);
    if (!found) return false;
    found.forget();
    if (!Object.isFrozen(job)) return false;
    const { preview, slots } = found;
    const { binding: expected, retirementSignal: leaseSignal } = preview;
    const { binding, signal: jobSignal } = job;
    if (
      job.operation !== "preview-fields" ||
      jobSignal.aborted ||
      leaseSignal.aborted ||
      !presented.shape.jobId.safeParse(job.jobId).success ||
      !digest.safeParse(job.challenge).success ||
      !digest.safeParse(job.bindingDigest).success ||
      !digest.safeParse(job.resultSetDigest).success ||
      !counter.safeParse(job.nextSendSeq).success ||
      !counter.safeParse(job.nextReceiveSeq).success ||
      !binding ||
      !Object.isFrozen(binding) ||
      binding.sessionId !== expected.sessionId ||
      binding.assignmentId !== expected.assignmentId ||
      binding.reviewRevisionId !== expected.reviewRevisionId ||
      binding.reviewCommitment !== expected.reviewCommitment ||
      binding.draftVersion !== expected.draftVersion ||
      !matchesResult(job.slots, slots)
    ) {
      return false;
    }
    let deadline = Math.min(job.deadline, preview.deadline);
    for (const slot of preview.slots) {
      for (const release of slot.releases) {
        deadline = Math.min(deadline, release.expiresAt);
      }
    }
    const timestamp = now();
    if (
      !Number.isFinite(deadline) ||
      !Number.isFinite(timestamp) ||
      timestamp >= deadline
    ) {
      return false;
    }
    const visited = slots.map(
      ({ pageDigests }) => new Uint8Array(pageDigests.length),
    );
    const remaining = visited.reduce((sum, pages) => sum + pages.length, 0);
    if (remaining === 0) return false;
    const state: Active = {
      job,
      jobSignal,
      leaseSignal,
      handoff,
      preview,
      slots,
      values: new Map(preview.values.map((entry) => [entry.fieldId, entry])),
      visited,
      remaining,
      deadline,
      lastTime: timestamp,
      sendSeq: job.nextSendSeq,
      receiveSeq: job.nextReceiveSeq,
      retire() {
        if (active !== state) return;
        active = undefined;
        clearTimeout(state.timer);
        jobSignal.removeEventListener("abort", state.retire);
        leaseSignal.removeEventListener("abort", state.retire);
        onRetire?.();
      },
    };
    active = state;
    jobSignal.addEventListener("abort", state.retire, { once: true });
    leaseSignal.addEventListener("abort", state.retire, { once: true });
    if (!current(state)) return false;
    arm(state);
    return active === state;
  }

  function request(slot: number, page: number): Present | undefined {
    const state = active;
    if (!state) return undefined;
    const view = current(state);
    if (!view || state.pending) return undefined;
    if (
      !presented.shape.slot.safeParse(slot).success ||
      !presented.shape.page.safeParse(page).success ||
      !counter.safeParse(state.sendSeq).success ||
      !counter.safeParse(viewId + 1).success ||
      !matchesValues(state, { slot, page }, view)
    ) {
      state.retire();
      return undefined;
    }
    const request: Present = Object.freeze({
      v: 1,
      type: "present",
      jobId: state.job.jobId,
      challenge: state.job.challenge,
      bindingDigest: state.job.bindingDigest,
      resultSetDigest: state.job.resultSetDigest,
      seq: state.sendSeq++,
      slot,
      page,
      viewId: ++viewId,
    });
    state.pending = {
      request,
      deadline: Math.min(state.deadline, state.lastTime + 5_000),
    };
    arm(state);
    return active === state ? request : undefined;
  }

  function canSend(request: Present) {
    const state = active;
    return (
      state !== undefined &&
      time(state) !== undefined &&
      active === state &&
      state.pending?.request === request &&
      !state.jobSignal.aborted &&
      !state.leaseSignal.aborted
    );
  }

  function receive(
    generation: object,
    port: object,
    data: unknown,
    ports: number,
  ) {
    const state = active;
    if (
      !state ||
      generation !== state.job.generation ||
      port !== state.job.port
    ) {
      return false;
    }
    try {
      const view = current(state);
      const pending = state.pending;
      if (view && pending && ports === 0) {
        const reply = presented.safeParse(recordData(data, 11));
        const request = pending.request;
        const { slot, page } = request;
        if (
          reply.success &&
          reply.data.jobId === request.jobId &&
          reply.data.challenge === request.challenge &&
          reply.data.seq === state.receiveSeq &&
          reply.data.bindingDigest === request.bindingDigest &&
          reply.data.resultSetDigest === request.resultSetDigest &&
          reply.data.slot === slot &&
          reply.data.page === page &&
          reply.data.viewId === request.viewId &&
          reply.data.pixelDigest === state.slots[slot].pageDigests[page] &&
          matchesValues(state, request, view) &&
          active === state &&
          time(state) !== undefined
        ) {
          const pages = state.visited[slot];
          if (!pages[page]) {
            pages[page] = 1;
            state.remaining--;
          }
          state.receiveSeq++;
          state.shown = {
            slot,
            page,
            evidence: Object.freeze({
              jobId: request.jobId,
              bindingDigest: request.bindingDigest,
              resultSetDigest: request.resultSetDigest,
              viewId: request.viewId,
            }),
          };
          state.pending = undefined;
          arm(state);
          return active === state;
        }
      }
    } catch {
      // An active-channel protocol error has the same terminal outcome.
    }
    state.retire();
    return false;
  }

  function isCurrentAt(evidence: ReadyEvidence, timestamp: number) {
    const state = active;
    return (
      state !== undefined &&
      state.shown?.evidence === evidence &&
      !state.pending &&
      Number.isFinite(timestamp) &&
      timestamp >= state.lastTime &&
      timestamp < state.deadline &&
      !isPdfJobAborted(state.jobSignal) &&
      !isPdfJobAborted(state.leaseSignal)
    );
  }

  function readReady(handoff?: object) {
    const state = active;
    if (!state || (handoff && handoff !== state.handoff)) return undefined;
    const view = current(state);
    const shown = state.shown;
    if (!view || state.pending || !shown) return undefined;
    if (view.slot !== shown.slot || view.page !== shown.page) {
      return undefined;
    }
    if (!matchesValues(state, shown, view)) {
      state.retire();
      return undefined;
    }
    if (state.remaining !== 0) return undefined;
    const timestamp = time(state);
    return timestamp !== undefined && isCurrentAt(shown.evidence, timestamp)
      ? shown.evidence
      : undefined;
  }

  const display = Object.freeze({
    accept,
    request,
    canSend,
    receive,
    isReady: () => readReady() !== undefined,
    clear,
  });
  readyDisplays.set(display, { readReady, isCurrentAt });
  return display;
}
