// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import {
  admission,
  committed,
  finished,
  pending,
  type Claim,
  type Configuration,
  type Finish,
  type Pending,
  type Transaction,
  type VerificationAdapter,
} from "./worker-contracts.ts";

type Selector = Pick<Claim, "companyId" | "origin" | "flowId" | "challengeId">;
type Entry = Pick<Pending, "binding" | "current"> & { retained: unknown };
type Committed = ReturnType<typeof committed.parse>;

const physicalProjection =
  "jsonb_build_object('backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user)";

export function isolatedVerificationAdapter(
  container: string,
  observer: FixtureSession,
  settings: Configuration & {
    servicePrincipalId: string;
    purpose: "sign" | "view";
    authorityExpiresAt: number;
  },
  controls: {
    afterAdmission?: () => Promise<void>;
    beforeCommit?: () => Promise<void>;
    expectPrepareDenial?: boolean;
    rollBack?: boolean;
    loseCommit?: boolean;
  },
) {
  const {
    proofKeyGeneration,
    credentialKeyVersion,
    servicePrincipalId,
    purpose,
    authorityExpiresAt,
  } = settings;
  let entry: Entry | undefined;
  const trace: {
    phase: string;
    claim?: Claim;
    physical?: Transaction;
    outcome?: Finish["result"]["verdict"];
    committed?: boolean;
    projection?: Committed;
  } = { phase: "preflight" };

  async function read(selector: Selector) {
    const { companyId, flowId, origin, challengeId } = selector;
    const { hint, live } = await observer.row<{ hint: Entry; live: unknown }>(`
      select jsonb_build_object(
        'hint', opencharter_private.read_initial_signing_code_entry(
          ${values(companyId, origin, proofKeyGeneration, flowId)}),
        'live', signing_verify_fixture.live(
          ${values(companyId, flowId, challengeId, authorityExpiresAt)}));
    `);
    return {
      hint,
      state: pending.parse({
        binding: hint.binding,
        current: hint.current,
        live,
      }),
    };
  }

  function prefix(claim: Claim) {
    const { companyId, origin, flowId } = claim;
    return values(
      companyId,
      origin,
      proofKeyGeneration,
      flowId,
      credentialKeyVersion,
      servicePrincipalId,
      purpose,
    );
  }

  function transition(claim: Claim, hint: Entry) {
    return `${values(claim.challengeId, authorityExpiresAt, hint)}::jsonb, ${values(claim.operationId)}`;
  }

  function admissionPrepare(claim: Claim, hint: Entry) {
    return `select opencharter_private.prepare_signing_code_entry_transition(
      ${prefix(claim)}, 'verify', ${transition(claim, hint)}, null);`;
  }

  function admittedArgs(claim: Claim, hint: Entry) {
    return `${prefix(claim)}, ${transition(claim, hint)}, ${values(claim.generation, claim.expiresAt)}`;
  }

  async function observe(claim: Claim) {
    const completion = await observer.row<Pick<Committed, "outcome">>(`
      select signing_verify_fixture.completed(${values(claim.companyId, claim.operationId)});
    `);
    requireFixture(completion);
    if (completion.outcome === "metered_denial") {
      const { state } = await read(claim);
      return committed.parse({ ...completion, state });
    }
    const projection = await observer.row<object | null>(`
      select signing_verify_fixture.active(
        ${values(claim.companyId, claim.operationId, authorityExpiresAt)});
    `);
    requireFixture(projection);
    return committed.parse({ ...completion, ...projection });
  }

  const adapter: VerificationAdapter = {
    async readPending(selector, signal) {
      requireFixture(!signal.aborted);
      trace.phase = "preflight database read";
      try {
        const { hint, state } = await read(selector);
        entry = hint;
        trace.phase = "preflight projection returned";
        return state;
      } catch (error) {
        const state = fixtureSqlState(error);
        if (state) trace.phase = "preflight SQLSTATE " + state;
        throw error;
      }
    },
    async admit(claim, guard) {
      requireFixture(entry);
      const hint = entry;
      const session = fixtureSession(container, "verify_admission");
      let committedAdmission = false;
      trace.phase = "admission prepare";
      try {
        await session.tag("begin;", "BEGIN");
        const intent = await session.row<{ proofCheck: object }>(
          admissionPrepare(claim, hint),
          guard.requireLive,
        );
        trace.phase = "admission finish";
        const tentative = await session.row(
          `
          select opencharter_private.finish_signing_code_entry_transition(
            ${prefix(claim)}, 'verify',
            ${transition(claim, hint)},
            null, ${values({ ...intent.proofCheck, verified: true })}::jsonb, null);
        `,
          guard.requireLive,
        );
        requireFixture(same(tentative, claim));
        await session.tag("commit;", "COMMIT", guard.requireLive);
        committedAdmission = true;
      } finally {
        try {
          if (!committedAdmission) await session.tag("rollback;", "ROLLBACK");
        } finally {
          await session.close();
        }
      }
      trace.phase = "admission confirmation";
      const result = admission.parse(
        await observer.row(
          `
        select opencharter_private.confirm_signing_code_verification_admission(
          ${admittedArgs(claim, { ...hint, retained: null })});
      `,
          guard.requireLive,
        ),
      );
      trace.claim = claim;
      await controls.afterAdmission?.();
      return result;
    },
    async runLocked(claim, use, guard) {
      requireFixture(entry);
      const hint = { ...entry, retained: null };
      const session = fixtureSession(container, "verify_locked");
      trace.phase = "physical transaction";
      try {
        await session.tag("begin isolation level read committed;", "BEGIN");
        await session.tag("set local lock_timeout = '2500ms';", "SET");
        const physical = transaction.parse(
          await session.row("select " + physicalProjection + ";"),
        );
        trace.physical = physical;
        await use(physical, {
          async prepare() {
            trace.phase = "locked prepare";
            const statement = `select opencharter_private.prepare_signing_code_verification(${admittedArgs(claim, hint)});`;
            if (controls.expectPrepareDenial) {
              await session.denied(statement);
              trace.phase = "authority rejected";
              throw new Error("Isolated verification authority rejected.");
            }
            const result = await session.row(statement);
            trace.phase = "comparison";
            return result;
          },
          async finish(input, beforeSubmit) {
            trace.phase = "locked finish";
            const result = finished.parse(
              await session.row(
                `
              select opencharter_private.finish_signing_code_verification(
                ${values(claim.companyId, input.continuationId)},
                ${values(input.transaction)}::jsonb, ${values(hint)}::jsonb,
                ${values(input.result)}::jsonb);
            `,
                beforeSubmit,
              ),
            );
            trace.outcome = input.result.verdict;
            trace.phase = "finish returned";
            return result;
          },
        });
        await controls.beforeCommit?.();
        if (controls.rollBack)
          throw new Error("Controlled verification rollback.");
        trace.phase = "original commit";
        await session.tag("commit;", "COMMIT", guard.beforeCommit);
        trace.committed = true;
        if (controls.loseCommit) return undefined;
        requireFixture(
          await observer.row(`
            select to_jsonb(exists (select from pg_stat_activity
              where pid = ${physical.backendPid} and state = 'idle' and backend_xid is null));
          `),
        );
        return {
          claim,
          transaction: physical,
          source: "original",
          commandTag: "COMMIT",
          readyStatus: "I",
        };
      } finally {
        try {
          if (!trace.committed) await session.tag("rollback;", "ROLLBACK");
        } finally {
          await session.close();
        }
      }
    },
    async observeCommitted(claim, physical, signal) {
      trace.phase = "committed projection";
      requireFixture(!signal.aborted && same(physical, trace.physical));
      trace.projection = await observe(claim);
      trace.phase = "committed projection returned";
      return trace.projection;
    },
  };

  return {
    adapter,
    trace,
    observe,
    async denyDuplicate() {
      requireFixture(trace.claim && entry);
      await observer.denied(admissionPrepare(trace.claim, entry));
    },
  };
}
