// SPDX-License-Identifier: AGPL-3.0-or-later

import { performance } from "node:perf_hooks";
import { isDeepStrictEqual as same } from "node:util";
import type {
  ContinuationAdapter,
  Issuance,
  Target,
} from "./continuation-contracts.ts";
import { transaction } from "./contracts.ts";
import {
  fixtureSession,
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

type Selector = Parameters<ContinuationAdapter["readInitialEntry"]>[0];
type Use = Parameters<ContinuationAdapter["runTransition"]>[0];
type Commands = Parameters<Use>[1];
type Prepare = Parameters<Commands["prepare"]>[0];

export function readEntry(session: FixtureSession, selector: Selector) {
  const { companyId, origin, proofKeyGeneration, flowId } = selector;
  return session.row(
    `select opencharter_private.read_initial_signing_code_entry(
      ${values(companyId, origin, proofKeyGeneration, flowId)});`,
  );
}

// Resolve the immutable issuance and the current generation from committed
// rows using route coordinates. The hint supplies no evidence or selectors.
function readIssuance(session: FixtureSession, selector: Selector) {
  const { companyId, origin, proofKeyGeneration, flowId } = selector;
  return session.row<Issuance>(`
    select jsonb_build_object(
      'status', 'committed', 'issuanceTransactionId', w.issuance_transaction_id::text,
      'servicePrincipalId', w.service_principal_id, 'generation', c.generation,
      'lastContinueSequence', c.last_continue_sequence,
      'binding', jsonb_build_object(
        'companyId', f.company_id, 'origin', f.origin, 'family', f.family,
        'flowId', f.flow_id, 'keyGeneration', f.key_generation,
        'bindingGeneration', f.binding_generation, 'startedAt', f.started_at_ms,
        'expiresAt', f.expires_at_ms, 'cookieVerifier', f.cookie_verifier,
        'tabVerifier', f.tab_verifier),
      'challenge', jsonb_build_object(
        'scope', jsonb_build_object(
          'companyId', a.company_id, 'envelopeId', a.envelope_id,
          'reviewRevisionId', a.review_revision_id, 'assignmentId', a.assignment_id,
          'purpose', v.purpose, 'attemptId', v.attempt_id),
        'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
        'invitationExpiresAt', floor(extract(epoch from v.expires_at) * 1000)::bigint,
        'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
        'expiresAt', floor(extract(epoch from h.expires_at) * 1000)::bigint),
      'retained', jsonb_build_object(
        'source', jsonb_build_object(
          'stage', 'redeem', 'flowId', f.flow_id, 'generation', 1,
          'issuedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms),
        'verifier', f.source_continue_verifier, 'resultInvitationId', v.issuance_id,
        'resultChallengeId', h.id, 'firstResultGeneration', f.command_generation,
        'expiresAt', f.source_expires_at_ms),
      'correlation', jsonb_build_object(
        'operationId', w.operation_id, 'issuanceCommandId', w.issuance_command_id,
        'credentialKeyVersion', v.key_version))
    from opencharter_private.signing_initial_code_work as w
    join opencharter_private.signing_guest_invitations as v
      on (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id)
       = (w.company_id, w.issuance_id, w.intent_operation_id, w.closure_command_id)
    join opencharter_private.signing_envelope_recipients as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id)
       = (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id)
    join opencharter_private.signing_guest_challenges as h
      on (h.company_id, h.id, h.initial_code_operation_id, h.invitation_verifier)
       = (w.company_id, w.challenge_id, w.operation_id, v.verifier)
    join opencharter_private.signing_guest_code_flows as f
      on (f.company_id, f.challenge_id, f.code_operation_id)
       = (w.company_id, w.challenge_id, w.operation_id)
    join opencharter_private.signing_code_entry_current as c
      on (c.company_id, c.flow_id) = (f.company_id, f.flow_id)
    where (f.company_id, f.origin, f.key_generation, f.flow_id)
       = (${values(companyId, origin, proofKeyGeneration, flowId)})
      and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned()
      and v.consumed_at is not null and c.retired_at is null;
  `);
}

const physicalSql = `select jsonb_build_object(
  'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user);`;

type Controls = {
  name?: string;
  now?: () => number;
  beforeCommit?: () => Promise<void> | void;
};

// The psql harness observes a COMMIT tag and a separate idle backend.
// Deployment must qualify its own ReadyForQuery and workload/role evidence.
export function isolatedContinuationAdapter(
  container: string,
  observer: FixtureSession,
  config: Omit<ReturnType<ContinuationAdapter["readState"]>, "now">,
  controls: Controls,
) {
  const work: Promise<unknown>[] = [];
  const trace: {
    hintRead?: boolean;
    backendPid?: number;
    finished?: boolean;
    denied?: boolean;
    outcome?: "committed" | "rolled back";
  } = {};

  async function read<T>(
    signal: AbortSignal,
    query: (session: FixtureSession) => Promise<T>,
  ) {
    requireFixture(!signal.aborted);
    const session = fixtureSession(container, "continue_hint");
    try {
      return await query(session);
    } finally {
      await session.close();
    }
  }

  const adapter: ContinuationAdapter = {
    readState: () => ({ ...config, now: controls.now?.() ?? Date.now() }),
    async readInitialEntry(selector, signal) {
      const hint = await read(signal, (session) =>
        readEntry(session, selector),
      );
      trace.hintRead = true;
      return hint;
    },
    readCommittedIssuance: (selector, signal) =>
      read(signal, (session) => readIssuance(session, selector)),
    runTransition(use, signal) {
      const session = fixtureSession(
        container,
        controls.name ?? "continue_worker",
      );
      const pending = (async () => {
        try {
          requireFixture(!signal.aborted);
          await session.tag("begin isolation level read committed;", "BEGIN");
          await session.tag("set local lock_timeout = '2500ms';", "SET");
          const physical = transaction.parse(await session.row(physicalSql));
          trace.backendPid = physical.backendPid;
          let preparedTarget: Target | undefined;
          const bind = (args: Prepare) => {
            const prefix = values(
              args.companyId,
              args.origin,
              args.proofKeyGeneration,
              args.flowId,
              args.credentialKeyVersion,
              args.servicePrincipalId,
              args.purpose,
              args.command,
              args.challengeId,
              args.authorityExpiresAt,
              args.hint,
            );
            return `${prefix}::jsonb, ${values(args.operationId, args.sequence)}`;
          };
          const result = await use(physical, {
            async prepare(args, signal) {
              requireFixture(!signal.aborted);
              try {
                const row = await session.row(
                  `select opencharter_private.prepare_signing_code_entry_transition(${bind(args)});`,
                );
                return { row, arrivedAt: performance.now() };
              } catch (error) {
                trace.denied = fixtureSqlState(error) === "23514";
                throw error;
              }
            },
            async checkAuthority(target, signal) {
              requireFixture(
                !signal.aborted && same(target.transaction, physical),
              );
              preparedTarget = target;
              const issuance = await readIssuance(session, target.proofCheck);
              const work = values(
                target.proofCheck.companyId,
                issuance.correlation.operationId,
              );
              const { checkedAt, expiresAt } = await session.row<{
                checkedAt: number;
                expiresAt: number;
              }>(`
                select jsonb_build_object(
                  'checkedAt', floor(extract(epoch from e.checked_at) * 1000)::bigint,
                  'expiresAt', floor(extract(epoch from e.expires_at) * 1000)::bigint)
                from opencharter_private.signing_initial_code_work as w
                cross join lateral opencharter_private.lock_initial_signing_invitation_eligibility(
                  w.company_id, w.intent_operation_id) as e
                where (w.company_id, w.operation_id) = (${work});
              `);
              return {
                operationId: target.proofCheck.operationId,
                transaction: physical,
                issuance,
                checkedAt,
                reviewExpiresAt: expiresAt,
                stageExpiresAt: expiresAt,
                contactExpiresAt: expiresAt,
                sourceExpiresAt: expiresAt,
                releaseExpiresAt: expiresAt,
              };
            },
            async finish(args, verdict, durable, beforeSubmit, signal) {
              requireFixture(!signal.aborted && preparedTarget);
              const entry = await session.row(
                `select opencharter_private.finish_signing_code_entry_transition(
                  ${bind(args)}, ${values(verdict)}::jsonb, ${values(durable)}::jsonb);`,
                beforeSubmit,
              );
              trace.finished = true;
              return { target: preparedTarget, entry };
            },
          });
          await controls.beforeCommit?.();
          await session.tag("commit;", "COMMIT", result.beforeCommit);
          trace.outcome = "committed";
          requireFixture(
            await observer.row(`
            select to_jsonb(exists (select from pg_stat_activity where pid = ${physical.backendPid}
              and state = 'idle' and backend_xid is null));
            `),
          );
          return {
            target: result.target,
            source: "original",
            commandTag: "COMMIT",
            readyStatus: "I",
          };
        } finally {
          try {
            if (!trace.outcome) {
              await session.tag("rollback;", "ROLLBACK");
              trace.outcome = "rolled back";
            }
          } finally {
            await session.close();
          }
        }
      })();
      work.push(pending);
      return pending;
    },
  };
  return { adapter, trace, drain: () => Promise.allSettled(work) };
}
