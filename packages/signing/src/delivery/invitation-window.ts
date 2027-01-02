// SPDX-License-Identifier: AGPL-3.0-or-later

import { addAbortListener } from "node:events";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { invitationId, invitationTime } from "./invitation-contracts.ts";

const clockReading = z.strictObject({
  continuityId: invitationId,
  upperBoundUs: invitationTime,
});

export function deny(): never {
  throw new Error("Initial invitation unavailable.");
}

export function invitationWindow(
  readClock: () => unknown,
  parent: AbortSignal,
  clearCustody: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let deadline = performance.now() + 10_000;
  let absoluteDeadlineUs = Number.MAX_SAFE_INTEGER;
  let continuityId: string | undefined;
  let upperBoundUs = 0;
  let timeout: NodeJS.Timeout;

  function dispose() {
    if (signal.aborted) return;
    clearTimeout(timeout);
    parentAbort[Symbol.dispose]();
    clearCustody();
    controller.abort();
  }

  function schedule() {
    clearTimeout(timeout);
    timeout = setTimeout(dispose, Math.ceil(deadline - performance.now()));
    timeout.unref();
  }

  function check(sampledAtUs = 0) {
    const observedAt = performance.now();
    if (signal.aborted || observedAt >= deadline) deny();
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
    if (signal.aborted || performance.now() >= deadline) deny();
    return upperBoundUs;
  }

  function tighten(untilUs: number) {
    absoluteDeadlineUs = Math.min(absoluteDeadlineUs, untilUs);
    return check();
  }

  async function observe<T>(work: () => Promise<T>, stop = signal): Promise<T> {
    check();
    if (stop.aborted) deny();
    let cancellation: Disposable | undefined;
    const pending = new Promise<never>((_, reject) => {
      cancellation = addAbortListener(stop, () => {
        reject(new Error("Initial invitation unavailable."));
      });
    });
    try {
      const result = await Promise.race([
        pending,
        Promise.resolve().then(() => {
          if (stop.aborted) deny();
          check();
          return work();
        }),
      ]);
      if (stop.aborted) deny();
      check();
      return result;
    } finally {
      cancellation?.[Symbol.dispose]();
    }
  }

  const parentAbort = addAbortListener(parent, dispose);
  schedule();
  if (parent.aborted) dispose();

  return { signal, dispose, check, tighten, observe };
}
