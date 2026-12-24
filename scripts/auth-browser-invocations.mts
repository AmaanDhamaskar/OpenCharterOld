import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { RunInvocationOwnership } from "../apps/worker/src/agent/checkpoints/invoke.ts";
import { createAgentInvocationGuard } from "../apps/worker/src/agent/invocations/index.ts";
import {
  claimsSchema,
  type AgentJournalSession,
} from "../apps/worker/src/agent/journal/schema.ts";
import { readClaims } from "../apps/worker/src/agent/readers/compliance/transport.ts";

class CheckFailure extends Error {}

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const membershipUpdatedAt = "2026-01-01T00:00:00.000000Z";
const firstRow = (body: unknown) =>
  Array.isArray(body) && body.length === 1 ? body[0] : undefined;

type VerificationOptions = {
  apiPort: number;
  anonKey: string;
  serviceKey: string;
  query: (sql: string, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
};

type Job = {
  id: string;
  kind: "compliance_sweep";
  attempt: number;
  leaseExpiresAt: string;
  leaseToken: string;
};

type Scenario = { runId: string } & (
  | { kind: "interactive"; session: AgentJournalSession }
  | { kind: "job"; job: Job; claim: unknown; scheduleId: string }
);

type Slot = {
  id: string;
  expiresAt: string;
  sessionId: string | null;
  jobId: string | null;
  attempt: number | null;
};

type State = {
  run: {
    actorId: string;
    membershipId: string;
    grantMatches: boolean;
    status: string;
    sessionId: string | null;
    scheduleId: string | null;
    scheduleVersion: number | null;
  } | null;
  jobs: {
    id: string;
    kind: string;
    status: string;
    attempt: number;
    leaseExpiresAt: string | null;
    hasLease: boolean;
    finished: boolean;
    terminalCode: string | null;
  }[];
  slot: Slot | null;
};

export async function verifyInvocationGateway({
  apiPort,
  anonKey,
  serviceKey,
  query,
  signal,
}: VerificationOptions) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  const api = `http://127.0.0.1:${apiPort}`;

  function request(
    path: string,
    bearer: string,
    body?: object,
    prefer?: string,
  ) {
    return fetch(api + path, {
      method: body ? "POST" : "GET",
      headers: {
        apikey: bearer === serviceKey ? serviceKey : anonKey,
        Authorization: `Bearer ${bearer}`,
        "Accept-Encoding": "identity",
        ...(body && { "Content-Type": "application/json" }),
        ...(prefer && { Prefer: prefer }),
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
    });
  }

  async function json(
    path: string,
    bearer: string,
    failure: string,
    body?: object,
  ) {
    const response = await request(path, bearer, body);
    if (!response.ok) {
      await response.body?.cancel();
      throw new CheckFailure(`${failure} HTTP ${response.status}.`);
    }
    return response.json();
  }

  try {
    const account = await json(
      "/auth/v1/admin/generate_link",
      serviceKey,
      "Could not create the fictional invocation account.",
      {
        type: "signup",
        email: `${randomUUID()}@example.test`,
        password: `Aa1!${randomBytes(32).toString("base64url")}`,
      },
    );
    requireCheck(
      typeof account?.id === "string" &&
        uuid.test(account.id) &&
        typeof account.hashed_token === "string" &&
        account.hashed_token.length > 0 &&
        account.verification_type === "signup",
      "The fictional invocation confirmation receipt is invalid.",
    );
    const userId: string = account.id;
    const confirmation = await json(
      "/auth/v1/verify",
      anonKey,
      "Could not confirm the fictional invocation account.",
      { type: "signup", token_hash: account.hashed_token },
    );
    requireCheck(
      typeof confirmation?.access_token === "string",
      "The fictional invocation sign-in receipt is invalid.",
    );
    const accessToken: string = confirmation.access_token;
    const authenticated = claimsSchema.safeParse(readClaims(accessToken));
    requireCheck(
      authenticated.success && authenticated.data.sub === userId,
      "The fictional invocation sign-in did not issue the expected session.",
    );
    const { exp: accessExpiry, ...claims } = authenticated.data;
    requireCheck(
      accessExpiry * 1_000 > Date.now(),
      "The fictional session expired.",
    );

    const companyId = randomUUID();
    const otherCompanyId = randomUUID();
    const membershipId = randomUUID();
    await query(
      `begin;
      insert into public.companies (id, name) values
        ('${companyId}', 'Fictional Invocation Company'),
        ('${otherCompanyId}', 'Fictional Unrelated Company');
      insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
      values ('${membershipId}', '${companyId}', '${userId}', 'admin',
        array['compliance'], '${membershipUpdatedAt}');
      commit;`,
      deadline,
    );

    const companies = await json(
      `/rest/v1/companies?select=id&id=in.(${companyId},${otherCompanyId})`,
      accessToken,
      "Could not check the fictional invocation company visibility.",
    );
    requireCheck(
      isDeepStrictEqual(companies, [{ id: companyId }]),
      "The invocation account did not have the expected tenant isolation under RLS.",
    );

    const scope = {
      p_company_id: companyId,
      p_actor_id: userId,
      p_membership_id: membershipId,
      p_membership_updated_at: membershipUpdatedAt,
      p_workspace_scope: "compliance",
    } as const;

    async function interactive(): Promise<Scenario> {
      const receipt = firstRow(
        await json(
          "/rest/v1/rpc/create_agent_run",
          accessToken,
          "Could not register the fictional interactive run.",
          {
            ...scope,
            p_task: "compliance_obligations",
            p_request_id: randomUUID(),
          },
        ),
      );
      requireCheck(
        typeof receipt?.run_id === "string" &&
          uuid.test(receipt.run_id) &&
          receipt.status === "queued",
        "The fictional interactive registration receipt is invalid.",
      );
      return {
        kind: "interactive",
        runId: receipt.run_id,
        session: {
          run: {
            companyId,
            userId,
            membershipId,
            membershipUpdatedAt,
            kind: "interactive",
            workspace: "compliance",
            task: "compliance_obligations",
          },
          runId: receipt.run_id,
          accessToken,
        },
      };
    }

    const enrollment = firstRow(
      await json(
        "/rest/v1/rpc/change_sweep_schedule",
        accessToken,
        "Could not enroll the fictional sweep.",
        {
          ...scope,
          p_task: "compliance_deadlines",
          p_operation: "enroll",
          p_expected_version: 0,
          p_cadence_minutes: 10,
          p_approved: true,
        },
      ),
    );
    requireCheck(
      typeof enrollment?.schedule_id === "string" &&
        uuid.test(enrollment.schedule_id) &&
        enrollment.version === 1 &&
        enrollment.enabled === true,
      "The fictional sweep enrollment receipt is invalid.",
    );
    const scheduleId: string = enrollment.schedule_id;

    async function sweep(): Promise<Scenario> {
      // Use the real private T83 producer through trusted database setup.
      const produced: unknown = JSON.parse(
        await query(
          `select to_jsonb(produced) from opencharter_private.create_sweep_run_and_job(
            '${companyId}', '${scheduleId}', 1
          ) as produced;`,
          deadline,
        ),
      );
      requireCheck(
        produced &&
          typeof produced === "object" &&
          "run_id" in produced &&
          typeof produced.run_id === "string" &&
          uuid.test(produced.run_id) &&
          "job_id" in produced &&
          typeof produced.job_id === "string" &&
          uuid.test(produced.job_id),
        "The fictional sweep dispatch result is invalid.",
      );
      const claim = await json(
        "/rest/v1/rpc/claim_agent_job",
        serviceKey,
        "Could not claim the fictional sweep job.",
        { p_company_id: companyId },
      );
      requireCheck(
        claim?.company_id === companyId &&
          claim.run_id === produced.run_id &&
          claim.job_id === produced.job_id &&
          claim.kind === "compliance_sweep" &&
          claim.attempt === 1 &&
          claim.decision_id === null &&
          typeof claim.lease_token === "string" &&
          uuid.test(claim.lease_token) &&
          typeof claim.lease_expires_at === "string" &&
          Number.isFinite(Date.parse(claim.lease_expires_at)),
        "The fictional sweep claim did not bind the exact dispatched job.",
      );
      return {
        kind: "job",
        runId: produced.run_id,
        claim,
        scheduleId,
        job: {
          id: produced.job_id,
          kind: claim.kind,
          attempt: claim.attempt,
          leaseExpiresAt: claim.lease_expires_at,
          leaseToken: claim.lease_token,
        },
      };
    }

    async function state({ runId }: Scenario): Promise<State> {
      // Each query uses a new connection. Session identifiers and lease tokens
      // never enter SQL arguments. Only synthetic company and run IDs do.
      return JSON.parse(
        await query(
          `select jsonb_build_object(
          'run', (select jsonb_build_object(
            'actorId', r.actor_id, 'membershipId', r.membership_id,
            'grantMatches', r.membership_updated_at = '${membershipUpdatedAt}'::timestamptz,
            'status', r.status, 'sessionId', r.invocation_session_id,
            'scheduleId', r.sweep_schedule_id, 'scheduleVersion', r.sweep_schedule_version
          ) from opencharter_private.agent_runs r
            where r.company_id = '${companyId}' and r.id = '${runId}'),
          'jobs', coalesce((select jsonb_agg(jsonb_build_object(
            'id', j.id, 'kind', j.kind, 'status', j.status, 'attempt', j.attempt,
            'leaseExpiresAt', j.lease_expires_at, 'hasLease', j.lease_digest is not null,
            'finished', j.finished_at is not null, 'terminalCode', j.terminal_code
          )) from opencharter_private.agent_jobs j
            where j.company_id = '${companyId}' and j.run_id = '${runId}'), '[]'::jsonb),
          'slot', (select jsonb_build_object(
            'id', i.id, 'expiresAt', i.expires_at, 'sessionId', i.session_id,
            'jobId', i.job_id, 'attempt', i.job_attempt
          ) from opencharter_private.agent_run_invocations i
            where i.company_id = '${companyId}' and i.run_id = '${runId}')
          );`,
          deadline,
        ),
      );
    }

    async function checkState(
      scenario: Scenario,
      status: "running" | "succeeded",
      ownsSlot: boolean,
      step: string,
    ) {
      const actual = await state(scenario);
      const job = scenario.kind === "job" ? scenario.job : null;
      const sessionId =
        scenario.kind === "interactive" ? claims.session_id : null;
      const finished = status === "succeeded";
      requireCheck(
        isDeepStrictEqual(actual.run, {
          actorId: userId,
          membershipId,
          grantMatches: true,
          status,
          sessionId,
          scheduleId: scenario.kind === "job" ? scenario.scheduleId : null,
          scheduleVersion: job ? 1 : null,
        }) &&
          isDeepStrictEqual(
            actual.jobs,
            job
              ? [
                  {
                    id: job.id,
                    kind: job.kind,
                    status: finished ? "succeeded" : "leased",
                    attempt: job.attempt,
                    leaseExpiresAt: finished ? null : job.leaseExpiresAt,
                    hasLease: !finished,
                    finished,
                    terminalCode: null,
                  },
                ]
              : [],
          ),
        `Unexpected committed ${scenario.kind} run or job state after ${step}.`,
      );
      const slot = actual.slot;
      const matchesOwner =
        slot &&
        uuid.test(slot.id) &&
        Date.parse(slot.expiresAt) > Date.now() &&
        slot.sessionId === sessionId &&
        slot.jobId === (job?.id ?? null) &&
        slot.attempt === (job?.attempt ?? null);
      requireCheck(
        ownsSlot ? matchesOwner : slot === null,
        `Unexpected committed ${scenario.kind} slot after ${step}.`,
      );
      return slot;
    }

    const env = {
      NEXT_PUBLIC_SUPABASE_URL: api,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    };
    requireCheck(
      createAgentInvocationGuard(env) === null,
      "The invocation guard accepted a gateway without verification.",
    );
    const verified = { ...env, AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: api };
    const first = createAgentInvocationGuard(verified);
    const second = createAgentInvocationGuard(verified);
    requireCheck(
      first && second,
      "Could not configure the disposable invocation guards.",
    );

    type Guard = NonNullable<ReturnType<typeof createAgentInvocationGuard>>;

    async function invoke<Result>(
      guard: Guard,
      scenario: Scenario,
      work: (owner: RunInvocationOwnership) => Promise<Result>,
      finish?: () => "succeeded",
    ) {
      return scenario.kind === "interactive"
        ? guard.interactive(scenario.session, deadline, work, finish)
        : guard.job(scenario.claim, deadline, work, finish);
    }

    async function rejectDispatch(
      guard: Guard,
      scenario: Scenario,
      step: string,
    ) {
      let dispatched = false;
      let unavailable = false;
      try {
        await invoke(guard, scenario, async () => {
          dispatched = true;
        });
      } catch (error) {
        unavailable =
          error instanceof Error &&
          error.message === "AGENT_INVOCATION_UNAVAILABLE";
      }
      requireCheck(
        unavailable && !dispatched && !deadline.aborted,
        `The ${scenario.kind} invocation did not reject ${step} before dispatch.`,
      );
    }

    async function ordinary(scenario: Scenario) {
      const payloadId = randomUUID();
      const envelope = {
        formatVersion: 1,
        nonce: "AAAAAAAAAAAAAAAA",
        ciphertext: "AA",
        tag: "AAAAAAAAAAAAAAAAAAAAAA",
      } as const;
      const released = await invoke(first, scenario, async (owner) => {
        await owner.verify(owner.signal);
        const slot = await checkState(
          scenario,
          "running",
          true,
          "verification",
        );
        await rejectDispatch(second, scenario, "the overlapping attempt");
        await owner.verify(owner.signal);
        const current = await checkState(
          scenario,
          "running",
          true,
          "the overlapping attempt",
        );
        requireCheck(
          isDeepStrictEqual(current, slot),
          "The competing invocation changed ownership.",
        );
        if (scenario.kind === "job") {
          const { snapshot, budgetBinding, recheck } = await first.sweepFacts(
            owner,
            owner.signal,
          );
          requireCheck(
            snapshot.workspace === "compliance" &&
              snapshot.items.length === 0 &&
              snapshot.targets === null &&
              snapshot.grant.trustedTool === "detect_compliance_deadlines" &&
              budgetBinding.schedule_id === scenario.scheduleId &&
              budgetBinding.schedule_version === "1" &&
              budgetBinding.invocation_id === slot?.id,
            "The disposable Compliance sweep did not return its exact empty snapshot.",
          );
          await recheck(owner.signal);
          await first.jobJournal(owner)(
            {
              operation: "append",
              args: {
                p_sequence: 1,
                p_payload_id: payloadId,
                p_purpose: "checkpoint",
                p_envelope: envelope,
              },
            },
            owner.signal,
          );
        }
        return slot;
      });
      await checkState(scenario, "running", false, "guard release");

      await invoke(
        second,
        scenario,
        async (owner) => {
          await owner.verify(owner.signal);
          const slot = await checkState(
            scenario,
            "running",
            true,
            "reacquisition",
          );
          requireCheck(
            slot && slot.id !== released?.id,
            "Reacquisition reused the released invocation ID.",
          );
          if (scenario.kind === "job") {
            const request = second.jobJournal(owner);
            const { rows: manifest } = await request(
              {
                operation: "manifest",
                args: {
                  p_after_sequence: 0,
                  p_through_sequence: null,
                  p_limit: 4,
                },
              },
              owner.signal,
            );
            const { rows } = await request(
              { operation: "read", args: { p_after_sequence: 0, p_limit: 1 } },
              owner.signal,
            );
            requireCheck(
              firstRow(manifest)?.entries?.[0]?.payload_id === payloadId &&
                firstRow(rows)?.payload_id === payloadId &&
                isDeepStrictEqual(firstRow(rows)?.envelope, envelope),
              "A fresh invocation did not confirm the committed sweep event.",
            );
          }
        },
        () => "succeeded",
      );
      await checkState(scenario, "succeeded", false, "guard finish");
      await rejectDispatch(first, scenario, "terminal replay");
      await checkState(scenario, "succeeded", false, "terminal replay");
    }

    async function rollbackPreference(
      scenario: Scenario,
      operation: "release" | "finish",
    ) {
      const args = {
        p_company_id: companyId,
        p_run_id: scenario.runId,
        p_fence: randomUUID(),
        ...(scenario.kind === "interactive"
          ? { p_verified_claims: claims }
          : {
              p_job_id: scenario.job.id,
              p_lease_token: scenario.job.leaseToken,
            }),
      };
      const acquired = await json(
        "/rest/v1/rpc/acquire_agent_invocation",
        serviceKey,
        "Could not acquire a fresh invocation for the rollback preference check.",
        args,
      );
      const slot = await checkState(
        scenario,
        "running",
        true,
        "rollback probe acquisition",
      );
      requireCheck(
        slot &&
          isDeepStrictEqual(acquired, {
            company_id: companyId,
            run_id: scenario.runId,
            job_id: slot.jobId,
            invocation_id: slot.id,
            expires_at: slot.expiresAt,
          }),
        "The rollback probe acquisition differed from committed ownership.",
      );
      const owned = { ...args, p_invocation_id: slot.id };
      const verified = await json(
        "/rest/v1/rpc/verify_agent_invocation_timed",
        serviceKey,
        "Could not verify the rollback probe invocation before settlement.",
        owned,
      );
      const { server_now: serverNow, ...grant } = verified;
      requireCheck(
        isDeepStrictEqual(grant, acquired) &&
          typeof serverNow === "string" &&
          Number.isFinite(Date.parse(serverNow)) &&
          Date.parse(serverNow) < Date.parse(slot.expiresAt),
        "The rollback probe did not independently verify its exact invocation.",
      );
      const response = await request(
        `/rest/v1/rpc/${operation}_agent_invocation`,
        serviceKey,
        operation === "finish" ? { ...owned, p_status: "succeeded" } : owned,
        "tx=rollback",
      );
      const preference = response.headers.get("preference-applied");
      requireCheck(
        response.status === 204 &&
          (preference === null || preference.trim() === "tx=commit") &&
          !response.headers.has("content-type") &&
          !response.headers.has("content-length") &&
          !response.headers.has("transfer-encoding") &&
          (await response.arrayBuffer()).byteLength === 0,
        `Unexpected ${scenario.kind} ${operation} acknowledgement with rollback preference (HTTP ${response.status}).`,
      );
      await checkState(
        scenario,
        operation === "finish" ? "succeeded" : "running",
        false,
        `${operation} with rollback preference`,
      );
    }

    for (const create of [interactive, sweep]) {
      await ordinary(await create());
      await rollbackPreference(await create(), "release");
      await rollbackPreference(await create(), "finish");
    }
    return;
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
  }

  // Unexpected transport and parse errors can contain private response data.
  throw new Error("Could not verify the disposable invocation gateway.");
}
