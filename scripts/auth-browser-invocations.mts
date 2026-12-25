import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { RunInvocationOwnership } from "../apps/worker/src/agent/checkpoints/invoke.ts";
import { verifyDecisionGateway } from "../apps/worker/src/agent/invocations/decision-gateway-fixture.mts";
import { createAgentInvocationGuard } from "../apps/worker/src/agent/invocations/index.ts";
import {
  claimsSchema,
  type AgentJournalSession,
} from "../apps/worker/src/agent/journal/schema.ts";
import { readClaims } from "../apps/worker/src/agent/readers/compliance/transport.ts";
import { verifyAgentExitGateway } from "./auth-browser-agent-exit.mts";
import { verifyAssistantGateway } from "./auth-browser-assistant-gateway.mts";
import { createLeasedGatewayProbe } from "./auth-browser-leased-journal.mts";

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
  kind: "compliance_sweep" | "record_integrity_sweep";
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

  let phase = "account and grant setup";
  try {
    const email = `${randomUUID()}@example.test`;
    const account = await json(
      "/auth/v1/admin/generate_link",
      serviceKey,
      "Could not create the fictional invocation account.",
      {
        type: "signup",
        email,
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
        array['compliance', 'equity'], '${membershipUpdatedAt}');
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

    type ComplianceTask = "compliance_obligations" | "compliance_close";
    async function interactive(
      task: ComplianceTask = "compliance_obligations",
    ): Promise<Scenario> {
      const receipt = firstRow(
        await json(
          "/rest/v1/rpc/create_agent_run",
          accessToken,
          "Could not register the fictional interactive run.",
          {
            ...scope,
            p_task: task,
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
            task,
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

    async function sweep(
      enrolledSchedule = scheduleId,
      kind: Job["kind"] = "compliance_sweep",
    ): Promise<Extract<Scenario, { kind: "job" }>> {
      // Use the real private T83 producer through trusted database setup.
      const produced: unknown = JSON.parse(
        await query(
          `select to_jsonb(produced) from opencharter_private.create_sweep_run_and_job(
            '${companyId}', '${enrolledSchedule}', 1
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
          claim.kind === kind &&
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
        scheduleId: enrolledSchedule,
        job: {
          id: produced.job_id,
          kind: claim.kind,
          attempt: claim.attempt,
          leaseExpiresAt: claim.lease_expires_at,
          leaseToken: claim.lease_token,
        },
      };
    }

    async function state({ runId }: { runId: string }): Promise<State> {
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

    async function acquireProbe(scenario: Scenario) {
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
      return owned;
    }

    async function rollbackPreference(
      scenario: Scenario,
      operation: "release" | "finish",
    ) {
      const owned = await acquireProbe(scenario);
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

    async function reviewGateway(originalWrappedKey: unknown) {
      const doc = randomUUID();
      const version = randomUUID();
      const encrypted = {
        formatVersion: 1,
        nonce: "A".repeat(16),
        ciphertext: "QUJDRA",
        tag: "A".repeat(22),
      };
      const empty = { ...encrypted, ciphertext: "" };
      await query(
        `begin;
        set local role service_role;
        do $fixture$
        begin
          perform public.create_vault_document('${companyId}', '${userId}',
            '${doc}', '${version}', 'Fictional instrument', 'equity', 'equity',
            false, 'application/pdf', 0, repeat('0', 64), '${JSON.stringify(empty)}');
          perform public.claim_document_extraction_job('${companyId}');
          perform public.complete_document_extraction_job('${companyId}',
            '${doc}', '${version}', 1, 'text', 1, 1, '${JSON.stringify(encrypted)}',
            '${JSON.stringify(encrypted)}', null);
          perform public.record_document_term_decision('${companyId}', '${userId}',
            '${doc}', '${version}', gen_random_uuid(), 0, 'confirm', '${JSON.stringify(encrypted)}');
        end;
        $fixture$;
        commit;`,
        deadline,
      );

      const identity = {
        p_company_id: companyId,
        p_membership_id: membershipId,
        p_membership_updated_at: membershipUpdatedAt,
      };
      const actor = { ...identity, p_actor_id: userId };
      const objects = [
        { id: "fictional-issuer", object_type: "ISSUER" },
        {
          id: "fictional-safe",
          object_type: "TX_CONVERTIBLE_ISSUANCE",
          investment_amount: { amount: "9007199254740993.05", currency: "USD" },
        },
      ];
      const proposal = await json(
        "/rest/v1/rpc/record_equity_proposal",
        serviceKey,
        "Could not stage the fictional instrument posting.",
        {
          ...actor,
          p_submission_id: randomUUID(),
          p_intent: "post_native",
          p_expected_revision: 0,
          p_objects: objects,
          p_evidence: [
            {
              kind: "instrument",
              transaction_id: "fictional-safe",
              document_id: doc,
              document_version_id: version,
            },
          ],
          p_import_context: null,
        },
      );
      requireCheck(
        typeof proposal?.request_id === "string" &&
          uuid.test(proposal.request_id),
        "The fictional instrument posting proposal could not be verified.",
      );
      const decision = await json(
        "/rest/v1/rpc/record_equity_decision",
        accessToken,
        "Could not approve the fictional instrument posting.",
        {
          ...identity,
          p_request_id: proposal.request_id,
          p_review_sha256: proposal.review_sha256,
          p_decision: "approve",
        },
      );
      await json(
        "/rest/v1/rpc/commit_equity_posting",
        serviceKey,
        "Could not commit the fictional instrument posting.",
        {
          ...actor,
          p_request_id: proposal.request_id,
          p_decision_id: decision?.decision_id,
          p_expected_revision: 0,
          p_intent: "post_native",
          p_review_sha256: proposal.review_sha256,
          p_batch_sha256: proposal.batch_sha256,
          p_validated_objects: objects,
        },
      );
      const schedule = firstRow(
        await json(
          "/rest/v1/rpc/change_sweep_schedule",
          accessToken,
          "Could not enroll the fictional Equity sweep.",
          {
            ...actor,
            p_workspace_scope: "equity",
            p_task: "record_integrity",
            p_operation: "enroll",
            p_expected_version: 0,
            p_cadence_minutes: 60,
            p_approved: true,
          },
        ),
      );
      requireCheck(
        typeof schedule?.schedule_id === "string" &&
          uuid.test(schedule.schedule_id),
        "The fictional Equity enrollment could not be verified.",
      );

      async function checkAudits(each: number) {
        const counts: unknown = JSON.parse(
          await query(
            `select coalesce(jsonb_object_agg(material, audits), '{}'::jsonb)
            from (
              select details ->> 'material' as material, count(*) as audits
              from public.audit_log
              where company_id = '${companyId}' and action = 'vault.document.read'
                and resource_id = '${doc}' and created_by = '${userId}'
                and details ->> 'document_version_id' = '${version}'
                and details ->> 'purpose' = 'review'
              group by details ->> 'material'
            ) as committed_audits;`,
            deadline,
          ),
        );
        requireCheck(
          isDeepStrictEqual(counts, {
            decisions: each,
            suggestions: each,
            text: each,
          }),
          "The disposable Equity sweep did not commit exactly the expected Vault review audits.",
        );
      }

      const scenario = await sweep(
        schedule.schedule_id,
        "record_integrity_sweep",
      );
      const materials = ["status", "text", "suggestions", "decisions"] as const;
      await invoke(first, scenario, async (owner) => {
        const { snapshot, readReview } = await first.sweepFacts(
          owner,
          owner.signal,
        );
        requireCheck(
          snapshot.workspace === "equity" &&
            snapshot.ledgerRevision === "1" &&
            snapshot.items.length === 2 &&
            snapshot.items[1].transaction?.review_available,
          "The disposable Equity sweep did not return its pinned reviewed instrument.",
        );
        for (const material of materials) {
          const receipt = await readReview(1, material, owner.signal);
          requireCheck(
            receipt.document_id === doc &&
              receipt.document_version_id === version,
            "The worker read a receipt outside its pinned instrument.",
          );
          requireCheck(
            material === "status" ||
              ("wrapped_key" in receipt &&
                isDeepStrictEqual(receipt.wrapped_key, originalWrappedKey)),
            "The worker did not receive the original Vault key.",
          );
        }
        await checkAudits(1);
      });

      const owned = await acquireProbe(scenario);
      const page = await json(
        "/rest/v1/rpc/read_sweep_facts",
        serviceKey,
        "Could not pin the disposable Equity rollback probe.",
        { ...owned, p_offset: 0, p_limit: 2, p_expected_revision: null },
      );
      for (const material of materials) {
        const response = await request(
          "/rest/v1/rpc/read_sweep_instrument_review",
          serviceKey,
          {
            ...owned,
            p_offset: 1,
            p_expected_revision: page?.revision,
            p_material: material,
          },
          "tx=rollback",
        );
        const preference = response.headers.get("preference-applied");
        requireCheck(
          response.ok &&
            (preference === null || preference.trim() === "tx=commit"),
          "The Equity review gateway accepted a rollback preference.",
        );
        const exact = await response.json();
        requireCheck(
          exact?.company_id === companyId &&
            exact.document_id === doc &&
            exact.document_version_id === version,
          "The Equity rollback probe returned a different instrument.",
        );
        requireCheck(
          material === "status" ||
            isDeepStrictEqual(exact.wrapped_key, originalWrappedKey),
          "The Equity rollback probe did not receive the original Vault key.",
        );
      }
      await checkAudits(2);

      const finish = await request(
        "/rest/v1/rpc/finish_agent_invocation",
        serviceKey,
        { ...owned, p_status: "succeeded" },
      );
      requireCheck(
        finish.status === 204,
        "Could not finish the Equity review probe.",
      );
      await checkState(scenario, "succeeded", false, "Equity review gateway");
    }

    phase = "fresh leased sweep";
    const leasedWorker = createLeasedGatewayProbe({
      env: verified,
      guard: first,
      companyId,
      userId,
      membershipId,
      membershipUpdatedAt,
      accessToken,
      serviceKey,
      deadline,
      query,
      request,
      requireCheck,
    });
    const fresh = await sweep();
    await leasedWorker.runFreshSweep(fresh.claim, fresh.runId);
    await checkState(fresh, "succeeded", false, "leased key initialization");

    phase = "leased key ownership checks";
    const leased = await sweep();
    const owned = await acquireProbe(leased);
    const keyPath = "/rest/v1/rpc/resolve_agent_job_journal_key";
    const keyBinding = { ...owned, p_action_id: null, p_decision_id: null };
    const reply = await request(keyPath, serviceKey, keyBinding, "tx=rollback");
    const preference = reply.headers.get("preference-applied");
    requireCheck(
      reply.ok && (preference === null || preference.trim() === "tx=commit"),
      "The leased key gateway accepted a rollback preference.",
    );
    const key = firstRow(await reply.json());
    requireCheck(
      key?.company_id === companyId &&
        key.run_id === leased.runId &&
        typeof key.wrapped_key === "object" &&
        key.wrapped_key !== null,
      "The leased key gateway returned a different binding.",
    );
    const wrongFence = await request(keyPath, serviceKey, {
      ...keyBinding,
      p_fence: randomUUID(),
    });
    await wrongFence.body?.cancel();
    requireCheck(
      !wrongFence.ok,
      "The leased key gateway accepted a wrong fence.",
    );
    const finished = await request(
      "/rest/v1/rpc/finish_agent_invocation",
      serviceKey,
      { ...owned, p_status: "succeeded" },
    );
    requireCheck(
      finished.status === 204,
      "Could not finish the leased key probe.",
    );
    const stale = await request(keyPath, serviceKey, keyBinding);
    await stale.body?.cancel();
    requireCheck(!stale.ok, "The leased key gateway accepted stale ownership.");

    phase = "interactive and sweep ownership checks";
    for (const create of [interactive, sweep]) {
      await ordinary(await create());
      await rollbackPreference(await create(), "release");
      await rollbackPreference(await create(), "finish");
    }
    phase = "full-scale Vault key";
    await leasedWorker.scaleKey();
    phase = "Equity review";
    await reviewGateway(key.wrapped_key);
    phase = "full-scale leased decision";
    const decisions = {
      first,
      second,
      leasedWorker,
      accessToken,
      serviceKey,
      claims,
      companyId,
      userId,
      membershipId,
      membershipUpdatedAt,
      deadline,
      createRun: async () => (await interactive("compliance_close")).runId,
      state,
      query,
      request,
      json,
      requireCheck,
    };
    await verifyDecisionGateway(decisions);
    phase = "interactive assistant";
    const assistantMembershipId = randomUUID();
    const assistantMembershipUpdatedAt = "2026-01-01T00:00:00.012300Z";
    await query(
      `insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
       values ('${assistantMembershipId}', '${otherCompanyId}', '${userId}', 'member',
         array['record'], '${assistantMembershipUpdatedAt}');`,
      deadline,
    );
    async function readHistoryToken() {
      const link = await json(
        "/auth/v1/admin/generate_link",
        serviceKey,
        "Could not create the fictional history sign-in.",
        { type: "magiclink", email },
      );
      requireCheck(
        link?.id === userId &&
          link.verification_type === "magiclink" &&
          typeof link.hashed_token === "string",
        "The fictional history sign-in link is invalid.",
      );
      const history = await json(
        "/auth/v1/verify",
        anonKey,
        "Could not confirm the fictional history sign-in.",
        { type: "magiclink", token_hash: link.hashed_token },
      );
      requireCheck(
        typeof history?.access_token === "string",
        "The fictional history sign-in receipt is invalid.",
      );
      const reader = claimsSchema.safeParse(readClaims(history.access_token));
      requireCheck(
        reader.success &&
          reader.data.sub === userId &&
          reader.data.session_id !== claims.session_id,
        "The fictional history viewer did not have a distinct session.",
      );
      return history.access_token;
    }
    await verifyAssistantGateway({
      env: {
        ...verified,
        AGENT_VAULT_COMMIT_ONLY_GATEWAY: api,
        LLM_ENABLED: "0",
      },
      guard: first,
      companyId: otherCompanyId,
      userId,
      membershipId: assistantMembershipId,
      membershipUpdatedAt: assistantMembershipUpdatedAt,
      originalSessionId: claims.session_id,
      accessToken,
      readHistoryToken,
      serviceKey,
      deadline,
      query,
      request,
      requireCheck,
    });
    phase = "leased action exit";
    await verifyAgentExitGateway(
      decisions,
      env,
      otherCompanyId,
      claims.session_id,
    );
    return;
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
  }

  // Unexpected transport and parse errors can contain private response data.
  throw new Error(`Disposable invocation gateway failed during ${phase}.`);
}
