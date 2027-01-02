// SPDX-License-Identifier: AGPL-3.0-or-later

import { addAbortListener } from "node:events";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import {
  invitationId,
  invitationTime,
  type SubscribeInvitationCancellation,
} from "./invitation-contracts.ts";

const clockReading = z.strictObject({
  continuityId: invitationId,
  upperBoundUs: invitationTime,
});

type CancellationListener = Parameters<SubscribeInvitationCancellation>[0];
const maxCancellationListeners = 16;

export function deny(): never {
  throw new Error("Initial invitation unavailable.");
}

async function notifyCancellation(listener: CancellationListener) {
  try {
    await listener();
  } catch {
    // Adapter cleanup cannot change the window's outcome or expose its error.
  }
}

export function invitationWindow(
  readClock: () => unknown,
  parent: AbortSignal,
  clearCustody: () => void,
) {
  const listeners = new Set<CancellationListener>();
  const pending = new Set<(reason: Error) => void>();
  let disposed = false;
  let dispatchCancellation: Disposable | undefined;
  let deadline = performance.now() + 10_000;
  let absoluteDeadlineUs = Number.MAX_SAFE_INTEGER;
  let continuityId: string | undefined;
  let upperBoundUs = 0;
  let timeout: NodeJS.Timeout;

  const onCancel: SubscribeInvitationCancellation = (listener) => {
    if (disposed || listeners.size >= maxCancellationListeners) deny();
    const subscription = () => listener();
    listeners.add(subscription);
    return () => {
      listeners.delete(subscription);
    };
  };

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timeout);
    parentAbort[Symbol.dispose]();
    dispatchCancellation?.[Symbol.dispose]();
    clearCustody();
    for (const reject of pending) {
      reject(new Error("Initial invitation unavailable."));
    }
    pending.clear();

    const notifications = [...listeners];
    listeners.clear();
    for (const listener of notifications) {
      void notifyCancellation(listener);
    }
  }

  function beginDispatch(invocation: AbortSignal) {
    if (disposed) deny();
    const source = AbortSignal.any([invocation]);
    dispatchCancellation = addAbortListener(source, dispose);
    if (source.aborted) dispose();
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
    onCancel,
    beginDispatch,
    dispose,
    check,
    tighten,
    observe,
  };
}
