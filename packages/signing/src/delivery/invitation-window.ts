// SPDX-License-Identifier: AGPL-3.0-or-later

import { addAbortListener } from "node:events";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { invitationId, invitationTime } from "./invitation-contracts.ts";

const clockReading = z.strictObject({
  continuityId: invitationId,
  upperBoundUs: invitationTime,
});

const abort = AbortController.prototype.abort;

export function deny(): never {
  throw new Error("Initial invitation unavailable.");
}

function notifyAbort(controller: AbortController) {
  try {
    abort.call(controller);
  } catch {
    // Adapter notification cannot change the window's outcome.
  }
}

export function invitationWindow(
  readClock: () => unknown,
  parent: AbortSignal,
  clearCustody: () => void,
) {
  const controller = new AbortController();
  const pending = new Set<(reason: Error) => void>();
  let disposed = false;
  let dispatch:
    | { notification: AbortController; cancellation: Disposable }
    | undefined;
  let deadline = performance.now() + 10_000;
  let absoluteDeadlineUs = Number.MAX_SAFE_INTEGER;
  let continuityId: string | undefined;
  let upperBoundUs = 0;
  let timeout: NodeJS.Timeout;

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timeout);
    parentAbort[Symbol.dispose]();
    dispatch?.cancellation[Symbol.dispose]();
    clearCustody();
    for (const reject of pending) {
      reject(new Error("Initial invitation unavailable."));
    }
    pending.clear();

    notifyAbort(controller);
    if (dispatch) notifyAbort(dispatch.notification);
  }

  function beginDispatch(invocation: AbortSignal) {
    if (disposed) deny();
    const source = AbortSignal.any([invocation]);
    const notification = new AbortController();
    dispatch = {
      notification,
      cancellation: addAbortListener(source, dispose),
    };
    if (source.aborted) dispose();
    return notification.signal;
  }

  function schedule() {
    clearTimeout(timeout);
    timeout = setTimeout(dispose, Math.ceil(deadline - performance.now()));
    timeout.unref();
  }

  function check(sampledAtUs = 0) {
    const observedAt = performance.now();
    if (disposed || observedAt >= deadline) deny();
    const reading = clockReading.parse(readClock());
    continuityId ??= reading.continuityId;
    if (
      reading.continuityId !== continuityId ||
      reading.upperBoundUs < Math.max(upperBoundUs, sampledAtUs) ||
      reading.upperBoundUs >= absoluteDeadlineUs
    ) {
      deny();
    }

    upperBoundUs = reading.upperBoundUs;
    if (absoluteDeadlineUs !== Number.MAX_SAFE_INTEGER) {
      // Leave one percent headroom for the qualified monotonic counter rate.
      const next =
        observedAt + ((absoluteDeadlineUs - upperBoundUs) / 1000) * 0.99;
      if (next < deadline) {
        deadline = next;
        schedule();
      }
    }
    if (disposed || performance.now() >= deadline) deny();
    return upperBoundUs;
  }

  function tighten(untilUs: number) {
    absoluteDeadlineUs = Math.min(absoluteDeadlineUs, untilUs);
    return check();
  }

  async function observe<T>(work: () => Promise<T>): Promise<T> {
    check();
    let rejectCancellation!: (reason: Error) => void;
    const cancellation = new Promise<never>((_, reject) => {
      rejectCancellation = reject;
    });
    pending.add(rejectCancellation);
    try {
      const result = await Promise.race([
        cancellation,
        Promise.resolve().then(() => {
          check();
          return work();
        }),
      ]);
      check();
      return result;
    } finally {
      pending.delete(rejectCancellation);
    }
  }

  const parentAbort = addAbortListener(parent, dispose);
  schedule();
  if (parent.aborted) dispose();

  return {
    signal: controller.signal,
    beginDispatch,
    dispose,
    check,
    tighten,
    observe,
  };
}
