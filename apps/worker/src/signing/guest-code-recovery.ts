// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  receiptRecoveryFrame,
  recoveryOutcome,
  type RecoverReceipt,
  type RecoveryRequest,
} from "../../../../packages/signing/src/guest-verification/receipt-recovery.ts";
import type { Guard } from "../../../../packages/signing/src/guest-verification/worker-contracts.ts";
import {
  openSyntheticGuestRecoveryConnection,
  type SyntheticGuestRecoveryConnection,
} from "./signing-pg-transaction.ts";
import { syntheticGuestRecoveryTarget } from "./signing-session-profile.ts";

const statementMs = 2_000;
const rollbackMs = 100;

// T113 driver path for the T213 fixed command. Like T113, this entry accepts
// only a single-use, module-owned synthetic transport.
export async function recoverGuestCodeReceipt(
  connection: SyntheticGuestRecoveryConnection,
  request: RecoveryRequest,
  guard: Guard,
) {
  const db = openSyntheticGuestRecoveryConnection(connection);
  if (!db) return;
  const deadline = performance.now() + statementMs;
  const { target, original } = request;
  const { signal } = guard;
  let commitSubmitted = false;

  try {
    guard.requireLive();
    if (
      target.companyId !== connection.qualification.companyId ||
      target.loginRole !== syntheticGuestRecoveryTarget.login ||
      target.loginRole !== original.loginRole
    ) {
      return;
    }

    if (!(await db.start(deadline, signal))) return;
    const { backendPid } = db;
    if (backendPid === undefined || backendPid === original.backendPid) return;
    if (
      (await db.run("begin", deadline, { signal })) !== "BEGIN" ||
      !(await db.admitTransaction(deadline, signal))
    ) {
      return;
    }

    const bind = receiptRecoveryFrame(target);
    let result: unknown;
    try {
      const recovered = await db.run(
        target.purpose === "sign" ? "recoverSign" : "recoverView",
        deadline,
        { bind, signal, onDispatch: guard.requireLive },
      );
      result = typeof recovered === "object" ? recovered.text : undefined;
    } finally {
      bind.fill(0);
    }

    const outcome = recoveryOutcome.safeParse(result);
    if (!outcome.success) return;
    const tag = await db.run("commit", deadline, {
      signal,
      onDispatch() {
        guard.requireLive();
        commitSubmitted = true;
      },
    });
    guard.requireLive();
    if (tag === "COMMIT") {
      return {
        source: "recovery",
        target,
        backendPid,
        commandTag: tag,
        readyStatus: "I",
        outcome: outcome.data,
      };
    }
  } catch {
    // T87: contain command, driver and diagnostic causes.
  } finally {
    try {
      if (!commitSubmitted && db.canRollback()) {
        await db.run(
          "rollback",
          Math.min(deadline, performance.now() + rollbackMs),
        );
      }
    } catch {
      // Physical closure still abandons an unsynchronized transaction.
    } finally {
      db.close();
    }
  }
}

export function createSyntheticGuestReceiptRecovery(
  open: () => SyntheticGuestRecoveryConnection,
): RecoverReceipt {
  return async (request, guard) => {
    guard.requireLive();
    return recoverGuestCodeReceipt(open(), request, guard);
  };
}
