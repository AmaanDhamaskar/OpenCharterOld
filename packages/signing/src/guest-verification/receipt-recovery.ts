// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { closed } from "../guest-browser/contracts.ts";
import { observeAbort } from "../guest-redemption/contracts.ts";
import { receiptTarget } from "./contracts.ts";
import type { Guard, Transaction } from "./worker-contracts.ts";

const recoveryWindow = 2_000;

export type RecoveryRequest = Readonly<{
  target: Readonly<z.output<typeof receiptTarget>>;
  original: Transaction;
}>;

export type RecoverReceipt = (
  request: RecoveryRequest,
  guard: Guard,
) => Promise<unknown>;

export const recoveryOutcome = z.enum(["session_created", "metered_denial"]);

const recoveryCommit = closed({
  source: z.literal("recovery"),
  target: receiptTarget,
  backendPid: z.int().positive().max(0x7fff_ffff),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
  outcome: recoveryOutcome,
});

// Company and login come from the qualified T213 workload. The chosen
// statement supplies the purpose, command and null attempt.
export function receiptRecoveryFrame(target: RecoveryRequest["target"]) {
  const scope = receiptTarget.parse(target);
  if (scope.purpose === "final-confirmation") {
    throw new Error("Guest verification receipt unavailable.");
  }
  const ids = [
    scope.envelopeId,
    scope.reviewRevisionId,
    scope.assignmentId,
    scope.challengeId,
    scope.operationId,
  ];
  return Buffer.from(ids.join("").replaceAll("-", ""), "hex");
}

export async function resolveVerificationReceipt(
  recover: RecoverReceipt,
  request: RecoveryRequest,
  originalGuard: Guard,
) {
  try {
    if (
      request.target.loginRole !== request.original.loginRole ||
      request.target.purpose === "final-confirmation"
    ) {
      return undefined;
    }
    const deadline = originalGuard.requireLive() + recoveryWindow;
    const signal = AbortSignal.any([
      originalGuard.signal,
      AbortSignal.timeout(recoveryWindow),
    ]);
    const guard = Object.freeze({
      signal,
      requireLive() {
        const now = originalGuard.requireLive();
        if (signal.aborted || now >= deadline) {
          throw new Error("Guest verification receipt unavailable.");
        }
        return now;
      },
    });
    guard.requireLive();
    const result = recoveryCommit.parse(
      await observeAbort(recover(request, guard), signal),
    );
    guard.requireLive();
    if (
      result.backendPid !== request.original.backendPid &&
      same(result.target, request.target)
    ) {
      return result.outcome;
    }
  } catch {
    // Missing and uncertain history leave the original result unresolved.
  }
}
