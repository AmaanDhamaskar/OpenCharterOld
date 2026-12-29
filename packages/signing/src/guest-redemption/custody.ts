// SPDX-License-Identifier: AGPL-3.0-or-later

import { performance } from "node:perf_hooks";
import type { ScheduledTarget } from "./contracts.ts";

/** Credential-process memory. A later T174 integration must own the read boundary. */
export function createCodeCustody() {
  const slots = new Map<
    string,
    { target: ScheduledTarget; code: string; retained: boolean }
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
    slots.set(operationId, { target, code, retained: false });
    let timeout = setTimeout(dispose, Math.ceil(remaining));
    timeout.unref();
    let disposed = false;

    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      slots.delete(operationId);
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
      const slot = slots.get(operationId);
      if (
        !slot ||
        slot.retained ||
        now >= custodyExpiresAt ||
        performance.now() >= deadline
      ) {
        throw new Error("Code custody unavailable.");
      }
      slot.retained = true;
    }

    return Object.freeze({ dispose, observeClock, retain });
  };
}
