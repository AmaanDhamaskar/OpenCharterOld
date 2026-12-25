import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createAgentActionExecutor } from "../apps/worker/src/agent/actions/index.ts";
import {
  createDecisionGatewayScenario,
  type DecisionGatewayFixture,
} from "../apps/worker/src/agent/invocations/decision-gateway-fixture.mts";

type Scenario = Awaited<ReturnType<typeof createDecisionGatewayScenario>>;
type Job = Awaited<ReturnType<Scenario["claim"]>>;
type ClosureState = {
  obligation: {
    status: string;
    revision: number;
    completed_by: string | null;
    evidence_document_version_id: string | null;
  };
  events: {
    created_by: string;
    payload: { source: { document_version_id: string } };
  }[];
  audits: {
    created_by: string;
    resource_id: string;
    details: { execution_id: string; decision_id: string; run_id: string };
  }[];
  executions: unknown[];
};

function leaseArgs(job: Job) {
  return {
    p_company_id: job.company_id,
    p_run_id: job.run_id,
    p_job_id: job.job_id,
    p_lease_token: job.lease_token,
  };
}

export async function verifyAgentExitGateway(
  fixture: DecisionGatewayFixture,
  env: NodeJS.ProcessEnv,
  otherCompanyId: string,
  sessionId: string,
) {
  const {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    serviceKey,
    deadline,
    query,
    request,
    json,
  } = fixture;
  const requireCheck: DecisionGatewayFixture["requireCheck"] =
    fixture.requireCheck;
  const execute = createAgentActionExecutor(env);
  requireCheck(execute, "Could not configure the disposable action executor.");

  async function snapshot(target: Scenario): Promise<ClosureState> {
    return JSON.parse(
      await query(
        `select jsonb_build_object(
          'obligation', to_jsonb(o),
          'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]'::jsonb)
            from public.events e where e.company_id = o.company_id
              and e.kind = 'compliance.obligation.completed'
              and e.payload ->> 'record_id' = o.id::text),
          'audits', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb)
            from public.audit_log a where a.company_id = o.company_id
              and a.action = 'agent.action.execute'
              and a.details ->> 'obligation_id' = o.id::text),
          'executions', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)
            from opencharter_private.agent_action_executions x where x.company_id = o.company_id
              and x.obligation_id = o.id)
        ) from public.obligations o
          where o.company_id = '${companyId}' and o.id = '${target.obligationId}';`,
        deadline,
      ),
    );
  }

  function expectOpen(state: ClosureState) {
    requireCheck(
      state.obligation.status === "open" &&
        state.obligation.revision === 1 &&
        state.events.length === 0 &&
        state.audits.length === 0 &&
        state.executions.length === 0,
      "The fictional closure fixture already has an effect.",
    );
  }

  async function directDenial(
    target: Scenario,
    input: ReturnType<typeof leaseArgs> & {
      p_action_id: string;
      p_decision_id: string | null;
    },
    label: string,
  ) {
    const before = await snapshot(target);
    expectOpen(before);
    const response = await request(
      "/rest/v1/rpc/execute_agent_action_job",
      serviceKey,
      input,
    );
    const denial = await response.json();
    requireCheck(
      !response.ok && denial?.code === "P0002",
      `The fenced execution RPC did not deny the ${label} closure.`,
    );
    requireCheck(
      isDeepStrictEqual(await snapshot(target), before),
      `The ${label} denial changed durable closure state.`,
    );
  }

  async function expectResolution(job: Job, actionId: string, status: string) {
    const action = await json(
      "/rest/v1/rpc/resolve_agent_action_job",
      serviceKey,
      "Could not resolve the disposable closure claim.",
      leaseArgs(job),
    );
    requireCheck(
      action?.status === status &&
        action.action_id === actionId &&
        action.decision_id === job.decision_id,
      `The disposable closure claim did not resolve as ${status}.`,
    );
  }

  const approved = await createDecisionGatewayScenario(fixture);
  const { actionId } = await approved.propose();
  const approval = await approved.decide(actionId, "approve");
  const claim = await approved.claim(approval.id);
  const args = {
    ...leaseArgs(claim),
    p_action_id: actionId,
    p_decision_id: approval.id,
  };
  await expectResolution(claim, actionId, "approved");

  async function otherCompanyEffects() {
    return query(
      `select jsonb_build_array(
        (select count(*) from public.obligations where company_id = '${otherCompanyId}'),
        (select count(*) from public.events where company_id = '${otherCompanyId}'
          and kind = 'compliance.obligation.completed'),
        (select count(*) from public.audit_log where company_id = '${otherCompanyId}'
          and action = 'agent.action.execute'),
        (select count(*) from opencharter_private.agent_action_executions
          where company_id = '${otherCompanyId}')
      );`,
      deadline,
    );
  }
  const otherBefore = await otherCompanyEffects();
  await directDenial(
    approved,
    { ...args, p_company_id: otherCompanyId },
    "wrong-company",
  );
  requireCheck(
    (await otherCompanyEffects()) === otherBefore,
    "The wrong-company attempt changed the independent tenant.",
  );

  const first = await execute(claim, deadline);
  requireCheck(first.status === "executed", "The approved closure failed.");
  const receipt = first.receipt;
  requireCheck(
    receipt.company_id === companyId &&
      receipt.run_id === approved.runId &&
      receipt.action_id === actionId &&
      receipt.decision_id === approval.id &&
      receipt.obligation_id === approved.obligationId &&
      receipt.obligation_revision === 2 &&
      receipt.completed_by === userId &&
      receipt.evidence_document_id === approved.docs[0] &&
      receipt.evidence_document_version_id === approved.versions[0],
    "The approved closure returned a different receipt binding.",
  );

  const committed = await snapshot(approved);
  const [event] = committed.events;
  const [audit] = committed.audits;
  requireCheck(
    committed.obligation.status === "completed" &&
      committed.obligation.revision === 2 &&
      committed.obligation.completed_by === receipt.completed_by &&
      committed.obligation.evidence_document_version_id ===
        receipt.evidence_document_version_id &&
      committed.events.length === 1 &&
      event.created_by === receipt.completed_by &&
      event.payload.source.document_version_id ===
        receipt.evidence_document_version_id &&
      committed.audits.length === 1 &&
      audit.created_by === receipt.completed_by &&
      audit.resource_id === receipt.action_id &&
      audit.details.execution_id === receipt.execution_id &&
      audit.details.decision_id === receipt.decision_id &&
      audit.details.run_id === receipt.run_id &&
      committed.executions.length === 1 &&
      isDeepStrictEqual(committed.executions[0], {
        action_id: receipt.action_id,
        company_id: receipt.company_id,
        executed_at: receipt.executed_at,
        id: receipt.execution_id,
        obligation_id: receipt.obligation_id,
      }),
    "The approved closure did not commit exactly one effect and receipt.",
  );
  const retry = await execute(claim, deadline);
  requireCheck(
    isDeepStrictEqual(retry, first) &&
      isDeepStrictEqual(await snapshot(approved), committed),
    "The worker retry did not return the same receipt and durable state.",
  );

  const reviewed = await createDecisionGatewayScenario(fixture);
  const root = await reviewed.propose();
  const edit = await reviewed.decide(root.actionId, "edit");
  const editClaim = await reviewed.claim(edit.id);
  const replacement: unknown = edit.replacement;
  requireCheck(
    typeof replacement === "string" && /^[0-9a-f-]{36}$/u.test(replacement),
    "The edited decision did not create a pending replacement.",
  );
  await directDenial(
    reviewed,
    {
      ...leaseArgs(editClaim),
      p_action_id: replacement,
      p_decision_id: null,
    },
    "pending",
  );
  const rejection = await reviewed.decide(replacement, "reject");
  const rejectedLease = await reviewed.claim(rejection.id);
  await expectResolution(rejectedLease, replacement, "rejected");
  await directDenial(
    reviewed,
    {
      ...leaseArgs(rejectedLease),
      p_action_id: replacement,
      p_decision_id: rejection.id,
    },
    "rejected",
  );

  const expired = await createDecisionGatewayScenario(fixture);
  const expiredActionId = randomUUID();
  const expiredDecisionId = randomUUID();
  const expiredReviewId = randomUUID();
  // Seed an already expired, once-valid approval without rewriting immutable history.
  await query(
    `begin;
    insert into opencharter_private.agent_actions (
      company_id, id, run_id, request_id, actor_id, membership_id, membership_updated_at,
      obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
      proposed_at, expires_at
    ) values (
      '${companyId}', '${expiredActionId}', '${expired.runId}', gen_random_uuid(),
      '${userId}', '${membershipId}', '${membershipUpdatedAt}',
      '${expired.obligationId}', 1, '${expired.docs[0]}', '${expired.versions[0]}',
      now() - interval '25 hours', now() - interval '1 hour'
    );
    insert into opencharter_private.agent_action_reviews (
      company_id, action_id, id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at
    ) values (
      '${companyId}', '${expiredActionId}', '${expiredReviewId}', '${userId}',
      '${membershipId}', '${membershipUpdatedAt}', '${sessionId}', now() - interval '24 hours'
    );
    insert into opencharter_private.agent_action_decisions (
      company_id, action_id, id, review_id, decided_by, decision, decided_at
    ) values (
      '${companyId}', '${expiredActionId}', '${expiredDecisionId}', '${expiredReviewId}',
      '${userId}', 'approve', now() - interval '23 hours'
    );
    commit;`,
    deadline,
  );
  const expiredLease = await expired.claim(expiredDecisionId);
  await expectResolution(expiredLease, expiredActionId, "expired");
  await directDenial(
    expired,
    {
      ...leaseArgs(expiredLease),
      p_action_id: expiredActionId,
      p_decision_id: expiredDecisionId,
    },
    "expired",
  );

  const revoked = await createDecisionGatewayScenario(fixture);
  const revokedAction = await revoked.propose();
  const revokedApproval = await revoked.decide(
    revokedAction.actionId,
    "approve",
  );
  const revokedLease = await revoked.claim(revokedApproval.id);
  await expectResolution(revokedLease, revokedAction.actionId, "approved");
  const changed = await query(
    `update public.memberships
      set role = 'member', workspace_scopes = array['compliance']
      where company_id = '${companyId}' and id = '${membershipId}' and user_id = '${userId}'
      returning role;`,
    deadline,
  );
  requireCheck(
    changed === "member",
    "Could not revoke closure approval authority.",
  );
  await directDenial(
    revoked,
    {
      ...leaseArgs(revokedLease),
      p_action_id: revokedAction.actionId,
      p_decision_id: revokedApproval.id,
    },
    "revoked-authority",
  );
}
