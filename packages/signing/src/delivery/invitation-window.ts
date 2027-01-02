// SPDX-License-Identifier: AGPL-3.0-or-later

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
) {
  const controller = new AbortController();
  const { signal } = controller;
  let deadline = performance.now() + 10_000;
  let absoluteDeadlineUs = Number.MAX_SAFE_INTEGER;
  let continuityId: string | undefined;
  let upperBoundUs = 0;
  let timeout: NodeJS.Timeout;

  function dispose() {
    clearTimeout(timeout);
    parent.removeEventListener("abort", dispose);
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
    let cleanup: (() => void) | undefined;
    const pending = new Promise<never>((_, reject) => {
      stop.addEventListener("abort", aborted, { once: true });
      function aborted() {
        reject(new Error("Initial invitation unavailable."));
      }
      cleanup = () => stop.removeEventListener("abort", aborted);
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
      cleanup?.();
    }
  }

  schedule();
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();

  return { signal, dispose, check, tighten, observe };
}
