// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { DraftProjection } from "../draft/presentation-projection.ts";
import {
  createDraftDisplay,
  readCheckedDraftDisplaySource,
  readReadyDraftDisplay,
} from "../draft/preview-display.ts";
import { closed, flowId, time } from "../guest-browser/contracts.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import type { loadCheckedDraft } from "./draft-worker-preview.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";
import type { FieldPlanWriter } from "./field-plan-response.ts";
import { hexDigest } from "./notice-contracts.ts";

const page = closed({
  slot: z.int().min(0).lt(pdfProcessingLimits.documents),
  page: z.int().min(0).lt(pdfProcessingLimits.pagesPerDocument),
  viewId: z.int().positive(),
  pixelDigest: hexDigest,
});
const presentation = closed({
  flowId,
  requestId: flowId,
  submitRequestId: flowId,
  draftVersion: flowId,
  valuesDigest: hexDigest,
  expiresAt: time,
  jobId: z.string().regex(/^[0-9a-f]{32}$/),
  challenge: hexDigest,
  bindingDigest: hexDigest,
  resultSetDigest: hexDigest,
  pages: z.array(page).min(1).max(pdfProcessingLimits.pagesPerSet),
});

/**
 * The qualified T120 adapter consumes a T270 action captured at dispatch on
 * this exact ingress exchange. It owns authentication and the parent/job/port
 * lifecycle. Times are mapped conservatively into the worker's trusted clock.
 */
export type TakeConfirmationPresentation = (ingress: unknown) =>
  | Readonly<{
      evidence: unknown;
      signal: AbortSignal;
      readCurrent: () => unknown;
      write: FieldPlanWriter;
    }>
  | undefined;

type Captured = NonNullable<ReturnType<TakeConfirmationPresentation>>;
type Checked = NonNullable<Awaited<ReturnType<typeof loadCheckedDraft>>>;

/** Replay only authenticated page observations against the original local lease. */
export function bindConfirmationPresentation(
  captured: Captured,
  projected: DraftProjection,
  checked: Checked,
  now: number,
  startedAt: number,
) {
  const evidence = presentation.parse(captured.evidence);
  const { expiresAt, pages } = evidence;
  const { authority, display: handoff } = checked.display;
  const version = checked.display.draftVersion;
  const source = readCheckedDraftDisplaySource(handoff);
  const slots = handoff.scope();
  requireFieldPlan(
    source &&
      slots &&
      !captured.signal.aborted &&
      expiresAt > now &&
      evidence.flowId === projected.flowId &&
      evidence.submitRequestId === projected.requestId &&
      evidence.draftVersion === projected.draftVersion &&
      evidence.valuesDigest === projected.valuesDigest &&
      pages.length === checked.pages.reduce((sum, count) => sum + count, 0),
  );
  const last = pages.at(-1);
  requireFieldPlan(last);
  const currentView = closed({
    jobId: z.literal(evidence.jobId),
    bindingDigest: z.literal(evidence.bindingDigest),
    resultSetDigest: z.literal(evidence.resultSetDigest),
    viewId: z.literal(last.viewId),
    expiresAt: time,
  });
  const deadline = Math.min(startedAt + (expiresAt - now), source.deadline);
  const signal = AbortSignal.any([captured.signal, checked.signal]);
  const readCurrent = captured.readCurrent.bind(captured);
  const job = Object.freeze({
    operation: "preview-fields" as const,
    jobId: evidence.jobId,
    challenge: evidence.challenge,
    bindingDigest: evidence.bindingDigest,
    resultSetDigest: evidence.resultSetDigest,
    binding: source.binding,
    slots,
    nextSendSeq: 1,
    nextReceiveSeq: 1,
    // These handles belong to the worker replay, not the browser port.
    generation: Object.freeze({}),
    port: Object.freeze({}),
    pane: Object.freeze({}),
    signal,
    deadline,
  });

  let activeExpiry = expiresAt;
  let latest = 0;
  const shown = new Set<string>();
  for (const { slot, page, viewId, pixelDigest } of pages) {
    const position = `${slot}:${page}`;
    requireFieldPlan(
      viewId > latest &&
        !shown.has(position) &&
        slots[slot]?.pageDigests[page] === pixelDigest,
    );
    latest = viewId;
    shown.add(position);
  }
  // A stale observation must leave the single-use handoff available.
  requireFieldPlan(live());

  let view = pages[0];
  let visited = false;
  const display = createDraftDisplay(() => {
    if (signal.aborted || (visited && !live())) return undefined;
    const fields = new Set(source.slots[view.slot]?.pages[view.page]?.fieldIds);
    return {
      job,
      authority,
      draftVersion: version,
      releaseIds: slots.map(({ releaseIds }) => releaseIds),
      pane: job.pane,
      visible: true,
      slot: view.slot,
      page: view.page,
      values: source.values.filter(({ fieldId }) => fields.has(fieldId)),
    };
  });

  try {
    requireFieldPlan(display.accept(handoff, job));
    for (const [index, observed] of pages.entries()) {
      view = observed;
      const { slot, page, pixelDigest } = observed;
      const request = display.request(slot, page);
      requireFieldPlan(
        request &&
          display.receive(
            job.generation,
            job.port,
            { ...request, type: "presented", seq: index + 1, pixelDigest },
            0,
          ),
      );
    }
    visited = true;
    const ready = readReadyDraftDisplay(display, handoff);
    requireFieldPlan(ready);
    return Object.freeze({
      requestId: evidence.requestId,
      deadline: activeExpiry,
      display,
      ready,
      signal,
      requireLive(at: number) {
        requireFieldPlan(
          readReadyDraftDisplay(display, handoff) === ready &&
            at < activeExpiry,
        );
        return activeExpiry;
      },
      close: display.clear,
    });
  } catch (error) {
    display.clear();
    checked.retire("cancel");
    throw error;
  }

  function live() {
    if (signal.aborted) return false;
    const observed = currentView.safeParse(readCurrent());
    if (!observed.success) return false;
    activeExpiry = Math.min(observed.data.expiresAt, activeExpiry);
    const expiresBy = Math.min(deadline, startedAt + (activeExpiry - now));
    return !signal.aborted && performance.now() < expiresBy;
  }
}
