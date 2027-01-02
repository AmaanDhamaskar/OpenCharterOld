// SPDX-License-Identifier: AGPL-3.0-or-later

import { performance } from "node:perf_hooks";
import type { ScheduledTarget } from "./contracts.ts";

/** Credential-process memory for the original T174 invocation. */
export function createCodeCustody() {
  const slots = new Map<
    string,
    { target: ScheduledTarget; code: string | undefined; retained: boolean }
  >();

  return function hold(
    target: ScheduledTarget,
    code: string,
    now: number,
    sampledAt: number,
  ) {
    const { operationId } = target.identity;
    const { custodyExpiresAt } = target;
    let deadline = sampledAt + (custodyExpiresAt - now);
    const remaining = deadline - performance.now();
    if (remaining <= 0 || slots.has(operationId)) {
      throw new Error("Code custody unavailable.");
    }
    const slot = { target, code: code as string | undefined, retained: false };
    slots.set(operationId, slot);
    const invalidation = new AbortController();
    let timeout = setTimeout(dispose, Math.ceil(remaining));
    timeout.unref();
    let disposed = false;

    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      slot.code = undefined;
      slots.delete(operationId);
      invalidation.abort();
    }

    function observeClock(now: number, sampledAt: number) {
      const nextDeadline = Math.min(
        deadline,
        sampledAt + (custodyExpiresAt - now),
      );
      const remaining = nextDeadline - performance.now();
      if (disposed || remaining <= 0) {
        dispose();
        throw new Error("Code custody unavailable.");
      }
      if (nextDeadline < deadline) {
        deadline = nextDeadline;
        clearTimeout(timeout);
        timeout = setTimeout(dispose, Math.ceil(remaining));
        timeout.unref();
      }
    }

    function retain(now: number) {
      if (
        disposed ||
        slot.retained ||
        now >= custodyExpiresAt ||
        performance.now() >= deadline
      ) {
        throw new Error("Code custody unavailable.");
      }
      slot.retained = true;
    }

    function take() {
      if (!slot.retained || disposed || performance.now() >= deadline) {
        dispose();
        return;
      }
      const value = slot.code;
      slot.code = undefined;
      if (value) return Buffer.from(value, "utf8");
    }

    return Object.freeze({
      slot: Object.freeze({}),
      invalidation: invalidation.signal,
      dispose,
      observeClock,
      retain,
      take,
    });
  };
}
