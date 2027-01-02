// SPDX-License-Identifier: AGPL-3.0-or-later

import { envelopePlanLimits } from "../envelope-plan.ts";
import {
  draftValuesDigest,
  readDraftProjection,
  type DraftProjection,
} from "./presentation-projection.ts";
import {
  createDraftDisplay,
  readReadyDraftDisplay,
  registerCheckedDraftDisplay,
} from "./preview-display.ts";

const submitPath = "/signing/guest/submit-draft";
const json = "application/json; charset=utf-8";
const responsePolicy =
  "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";
const used = new WeakSet<object>();
type Display = ReturnType<typeof createDraftDisplay>;
type Job = Parameters<Display["accept"]>[1];
type Preview = Parameters<typeof registerCheckedDraftDisplay>[0];
type Shown = Readonly<{
  slot: number;
  page: number;
  viewId: number;
  pixelDigest: string;
}>;
type LiveJob = Pick<
  Job,
  | "operation"
  | "jobId"
  | "challenge"
  | "bindingDigest"
  | "generation"
  | "pane"
  | "signal"
  | "deadline"
> &
  Readonly<{ port: MessagePort }>;

type Accepted = Readonly<{
  job: Job;
  exchange: object;
  requestId: string;
  draftVersion: string;
  // From the independently checked layout, in granted slot and page order.
  pageFields: readonly (readonly (readonly string[])[])[];
}>;

type Options = Readonly<{
  origin: string;
  flowId: string;
  exchange: object;
  authority: object;
  draftVersion: object;
  values: Preview["values"];
  job: LiveJob;
  // The original T256 document deadline, with its retained clock offset.
  documentDeadline: () => number;
  visibility: EventTarget;
  lifecycle: AbortSignal;
  // Also check the original document, active tab, job and pane during delivery.
  current: () => boolean;
  observe: Parameters<typeof createDraftDisplay>[0];
  // The trusted transport returns the private projection only after the
  // original T120 exchange and complete checked preview delivery succeed.
  submit: (
    request: Readonly<{
      exchange: object;
      url: string;
      signal: AbortSignal;
    }>,
  ) => Promise<
    Readonly<{ exchange: object; response: Response; projection: string }>
  >;
  // Only the trusted T92 job table can provide these accepted, independent facts.
  accepted: (signal: AbortSignal) => Promise<Accepted | undefined>;
  clearPane: () => void;
  onPresented?: (slot: number, page: number) => boolean;
  now?: () => number;
}>;

function matchesJob(actual: Job, expected: LiveJob) {
  return (
    actual.operation === expected.operation &&
    actual.jobId === expected.jobId &&
    actual.challenge === expected.challenge &&
    actual.bindingDigest === expected.bindingDigest &&
    actual.generation === expected.generation &&
    actual.port === expected.port &&
    actual.pane === expected.pane &&
    actual.signal === expected.signal &&
    actual.deadline === expected.deadline
  );
}

function matchesSlots(projection: DraftProjection, accepted: Accepted) {
  const { slots } = accepted.job;
  return (
    slots.length === projection.slots.length &&
    accepted.pageFields.length === slots.length &&
    projection.slots.every((slot, index) => {
      const result = slots[index];
      const fields = accepted.pageFields[index];
      return (
        result.documentSlot === slot.documentSlot &&
        result.documentId === slot.documentId &&
        result.documentVersionId === slot.documentVersionId &&
        result.resourceId === slot.resourceId &&
        result.ciphertextVersionId === slot.ciphertextVersionId &&
        result.releaseIds.length === slot.releases.length &&
        slot.releases.every(({ id }, role) => result.releaseIds[role] === id) &&
        result.pageDigests.length === slot.pages.length &&
        fields.length === slot.pages.length &&
        slot.pages.every(
          ({ pixelDigest, fieldIds }, page) =>
            result.pageDigests[page] === pixelDigest &&
            fields[page].length === fieldIds.length &&
            fieldIds.every((field, index) => fields[page][index] === field),
        )
      );
    })
  );
}

/** Own one private handoff and presentation on the original parent port. */
export async function openBrokerDraftPresentation(options: Options) {
  const {
    origin,
    flowId,
    exchange,
    authority,
    draftVersion,
    job: pendingJob,
    lifecycle,
    visibility,
    documentDeadline: readDocumentDeadline,
    current,
    observe,
    submit,
    accepted: readAccepted,
    clearPane,
    now = () => performance.now(),
  } = options;
  const { port, generation, signal: jobSignal } = pendingJob;
  const owned = [exchange, generation, port];
  if (
    !Object.isFrozen(pendingJob) ||
    !(port instanceof MessagePort) ||
    owned.some((identity) => used.has(identity))
  ) {
    return undefined;
  }
  for (const identity of owned) used.add(identity);

  const lifetime = new AbortController();
  const { signal } = lifetime;
  let finish: () => void = () => {};
  const retired = new Promise<undefined>((resolve) => {
    finish = () => resolve(undefined);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledDeadline: number | undefined;
  let lastTime = -1;
  let deadline = pendingJob.deadline;
  let job: Job | undefined;
  let handoff: object | undefined;
  let scope: DraftProjection | undefined;
  const shown = new Map<string, Shown>();

  function retire() {
    if (signal.aborted) return;
    lifetime.abort();
    finish();
    clearTimeout(timer);
    lifecycle.removeEventListener("abort", retire);
    jobSignal.removeEventListener("abort", retire);
    visibility.removeEventListener("visibilitychange", retire);
    port.removeEventListener("message", receive);
    port.removeEventListener("messageerror", retire);
    port.removeEventListener("close", retire);
    port.close();
    display.clear();
    job = undefined;
    handoff = undefined;
    scope = undefined;
    shown.clear();
    clearPane();
  }

  function recheckDeadline() {
    scheduledDeadline = undefined;
    clock();
  }

  function clock() {
    try {
      deadline = Math.min(deadline, readDocumentDeadline());
      const isCurrent = current() === true;
      const tick = now();
      if (
        !signal.aborted &&
        !lifecycle.aborted &&
        !jobSignal.aborted &&
        Number.isFinite(tick) &&
        Number.isFinite(deadline) &&
        tick >= 0 &&
        tick >= lastTime &&
        tick < deadline &&
        isCurrent
      ) {
        if (lastTime === -1) deadline = Math.min(deadline, tick + 165_000);
        lastTime = tick;
        if (scheduledDeadline !== deadline) {
          clearTimeout(timer);
          scheduledDeadline = deadline;
          timer = setTimeout(recheckDeadline, Math.ceil(deadline - tick));
        }
        return tick;
      }
    } catch {
      // Loss of any original document or job observation retires the view.
    }
    retire();
    return NaN;
  }

  const display = createDraftDisplay(observe, clock, retire);

  function receive(event: MessageEvent<unknown>) {
    if (event.currentTarget !== port || signal.aborted) return;
    for (const transferred of event.ports) transferred.close();
    if (
      !job ||
      !display.receive(generation, port, event.data, event.ports.length)
    ) {
      retire();
      return;
    }
    // T239 accepted the closed message on the bound port above.
    const { slot, page, viewId, pixelDigest } = event.data as Shown;
    const key = slot + ":" + page;
    shown.delete(key);
    shown.set(key, Object.freeze({ slot, page, viewId, pixelDigest }));
    try {
      if (options.onPresented?.(slot, page) === false) retire();
    } catch {
      retire();
    }
  }

  try {
    if (
      origin.length > 512 ||
      !origin.startsWith("https://") ||
      new URL(origin).origin !== origin ||
      pendingJob.operation !== "preview-fields" ||
      options.values.length < 1 ||
      options.values.length > envelopePlanLimits.fields
    ) {
      retire();
      return undefined;
    }
    const values = Object.freeze(
      options.values.map((entry) => Object.freeze({ ...entry })),
    );
    lifecycle.addEventListener("abort", retire, { once: true });
    jobSignal.addEventListener("abort", retire, { once: true });
    visibility.addEventListener("visibilitychange", retire, { once: true });
    port.addEventListener("messageerror", retire, { once: true });
    port.addEventListener("close", retire, { once: true });
    const url = origin + submitPath;
    const started = clock();
    if (!Number.isFinite(started)) return undefined;

    const delivery = await Promise.race([
      submit(Object.freeze({ exchange, url, signal })),
      retired,
    ]);
    if (!Number.isFinite(clock())) return undefined;
    const response = delivery?.response;
    scope = readDraftProjection(delivery?.projection);
    if (
      !scope ||
      delivery?.exchange !== exchange ||
      !(response instanceof Response) ||
      response.type !== "basic" ||
      response.status !== 200 ||
      response.redirected ||
      response.url !== url ||
      !response.bodyUsed ||
      response.headers.get("cache-control") !== "private, no-store" ||
      response.headers.get("content-type") !== json ||
      response.headers.get("content-security-policy") !== responsePolicy ||
      response.headers.get("referrer-policy") !== "no-referrer" ||
      response.headers.get("x-content-type-options") !== "nosniff" ||
      scope.flowId !== flowId ||
      !Number.isFinite(clock())
    ) {
      retire();
      return undefined;
    }

    const slots = scope.slots.map(({ releases, pages, ...identity }) =>
      Object.freeze({
        ...identity,
        releases: Object.freeze(
          releases.map(({ id, remainingMs }) =>
            Object.freeze({ id, expiresAt: started + remainingMs }),
          ),
        ),
        pages: Object.freeze(
          pages.map(({ pixelDigest, fieldIds }) =>
            Object.freeze({ pixelDigest, fieldIds: Object.freeze(fieldIds) }),
          ),
        ),
      }),
    );
    deadline = Math.min(
      deadline,
      started + scope.sessionRemainingMs,
      started + scope.reviewRemainingMs,
      started + scope.previewRemainingMs,
      ...slots.flatMap(({ releases }) =>
        releases.map(({ expiresAt }) => expiresAt),
      ),
    );
    if (!Number.isFinite(clock())) return undefined;
    const accepted = await Promise.race([readAccepted(signal), retired]);
    if (
      !accepted ||
      accepted.exchange !== exchange ||
      accepted.requestId !== scope.requestId ||
      accepted.draftVersion !== scope.draftVersion ||
      !matchesJob(accepted.job, pendingJob) ||
      accepted.job.binding.sessionId !== scope.sessionId ||
      accepted.job.binding.assignmentId !== scope.assignmentId ||
      accepted.job.binding.reviewRevisionId !== scope.reviewRevisionId ||
      accepted.job.binding.reviewCommitment !== scope.reviewCommitment ||
      accepted.job.binding.draftVersion !== draftVersion ||
      !matchesSlots(scope, accepted) ||
      !Number.isFinite(clock())
    ) {
      retire();
      return undefined;
    }

    const fieldSet = new Set(
      slots.flatMap(({ pages }) => pages.flatMap(({ fieldIds }) => fieldIds)),
    );
    if (
      values.length !== fieldSet.size ||
      !values.every(({ fieldId }) => fieldSet.delete(fieldId)) ||
      (await Promise.race([draftValuesDigest(values), retired])) !==
        scope.valuesDigest ||
      !Number.isFinite(clock())
    ) {
      retire();
      return undefined;
    }

    job = accepted.job;
    handoff = registerCheckedDraftDisplay({
      authority,
      binding: job.binding,
      slots,
      values,
      retirementSignal: signal,
      isCurrent: () => Number.isFinite(clock()),
      deadline,
    });
    if (!display.accept(handoff, job)) {
      retire();
      return undefined;
    }

    port.addEventListener("message", receive);
    port.start();

    return Object.freeze({
      present(slot: number, page: number) {
        try {
          const request = display.request(slot, page);
          if (!request || !display.canSend(request)) return false;
          port.postMessage(request);
          return true;
        } catch {
          retire();
          return false;
        }
      },
      isReady: display.isReady,
      capture() {
        const ready = handoff && readReadyDraftDisplay(display, handoff);
        if (!ready || !job || !scope) return undefined;
        const {
          flowId,
          requestId: submitRequestId,
          draftVersion,
          valuesDigest,
        } = scope;
        return Object.freeze({
          flowId,
          submitRequestId,
          draftVersion,
          valuesDigest,
          jobId: job.jobId,
          challenge: job.challenge,
          bindingDigest: job.bindingDigest,
          resultSetDigest: job.resultSetDigest,
          pages: Object.freeze([...shown.values()]),
          signal,
          readCurrent() {
            if (!handoff || readReadyDraftDisplay(display, handoff) !== ready) {
              return undefined;
            }
            const remainingMs = Math.floor(deadline - lastTime);
            return remainingMs > 0
              ? Object.freeze({ ...ready, remainingMs })
              : undefined;
          },
        });
      },
      signal,
      retire,
    });
  } catch {
    retire();
    return undefined;
  }
}
