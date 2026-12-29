// SPDX-License-Identifier: AGPL-3.0-or-later

import type { loadGuestStartWorker } from "../../../../packages/signing/src/guest-start/worker.ts";
import { createSigningGuestStartCommand } from "./guest-start-frame.ts";
import {
  openSyntheticGuestStartConnection,
  type SyntheticGuestStartConnection,
} from "./signing-pg-transaction.ts";

type CommitAdapter = Parameters<typeof loadGuestStartWorker>[2];
type Creation = NonNullable<ReturnType<typeof createSigningGuestStartCommand>>;

const transactionMs = 5_000;
const statementMs = 2_000;
const rollbackMs = 100;

/** Supply T167 with one transaction on a module-owned synthetic connection. */
export function createSyntheticGuestStartCommitAdapter(
  supplied: SyntheticGuestStartConnection,
): CommitAdapter {
  let connection: SyntheticGuestStartConnection | undefined = supplied;

  return async (input, signal) => {
    const current = connection;
    if (!current) return;
    connection = undefined;
    const opened = openSyntheticGuestStartConnection(current);
    if (!opened) return;
    const db = opened;

    const enteredAt = performance.now();
    const wallAtEntry = Date.now();
    const hardDeadline = enteredAt + transactionMs;
    let workDeadline = hardDeadline - rollbackMs;
    let creation: Creation | undefined;
    let beginDispatched = false;
    let commitDispatched = false;
    let commitTag: unknown;

    function statementDeadline() {
      return Math.min(workDeadline, performance.now() + statementMs);
    }

    function currentWindow({ startedAt, expiresAt }: Creation) {
      const now = Date.now();
      return (
        !signal.aborted &&
        now >= startedAt &&
        now < expiresAt &&
        performance.now() < workDeadline
      );
    }

    async function execute(command: Creation) {
      if (
        !currentWindow(command) ||
        !(await db.start(statementDeadline(), signal))
      ) {
        return;
      }
      const begin = await db.run("begin", statementDeadline(), {
        signal,
        onDispatch: () => {
          beginDispatched = true;
        },
      });
      if (
        begin !== "BEGIN" ||
        !(await db.admitTransaction(statementDeadline(), signal)) ||
        !currentWindow(command)
      ) {
        return;
      }

      const bind = command.query.values[0];
      try {
        const result = await db.run("createStart", statementDeadline(), {
          signal,
          bind,
        });
        if (!result || typeof result === "string") return;
      } finally {
        bind.fill(0);
      }
      if (!currentWindow(command)) return;

      return db.run("commit", statementDeadline(), {
        signal,
        onDispatch: () => {
          commitDispatched = true;
        },
      });
    }

    try {
      creation = createSigningGuestStartCommand(input);
      if (!creation) return;
      workDeadline = Math.min(
        workDeadline,
        enteredAt + (creation.expiresAt - wallAtEntry),
      );
      commitTag = await execute(creation);
    } catch {
      // A driver or validation cause never crosses the adapter boundary.
    } finally {
      creation?.query.values[0].fill(0);
      try {
        if (!commitDispatched && beginDispatched && db.canRollback()) {
          await db.run(
            "rollback",
            Math.min(hardDeadline, performance.now() + rollbackMs),
          );
        }
      } catch {
        // Abandon the uncommitted transaction by closing its connection.
      } finally {
        db.close();
      }
    }

    if (
      commitTag === "COMMIT" &&
      creation &&
      currentWindow(creation) &&
      db.qualificationCurrent()
    ) {
      return {
        operationId: creation.operationId,
        flowId: creation.flowId,
        creation: "create_signing_guest_start",
        outcome: "committed",
      };
    }
    if (commitDispatched && commitTag !== "ROLLBACK") {
      return { outcome: "commit_unknown" };
    }
  };
}
