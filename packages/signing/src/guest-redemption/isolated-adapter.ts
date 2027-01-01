// SPDX-License-Identifier: AGPL-3.0-or-later

import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import {
  pendingStart,
  transaction,
  type prepareReply,
  type FirstCodeCommands,
  type PrepareArguments,
  type RedemptionAdapter,
  type ScheduledTarget,
} from "./contracts.ts";
import {
  fixtureSession,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

const physical =
  "jsonb_build_object('backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user)";
type Physical = ReturnType<typeof transaction.parse>;
type Issued = {
  issuedAt: number;
  challengeExpiresAt: number;
  bundleExpiresAt: number;
};
type Durable = Parameters<FirstCodeCommands["finish"]>[1]["durable"];

export type Observation = {
  args?: PrepareArguments;
  target?: ScheduledTarget;
  issued?: Issued;
  verifier?: string;
  durable?: Durable;
  state?: "committed" | "rolled back";
  hint?: ReturnType<typeof pendingStart.parse>;
  prepareDenied?: boolean;
};

type Hooks = {
  beforeCommit?: (target: ScheduledTarget) => Promise<void> | void;
  loseConfirmation?: boolean;
  rejectPrepare?: boolean;
  now?: () => number;
};

// This is intentionally a privileged, psql-based fixture. It attests only its
// observed physical session and supplies synthetic T88 and authority windows.
export function isolatedAdapter(
  container: string,
  observer: FixtureSession,
  name: string,
  config: {
    origin: string;
    proofKeyGeneration: number;
    invitationKeyVersion: number;
    authorityExpiresAt: number;
    reviewExpiresAt: number;
  },
  hooks: Hooks = {},
  bindSerial?: (db: FixtureSession, statement: string) => Promise<void>,
) {
  const observations: Observation[] = [];
  const tasks: Promise<unknown>[] = [];
  const observation: Observation = {};
  const adapter: RedemptionAdapter = {
    readState: () => ({
      invitationKeyVersion: config.invitationKeyVersion,
      proofKeyGeneration: config.proofKeyGeneration,
      authorityExpiresAt: config.authorityExpiresAt,
      now: hooks.now?.() ?? Date.now(),
    }),
    async readStart({ companyId, flowId }, signal) {
      const session = fixtureSession(container, "worker_hint");
      const unfinished = (async () => {
        try {
          requireFixture(!signal.aborted);
          const call = values(
            companyId,
            config.origin,
            config.proofKeyGeneration,
            flowId,
          );
          const result = await session.row(
            `select opencharter_private.read_signing_guest_start(${call});`,
          );
          observation.hint = pendingStart.parse(result);
          return observation.hint;
        } finally {
          await session.close();
        }
      })();
      tasks.push(unfinished);
      return unfinished;
    },
    runFirstCodeTransaction(use, signal) {
      observations.push(observation);
      const session = fixtureSession(container, name);
      const unfinished = (async () => {
        try {
          await session.tag("begin isolation level read committed;", "BEGIN");
          await session.tag("set local lock_timeout = '2500ms';", "SET");
          await session.tag("set local statement_timeout = '3s';", "SET");
          const pinned = transaction.parse(
            await session.row("select " + physical + ";"),
          );
          requireFixture(pinned.loginRole === "postgres");

          const commands: FirstCodeCommands = {
            async prepare(args) {
              requireFixture(!signal.aborted);
              observation.args = args;
              const bind = values(
                args.companyId,
                args.scope.companyId,
                args.scope.envelopeId,
                args.scope.reviewRevisionId,
                args.scope.assignmentId,
                args.scope.purpose,
                args.scope.attemptId,
                args.invitationExpiresAt,
                args.invitationVerifier,
                args.invitationKeyVersion,
                args.origin,
                args.family,
                args.flowId,
                args.proofKeyGeneration,
                args.bindingGeneration,
                args.commandGeneration,
                args.operationId,
                args.issuanceCommandId,
                args.challengeId,
                args.authorityExpiresAt,
              );
              const statement = `
                select jsonb_build_object('transaction', ${physical}, 'row', jsonb_build_object(
                  'continuationId', p.continuation_id, 'invitationId', p.invitation_id,
                  'checkedAt', p.checked_at_ms, 'admissionExpiresAt', p.admission_expires_at_ms,
                  'challengeExpiresAt', p.challenge_expires_at_ms, 'startedAt', p.started_at_ms,
                  'expiresAt', p.expires_at_ms, 'cookieVerifier', p.cookie_verifier,
                  'tabVerifier', p.tab_verifier, 'redeemVerifier', p.redeem_verifier,
                  'continueVerifier', p.continue_verifier, 'logoutVerifier', p.logout_verifier))
                from opencharter_private.prepare_signing_guest_first_code(${bind}) as p;
              `;
              await bindSerial?.(session, statement);
              if (hooks.rejectPrepare) {
                await session.denied(statement);
                observation.prepareDenied = true;
                throw new Error("Observed isolated prepare denial.");
              }
              const raw =
                await session.row<
                  Omit<ReturnType<typeof prepareReply.parse>, "arrivedAt">
                >(statement);
              requireFixture(isDeepStrictEqual(raw.transaction, pinned));
              return { ...raw, arrivedAt: performance.now() };
            },
            async checkAuthority(target) {
              requireFixture(
                !signal.aborted &&
                  isDeepStrictEqual(target.transaction, pinned),
              );
              const window = {
                confirmed: true,
                checkedAt: Date.now(),
                expiresAt: config.reviewExpiresAt,
              };
              return {
                ...target,
                authority: window,
                stage: window,
                contact: window,
                source: window,
                release: window,
              };
            },
            async issue(target, input, guard) {
              const { identity } = target;
              const bind = values(
                identity.companyId,
                identity.operationId,
                input.continuationId,
                input.workerConfirmed,
                input.challengeVerifier,
                identity.servicePrincipalId,
                identity.workerInstanceId,
                identity.custodyOwnerId,
              );
              const statement = `
                select jsonb_build_object('transaction', ${physical},
                  'issuedAt', i.issued_at_ms, 'challengeExpiresAt', i.challenge_expires_at_ms,
                  'bundleExpiresAt', i.bundle_expires_at_ms)
                from opencharter_private.issue_signing_guest_first_code(${bind},
                  timestamptz 'epoch' + ${target.custodyExpiresAt} * interval '1 millisecond') as i;
              `;
              await bindSerial?.(session, statement);
              const { transaction: actual, ...issued } = await session.row<
                Issued & { transaction: Physical }
              >(statement, guard);
              requireFixture(isDeepStrictEqual(actual, pinned));
              observation.issued = issued;
              observation.verifier = input.challengeVerifier;
              return {
                target,
                command: "issue_signing_guest_first_code",
                ...issued,
              };
            },
            async finish(target, input, guard) {
              const { identity } = target;
              const bind = values(
                identity.companyId,
                identity.operationId,
                input.continuationId,
                identity.servicePrincipalId,
                identity.workerInstanceId,
                identity.custodyOwnerId,
                input.durable,
              );
              const statement = `
                select ${physical}
                from opencharter_private.finish_signing_guest_first_code(${bind}::jsonb);
              `;
              await bindSerial?.(session, statement);
              const actual = await session.row<Physical>(statement, guard);
              requireFixture(isDeepStrictEqual(actual, pinned));
              observation.durable = input.durable;
              return { target, command: "finish_signing_guest_first_code" };
            },
          };
          const { target, requireLive } = await use(commands);
          observation.target = target;
          await hooks.beforeCommit?.(target);
          await session.tag("commit;", "COMMIT", requireLive);
          observation.state = "committed";
          if (hooks.loseConfirmation)
            throw new Error("Controlled confirmation loss.");
          requireFixture(
            await observer.row(`
              select to_jsonb(exists (select from pg_stat_activity
                where pid = ${pinned.backendPid} and state = 'idle' and backend_xid is null));
            `),
          );
          return { target, commandTag: "COMMIT", readyStatus: "I" };
        } finally {
          try {
            if (!observation.state) {
              await session.tag("rollback;", "ROLLBACK");
              observation.state = "rolled back";
            }
          } finally {
            await session.close();
          }
        }
      })();
      tasks.push(unfinished);
      return unfinished;
    },
  };
  return {
    adapter,
    observations,
    observation,
    async drain() {
      await Promise.allSettled(tasks);
    },
  };
}
