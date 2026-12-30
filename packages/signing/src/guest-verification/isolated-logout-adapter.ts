// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PendingLogoutAdapter } from "../guest-browser/pending-logout-contracts.ts";
import {
  fixtureSession,
  fixtureSqlState,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import type { LogoutAdapter } from "./logout-contracts.ts";

type RunPending = PendingLogoutAdapter["runLocked"];
type RunVerified = LogoutAdapter["runLocked"];
type Guard = Parameters<RunVerified>[2];

export function isolatedLogoutAdapter(
  container: string,
  observer: FixtureSession,
  controls: {
    beforeCommit: () => Promise<void>;
    fault?: "rollback" | "lost";
  },
) {
  const trace: {
    phase: string;
    finished: boolean;
    committed: boolean;
    sqlState?: string;
  } = { phase: "hint", finished: false, committed: false };

  async function locked<Selector>(
    selector: Selector,
    guard: Guard,
    use: (connection: FixtureSession, physical: unknown) => Promise<void>,
  ) {
    const connection = fixtureSession(container, "worker_logout");
    let open = false;
    try {
      trace.phase = "begin";
      await connection.tag(
        "begin isolation level read committed;",
        "BEGIN",
        guard.requireLive,
      );
      open = true;
      const physical = transaction.parse(
        await connection.row(
          "select jsonb_build_object('backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user);",
          guard.requireLive,
        ),
      );
      await use(connection, physical);
      trace.phase = "observe tentative finish";
      await controls.beforeCommit();
      if (controls.fault === "rollback") {
        await connection.tag("rollback;", "ROLLBACK");
        open = false;
        return;
      }
      trace.phase = "commit";
      await connection.tag("commit;", "COMMIT", guard.beforeCommit);
      open = false;
      trace.committed = true;
      if (controls.fault === "lost") return;
      // The psql marker is ordered after the command. This fixture does not
      // observe the driver's protocol-level ReadyForQuery message.
      return {
        selector,
        transaction: physical,
        source: "original",
        commandTag: "COMMIT",
        readyStatus: "I",
      };
    } catch (error) {
      trace.sqlState ??= fixtureSqlState(error);
      return;
    } finally {
      try {
        if (open) await connection.tag("rollback;", "ROLLBACK");
      } finally {
        await connection.close();
      }
    }
  }

  function sql(
    prepare: string,
    finish: string,
    connection: FixtureSession,
    guard: Guard,
    finishTail = "",
  ) {
    async function read(statement: string, before: () => void) {
      try {
        return await connection.row(statement, before);
      } catch (error) {
        trace.sqlState ??= fixtureSqlState(error);
        throw error;
      }
    }
    return {
      prepare() {
        trace.phase = "prepare";
        return read(
          `select opencharter_private.${prepare});`,
          guard.requireLive,
        );
      },
      async finish(verdict: object, beforeSubmit: () => void) {
        trace.phase = "finish";
        const result = await read(
          `select opencharter_private.${finish}, ${values(verdict)}::jsonb${finishTail});`,
          beforeSubmit,
        );
        trace.finished = true;
        return result;
      },
    };
  }

  const pending: PendingLogoutAdapter = {
    readStart(lookup) {
      const { companyId, origin, proofKeyGeneration, flowId } = lookup;
      return observer.row(
        `select opencharter_private.read_signing_guest_start(${values(companyId, origin, proofKeyGeneration, flowId)});`,
      );
    },
    readCode(lookup) {
      const { companyId, origin, proofKeyGeneration, flowId } = lookup;
      return observer.row(
        `select opencharter_private.read_initial_signing_code_entry(${values(companyId, origin, proofKeyGeneration, flowId)});`,
      );
    },
    runLocked(selector, use, guard) {
      const {
        companyId,
        origin,
        proofKeyGeneration,
        flowId,
        challengeId,
        authorityExpiresAt,
        operationId,
        servicePrincipalId,
      } = selector;
      let commands: ReturnType<typeof sql> | undefined;
      return locked(selector, guard, (connection, physical) =>
        use(physical, {
          prepare(hint) {
            const suffix = `${values(challengeId, authorityExpiresAt, hint)}::jsonb, ${values(operationId)}`;
            if (selector.stage === "redeem") {
              const prefix = values(
                companyId,
                origin,
                selector.family,
                flowId,
                proofKeyGeneration,
                servicePrincipalId,
              );
              const args = `${prefix}, ${suffix}`;
              commands = sql(
                `prepare_signing_guest_start_logout(${args}`,
                `finish_signing_guest_start_logout(${args}`,
                connection,
                guard,
              );
            } else {
              const prefix = values(
                companyId,
                origin,
                proofKeyGeneration,
                flowId,
                selector.credentialKeyVersion,
                servicePrincipalId,
                selector.purpose,
                "logout",
              );
              const args = `${prefix}, ${suffix}, null`;
              commands = sql(
                `prepare_signing_code_entry_transition(${args}`,
                `finish_signing_code_entry_transition(${args}`,
                connection,
                guard,
                ", null",
              );
            }
            return commands.prepare();
          },
          async finish(verdict, beforeSubmit) {
            if (!commands) throw new Error("Isolated logout was not prepared.");
            return commands.finish(verdict, beforeSubmit);
          },
        }),
      );
    },
  };

  const verified: LogoutAdapter = {
    runLocked(selector, use, guard) {
      const {
        companyId,
        origin,
        proofKeyGeneration,
        flowId,
        credentialKeyVersion,
        servicePrincipalId,
        purpose,
        sessionId,
        authorityExpiresAt,
        operationId,
      } = selector;
      const args = values(
        companyId,
        origin,
        proofKeyGeneration,
        flowId,
        credentialKeyVersion,
        servicePrincipalId,
        purpose,
        sessionId,
        authorityExpiresAt,
        operationId,
      );
      return locked(selector, guard, (connection, physical) =>
        use(
          physical,
          sql(
            `prepare_verified_signing_guest_session_logout(${args}`,
            `finish_verified_signing_guest_session_logout(${args}`,
            connection,
            guard,
          ),
        ),
      );
    },
  };

  return { pending, verified, trace };
}
