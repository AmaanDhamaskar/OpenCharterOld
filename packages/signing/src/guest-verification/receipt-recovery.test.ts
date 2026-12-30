// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  resolveVerificationReceipt,
  type RecoveryRequest,
} from "./receipt-recovery.ts";

const request: RecoveryRequest = Object.freeze({
  target: Object.freeze({
    command: "verify_code",
    companyId: randomUUID(),
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    purpose: "sign",
    attemptId: null,
    challengeId: randomUUID(),
    operationId: randomUUID(),
    loginRole: "guest_fixture",
  }),
  original: Object.freeze({
    backendPid: 1031,
    xid: "4294967419",
    loginRole: "guest_fixture",
  }),
});
const valid = {
  source: "recovery",
  backendPid: 1032,
  target: request.target,
  commandTag: "COMMIT",
  readyStatus: "I",
  outcome: "session_created",
};


it.each(["session_created", "metered_denial"] as const)(
  "resolves an exact %s receipt after recovery commits",
  async (outcome) => {
    const recover = vi.fn(async () => ({
      ...valid,
      target: { ...request.target },
      outcome,
    }));
    const result = await resolveVerificationReceipt(recover, request, {
      signal: new AbortController().signal,
      requireLive: () => 1_000,
    });
    expect(result).toBe(outcome);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledWith(request, expect.any(Object));
  },
);

it.each([
  { target: { companyId: randomUUID() } },
  { target: { envelopeId: randomUUID() } },
  { target: { reviewRevisionId: randomUUID() } },
  { target: { assignmentId: randomUUID() } },
  { target: { purpose: "view" } },
  { target: { attemptId: randomUUID() } },
  { target: { challengeId: randomUUID() } },
  { target: { operationId: randomUUID() } },
  { target: { loginRole: "crossed_fixture" } },
  { target: { command: "other" } },
  { source: "original" },
  { backendPid: request.original.backendPid },
  { commandTag: "ROLLBACK" },
  { readyStatus: undefined },
  { readyStatus: "T" },
  { outcome: undefined },
])("leaves crossed or unconfirmed history unresolved", async (change) => {
  const { target, ...changes } = change;
  const recover = vi.fn(async () => ({
    ...valid,
    ...changes,
    target: { ...request.target, ...target },
  }));
  const result = await resolveVerificationReceipt(recover, request, {
    signal: new AbortController().signal,
    requireLive: Date.now,
  });
  expect(result).toBeUndefined();
  expect(recover).toHaveBeenCalledTimes(1);
});

it.each(["aborted", "expired"] as const)(
  "discards an otherwise exact %s recovery",
  async (mode) => {
    let now = 1_000;
    const controller = new AbortController();
    const recover = vi.fn(async () => {
      if (mode === "aborted") controller.abort("Discard this diagnostic.");
      else now += 2_000;
      return valid;
    });
    expect(
      await resolveVerificationReceipt(recover, request, {
        signal: controller.signal,
        requireLive: () => now,
      }),
    ).toBeUndefined();
    expect(recover).toHaveBeenCalledTimes(1);
  },
);
