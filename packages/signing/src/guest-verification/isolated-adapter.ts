// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import { receiptRecoveryFrame, recoveryOutcome } from "./receipt-recovery.ts";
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
    splitCommitRoles?: boolean;
    bindSerial?: (db: FixtureSession, statement: string) => Promise<void>;
  },
  controls: {
    afterAdmission?: () => Promise<void>;
    beforeCommit?: () => Promise<void>;
    expectPrepareDenial?: boolean;
    rollBack?: boolean;
    loseCommit?: "acknowledgement" | "readiness";
    recoveryFault?: "lost" | "crossed";
    afterRecoveryRead?: () => void;
    expectedRecovery?: Committed["outcome"];
  },
) {
  const {
    proofKeyGeneration,
    credentialKeyVersion,
    servicePrincipalId,
    purpose,
    authorityExpiresAt,
    splitCommitRoles,
    bindSerial,
  } = settings;
  let entry: Entry | undefined;
  const trace: {
    phase: string;
    claim?: Claim;
    physical?: Transaction;
    outcome?: Finish["result"]["verdict"];
    committed?: boolean;
    originalClosed?: boolean;
    originalAck?: "tag-only" | "lost";
    recoveryReads?: number;
    recoveryRow?: "matched" | "absent";
    recoveryAck?: "lost" | "confirmed";
    projection?: Committed;
  } = { phase: "preflight" };

  async function readWithSerialProgress<Value>(
    query: (row: FixtureSession["row"]) => Promise<Value>,
  ): Promise<Value> {
    if (!bindSerial) return query(observer.row);
    await observer.tag("begin;", "BEGIN");
    try {
      const result = await query(async (statement) => {
        await bindSerial(observer, statement);
        return observer.row(statement);
      });
      await observer.tag("commit;", "COMMIT");
      return result;
    } catch (error) {
      await observer.tag("rollback;", "ROLLBACK");
      throw error;
    }
  }

  async function read(selector: Selector) {
    const { companyId, flowId, origin, challengeId } = selector;
    const pendingCall = `opencharter_private.read_initial_signing_code_entry(
      ${values(companyId, origin, proofKeyGeneration, flowId)})`;
    const liveCall = `signing_verify_fixture.live(
      ${values(companyId, flowId, challengeId, authorityExpiresAt)})`;
    const { hint, live } = bindSerial
      ? await readWithSerialProgress(async (row) => ({
          hint: await row<Entry>(`select ${pendingCall};`),
          live: await row<unknown>(`select ${liveCall};`),
        }))
      : await observer.row<{ hint: Entry; live: unknown }>(
          `select jsonb_build_object('hint', ${pendingCall}, 'live', ${liveCall});`,
        );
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
    const project =
      splitCommitRoles || bindSerial ? "expected_active" : "active";
    const projection = await readWithSerialProgress((row) =>
      row<object | null>(`select signing_verify_fixture.${project}(
        ${values(claim.companyId, claim.operationId, authorityExpiresAt)});`),
    );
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
      const session = fixtureSession(
        container,
        "verify_admission",
        splitCommitRoles,
      );
      let committedAdmission = false;
      trace.phase = "admission prepare";
      try {
        await session.tag("begin;", "BEGIN");
        const prepareStatement = admissionPrepare(claim, hint);
        await bindSerial?.(session, prepareStatement);
        const intent = await session.row<{ proofCheck: object }>(
          prepareStatement,
          guard.requireLive,
        );
        trace.phase = "admission finish";
        const finishStatement = `
          select opencharter_private.finish_signing_code_entry_transition(
            ${prefix(claim)}, 'verify',
            ${transition(claim, hint)},
            null, ${values({ ...intent.proofCheck, verified: true })}::jsonb, null);
        `;
        await bindSerial?.(session, finishStatement);
        const tentative = await session.row(finishStatement, guard.requireLive);
        requireFixture(same(tentative, claim));
        await session.tag("commit;", "COMMIT", guard.requireLive);
        committedAdmission = true;
      } catch (error) {
        const state = fixtureSqlState(error);
        if (state) trace.phase += " SQLSTATE " + state;
        throw error;
      } finally {
        try {
          if (!committedAdmission) await session.tag("rollback;", "ROLLBACK");
        } finally {
          await session.close();
        }
      }
      trace.phase = "admission confirmation";
      const confirmation = splitCommitRoles
        ? fixtureSession(container, "verify_admission_confirmation", true)
        : observer;
      let serialConfirmationOpen = false;
      try {
        if (bindSerial) {
          await confirmation.tag("begin;", "BEGIN");
          serialConfirmationOpen = true;
        }
        const confirmationStatement = `
            select opencharter_private.confirm_signing_code_verification_admission(
              ${admittedArgs(claim, { ...hint, retained: null })});
            `;
        await bindSerial?.(confirmation, confirmationStatement);
        const result = admission.parse(
          await confirmation.row(confirmationStatement, guard.requireLive),
        );
        if (serialConfirmationOpen) {
          await confirmation.tag("commit;", "COMMIT", guard.requireLive);
          serialConfirmationOpen = false;
        }
        trace.claim = claim;
        await controls.afterAdmission?.();
        return result;
      } finally {
        try {
          if (serialConfirmationOpen)
            await confirmation.tag("rollback;", "ROLLBACK");
        } finally {
          if (splitCommitRoles) await confirmation.close();
        }
      }
    },
    async runLocked(claim, use, guard) {
      requireFixture(entry);
      const hint = { ...entry, retained: null };
      const session = fixtureSession(
        container,
        "verify_locked",
        splitCommitRoles,
      );
      trace.phase = "physical transaction";
      let commitSubmitted = false;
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
            await bindSerial?.(session, statement);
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
            const statement = `
              select opencharter_private.finish_signing_code_verification(
                ${values(claim.companyId, input.continuationId)},
                ${values(input.transaction)}::jsonb, ${values(hint)}::jsonb,
                ${values(input.result)}::jsonb);
            `;
            await bindSerial?.(session, statement);
            const result = finished.parse(
              await session.row(statement, beforeSubmit),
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
        await session.tag("commit;", "COMMIT", () => {
          guard.beforeCommit();
          commitSubmitted = true;
        });
        trace.committed = true;
        if (controls.loseCommit) {
          trace.originalAck =
            controls.loseCommit === "readiness" ? "tag-only" : "lost";
          return { status: "commit_unknown" };
        }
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
      } catch (error) {
        const state = fixtureSqlState(error);
        if (state) trace.phase += " SQLSTATE " + state;
        if (commitSubmitted) return { status: "commit_unknown" };
        throw error;
      } finally {
        try {
          if (!commitSubmitted) await session.tag("rollback;", "ROLLBACK");
        } finally {
          await session.close();
          trace.originalClosed = true;
          if (commitSubmitted) entry = undefined;
        }
      }
    },
    async recoverReceipt(request, guard) {
      const { target, original } = request;
      trace.phase = "fresh historical receipt lookup";
      requireFixture(
        trace.originalClosed &&
          !trace.recoveryReads &&
          same(original, trace.physical) &&
          target.companyId === settings.companyId &&
          target.loginRole === settings.loginRole &&
          target.purpose === purpose &&
          trace.claim &&
          target.operationId === trace.claim.operationId &&
          target.challengeId === trace.claim.challengeId,
      );
      const frame = receiptRecoveryFrame(
        controls.recoveryFault === "crossed"
          ? { ...target, assignmentId: randomUUID() }
          : target,
      );
      const session = fixtureSession(container, "verify_receipt_recovery");
      const close = () => void session.close();
      guard.signal.addEventListener("abort", close, { once: true });
      try {
        await session.tag(
          "begin isolation level read committed;",
          "BEGIN",
          guard.requireLive,
        );
        await session.tag("set local lock_timeout = '500ms';", "SET");
        await session.tag("set local statement_timeout = '1200ms';", "SET");
        const qualification = await session.row<{
          qualified: boolean;
          backendPid: number;
        }>(`
          select jsonb_build_object('backendPid', pg_backend_pid(),
            'qualified', current_database() = 'postgres' and session_user = current_user
              and session_user = ${values(target.loginRole)} and current_setting('role') = 'none'
              and inet_client_addr() is null and not pg_is_in_recovery()
              and current_setting('row_security') = 'on'
              and current_setting('transaction_read_only') = 'off'
              and current_setting('transaction_isolation') = 'read committed'
              and exists (select from signing_receipt_recovery.workload
                where (company_id, guest_login) = (${values(target.companyId)}, session_user))
              and not exists (select from pg_stat_activity where pid = ${original.backendPid}));
        `);
        const { qualified, backendPid } = qualification;
        requireFixture(qualified && backendPid !== original.backendPid);
        const statement =
          purpose === "sign"
            ? "signing_receipt_recovery.recover_sign"
            : "signing_receipt_recovery.recover_view";
        const result = await session.row(
          `select coalesce(to_jsonb(${statement}(decode('${frame.toString("hex")}', 'hex'))), 'null'::jsonb);`,
          () => {
            guard.requireLive();
            trace.recoveryReads = 1;
          },
        );
        controls.afterRecoveryRead?.();
        if (result === null) {
          requireFixture(controls.recoveryFault === "crossed");
          trace.recoveryRow = "absent";
          return undefined;
        }
        const outcome = recoveryOutcome.parse(result);
        requireFixture(outcome === controls.expectedRecovery);
        trace.recoveryRow = "matched";
        await session.tag("commit;", "COMMIT", guard.requireLive);
        if (controls.recoveryFault === "lost") {
          trace.recoveryAck = "lost";
          return undefined;
        }
        requireFixture(
          await observer.row(`
            select to_jsonb(exists (select from pg_stat_activity
              where pid = ${backendPid} and state = 'idle' and backend_xid is null));
          `),
        );
        guard.requireLive();
        trace.recoveryAck = "confirmed";
        return {
          source: "recovery",
          target,
          backendPid,
          commandTag: "COMMIT",
          readyStatus: "I",
          outcome,
        };
      } finally {
        frame.fill(0);
        guard.signal.removeEventListener("abort", close);
        await session.close();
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
