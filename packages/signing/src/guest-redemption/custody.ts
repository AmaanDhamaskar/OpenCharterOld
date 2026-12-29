// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ScheduledTarget } from "./contracts.ts";

/** Credential-process memory. A later T174 integration must own the read boundary. */
export function createCodeCustody() {
  const slots = new Map<
    string,
    { target: ScheduledTarget; code: string; retained: boolean }
  >();

  return function hold(target: ScheduledTarget, code: string, now: number) {
    const { operationId } = target.identity;
    const remaining = target.custodyExpiresAt - now;
    if (remaining <= 0 || slots.has(operationId)) {
      throw new Error("Code custody unavailable.");
    }
    slots.set(operationId, { target, code, retained: false });
    const timeout = setTimeout(dispose, remaining);
    timeout.unref();
    let disposed = false;

    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      slots.delete(operationId);
    }

    function retain(now: number) {
      const slot = slots.get(operationId);
      if (!slot || slot.retained || now >= target.custodyExpiresAt) {
        throw new Error("Code custody unavailable.");
      }
      slot.retained = true;
    }

    return Object.freeze({ dispose, retain });
  };
}
