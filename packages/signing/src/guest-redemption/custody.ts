// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ScheduledTarget } from "./contracts.ts";

/** Credential-process memory. A later T174 integration must own the read boundary. */
export function createCodeCustody() {
  const slots = new Map<
    string,
    Readonly<{ target: ScheduledTarget; code: string }>
  >();

  return function hold(target: ScheduledTarget, code: string) {
    const { operationId } = target.identity;
    if (slots.has(operationId)) throw new Error("Code custody unavailable.");
    slots.set(operationId, { target, code });
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function dispose() {
      clearTimeout(timeout);
      slots.delete(operationId);
    }

    function retain(now: number) {
      if (
        timeout ||
        !slots.has(operationId) ||
        now >= target.custodyExpiresAt
      ) {
        throw new Error("Code custody unavailable.");
      }
      timeout = setTimeout(dispose, target.custodyExpiresAt - now);
      timeout.unref();
    }

    return Object.freeze({ dispose, retain });
  };
}
