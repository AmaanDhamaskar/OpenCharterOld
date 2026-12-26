import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { actionJob } from "../actions/schema.ts";
import type { createAgentInvocationGuard } from "./index.ts";

type Guard = NonNullable<ReturnType<typeof createAgentInvocationGuard>>;
type Assert = (condition: unknown, message: string) => asserts condition;

type DecisionState = {
  run: { status: string } | null;
  jobs: {
    id: string;
    status: string;
    finished: boolean;
    hasLease: boolean;
  }[];
  slot: { id: string; jobId: string | null } | null;
};

export type DecisionGatewayFixture = {
  first: Guard;
  second: Guard;
  leasedWorker: {
    seedPause(runId: string, proposal: unknown): Promise<void>;
    runDecision(claim: unknown, runId: string): Promise<{ settlement: string }>;
  };
  accessToken: string;
  serviceKey: string;
  claims: object;
  companyId: string;
  userId: string;
  membershipId: string;
  membershipUpdatedAt: string;
  deadline: AbortSignal;
  createRun(): Promise<string>;
  state(run: { runId: string }): Promise<DecisionState>;
  query(sql: string, signal: AbortSignal): Promise<string>;
  request(
    path: string,
    bearer: string,
    body?: object,
    prefer?: string,
  ): Promise<Response>;
  json(
    path: string,
    bearer: string,
    failure: string,
    body?: object,
  ): ReturnType<Response["json"]>;
  requireCheck: Assert;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const firstRow = (body: unknown) =>
  Array.isArray(body) && body.length === 1 ? body[0] : undefined;

function isUnavailable(error: unknown) {
  return (
    error instanceof Error && error.message === "AGENT_INVOCATION_UNAVAILABLE"
  );
}

export async function createDecisionGatewayScenario(
  fixture: DecisionGatewayFixture,
) {
  const {
    accessToken,
    serviceKey,
    claims,
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    deadline,
    createRun,
    query,
    json,
  } = fixture;
  const requireCheck: Assert = fixture.requireCheck;
  const actorScope = {
    p_company_id: companyId,
    p_actor_id: userId,
    p_membership_id: membershipId,
    p_membership_updated_at: membershipUpdatedAt,
  };

  const runId = await createRun();
  const docs = [randomUUID(), randomUUID()];
  const versions = [randomUUID(), randomUUID()];
  await query(
    `begin;
    set local role service_role;
    do $fixture$
    begin
      perform public.create_vault_document('${companyId}', '${userId}',
        '${docs[0]}', '${versions[0]}', 'Fictional original evidence',
        'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64),
        jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
          'ciphertext', '', 'tag', repeat('A', 22)));
      perform public.create_vault_document('${companyId}', '${userId}',
        '${docs[1]}', '${versions[1]}', 'Fictional replacement evidence',
        'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64),
        jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
          'ciphertext', '', 'tag', repeat('A', 22)));
    end;
    $fixture$;
    commit;`,
    deadline,
  );

  const obligation = await json(
    "/rest/v1/rpc/save_obligation",
    accessToken,
    "Could not create the fictional decision obligation.",
    {
      p_company_id: companyId,
      p_title: "Fictional filing",
      p_kind: "deadline",
      p_due_on: "2028-06-01",
      p_owner_id: userId,
      p_rule_reference: "Example rule 1",
      p_source_citation: "Fictional handbook",
      p_last_reviewed_on: "2026-01-01",
    },
  );
  requireCheck(
    typeof obligation?.id === "string" && uuid.test(obligation.id),
    "The fictional decision obligation is invalid.",
  );
  const obligationId: string = obligation.id;

  async function propose(document = docs[0], version = versions[0]) {
    const requestId = randomUUID();
    const proposal = firstRow(
      await json(
        "/rest/v1/rpc/propose_obligation_closure",
        serviceKey,
        "Could not create the fictional decision proposal.",
        {
          ...actorScope,
          p_run_id: runId,
          p_verified_claims: claims,
          p_request_id: requestId,
          p_obligation_id: obligationId,
          p_obligation_revision: 1,
          p_evidence_document_id: document,
          p_evidence_document_version_id: version,
        },
      ),
    );
    const rootId: unknown = proposal?.action_id;
    requireCheck(
      typeof rootId === "string" && uuid.test(rootId),
      "The fictional decision proposal is invalid.",
    );
    return { proposal, actionId: rootId, requestId };
  }

  async function decide(
    actionId: string,
    choice: "approve" | "edit" | "reject",
  ) {
    const args = { ...actorScope, p_action_id: actionId };
    const reviewed = await json(
      "/rest/v1/rpc/review_agent_action",
      accessToken,
      "Could not review the fictional action.",
      args,
    );
    const decision = await json(
      "/rest/v1/rpc/decide_agent_action",
      accessToken,
      "Could not decide the fictional action.",
      {
        ...args,
        p_review_id: reviewed?.review_id,
        p_decision: choice,
        ...(choice === "edit" && {
          p_evidence_document_id: docs[1],
          p_evidence_document_version_id: versions[1],
        }),
      },
    );
    const id: unknown = decision?.decision_id;
    requireCheck(
      typeof id === "string" && uuid.test(id),
      "The fictional action decision is invalid.",
    );
    return { id, replacement: decision?.replacement_action_id };
  }

  async function claim(decisionId: string) {
    const result = actionJob.safeParse(
      await json(
        "/rest/v1/rpc/claim_agent_job",
        serviceKey,
        "Could not claim the fictional decision job.",
        { p_company_id: companyId },
      ),
    );
    requireCheck(
      result.success &&
        result.data.company_id === companyId &&
        result.data.run_id === runId &&
        result.data.decision_id === decisionId,
      "The fictional decision claim did not match its expected decision.",
    );
    return result.data;
  }

  return { runId, obligationId, docs, versions, propose, decide, claim };
}

export async function verifyDecisionGateway(fixture: DecisionGatewayFixture) {
  const {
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
    state,
    query,
    request,
    json,
  } = fixture;
  const requireCheck: Assert = fixture.requireCheck;

  async function decisionGateway(
    mode: "root-first" | "replacement-first" | "rollback" | "stale" | "worker",
  ) {
    const { runId, versions, propose, decide, claim } =
      await createDecisionGatewayScenario(fixture);
    const { proposal, actionId: rootId, requestId } = await propose();
    if (mode === "worker") {
      await leasedWorker
        .seedPause(runId, { ...proposal, requestId })
        .catch(() => {
          requireCheck(false, "Could not seed an encrypted interactive pause.");
        });
    }
    const edited = await decide(rootId, "edit");
    requireCheck(
      typeof edited.replacement === "string" && uuid.test(edited.replacement),
      "The edit did not create a fictional replacement action.",
    );
    const replacementId: string = edited.replacement;
    const rejected = await decide(replacementId, "reject");
    const rootDecision: string = edited.id;
    const replacementDecision: string = rejected.id;
    if (mode === "replacement-first") {
      await query(
        `update opencharter_private.agent_jobs
          set available_at = clock_timestamp() - interval '1 minute'
          where company_id = '${companyId}' and run_id = '${runId}'
            and decision_id = '${replacementDecision}' and status = 'queued';`,
        deadline,
      );
    }

    const reverse = mode === "replacement-first";
    const initial = await claim(reverse ? replacementDecision : rootDecision);
    const sibling = await claim(reverse ? rootDecision : replacementDecision);
    const siblingId = sibling.job_id;
    for (const [index, job] of [initial, sibling].entries()) {
      const remaining = index === 0;
      const isRoot = job.decision_id === rootDecision;
      const actionId = isRoot ? rootId : replacementId;
      const expected = remaining ? "intermediate" : "succeeded";

      if (mode === "worker") {
        const result = await leasedWorker.runDecision(job, runId).catch(() => {
          requireCheck(false, "The leased decision worker could not settle.");
          throw new Error();
        });
        requireCheck(
          result.settlement === expected,
          "The leased decision worker selected the wrong settlement.",
        );
      } else if (mode === "rollback") {
        const args = {
          p_company_id: companyId,
          p_run_id: runId,
          p_job_id: job.job_id,
          p_lease_token: job.lease_token,
          p_fence: randomUUID(),
        };
        const grant = await json(
          "/rest/v1/rpc/acquire_agent_invocation",
          serviceKey,
          "Could not acquire the decision rollback probe.",
          args,
        );
        const owner = { ...args, p_invocation_id: grant?.invocation_id };
        const verifiedGrant = await json(
          "/rest/v1/rpc/verify_agent_invocation_timed",
          serviceKey,
          "Could not verify the decision rollback probe.",
          owner,
        );
        const live = await state({ runId });
        requireCheck(
          live.slot?.id === owner.p_invocation_id &&
            live.slot?.jobId === job.job_id &&
            verifiedGrant?.invocation_id === live.slot?.id,
          "The decision rollback probe did not acquire the exact slot.",
        );
        const binding = {
          ...owner,
          p_action_id: actionId,
          p_decision_id: job.decision_id,
        };
        if (remaining) {
          const wrong = await request(
            "/rest/v1/rpc/resolve_agent_job_journal_key",
            serviceKey,
            { ...binding, p_decision_id: sibling.decision_id },
          );
          await wrong.body?.cancel();
          requireCheck(
            !wrong.ok,
            "The leased key gateway accepted a sibling decision.",
          );
          for (const [bearer, input] of [
            [accessToken, binding],
            [serviceKey, { ...binding, p_verified_claims: claims }],
          ] as const) {
            const denied = await request(
              "/rest/v1/rpc/read_agent_decision_lineage",
              bearer,
              input,
            );
            requireCheck(
              !denied.ok,
              "The decision gateway accepted mixed authority.",
            );
            await denied.body?.cancel();
          }
        }
        const response = await request(
          "/rest/v1/rpc/settle_agent_decision_job",
          serviceKey,
          { ...binding, p_outcome: expected },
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
          "The decision rollback acknowledgement was ambiguous.",
        );
      } else {
        const guard = remaining ? first : second;
        const settle = guard.decisionJob(
          job,
          deadline,
          async (owner) => {
            const lineage = await guard.decisionLineage(owner, owner.signal);
            const expectedStatus = isRoot ? "edited" : "rejected";
            const evidenceVersion = versions[isRoot ? 0 : 1];
            const grantTime = Date.parse(lineage.membership_updated_at);
            requireCheck(
              lineage.decision.decision_id === job.decision_id &&
                lineage.decision.action_id === actionId &&
                lineage.decision.status === expectedStatus &&
                lineage.root.action_id === rootId &&
                lineage.root.request_id === requestId &&
                lineage.root.evidence_document_version_id === versions[0] &&
                lineage.evidence_document_version_id === evidenceVersion &&
                lineage.has_remaining_decision_work === remaining &&
                lineage.actor_id === userId &&
                lineage.membership_id === membershipId &&
                grantTime === Date.parse(membershipUpdatedAt),
              "The worker returned the wrong fictional decision lineage.",
            );
            if (remaining) {
              let dispatched = false;
              const contender = second.decisionJob(
                sibling,
                owner.signal,
                async () => {
                  dispatched = true;
                },
                () => undefined,
              );
              const denied = await contender.then(() => false, isUnavailable);
              requireCheck(
                denied && !dispatched,
                "The sibling acquired an invocation before settlement.",
              );
            }
            const journal = guard.jobJournal(owner);
            const payloadId = randomUUID();
            const envelope = {
              formatVersion: 1,
              nonce: randomBytes(12).toString("base64url"),
              ciphertext: "AA",
              tag: "AAAAAAAAAAAAAAAAAAAAAA",
            } as const;
            await journal(
              {
                operation: "append",
                args: {
                  p_sequence: index + 1,
                  p_payload_id: payloadId,
                  p_purpose: "output",
                  p_envelope: envelope,
                },
              },
              owner.signal,
            );
            const { rows } = await journal(
              {
                operation: "read",
                args: { p_after_sequence: index, p_limit: 1 },
              },
              owner.signal,
            );
            requireCheck(
              rows.length === 1 &&
                firstRow(rows)?.payload_id === payloadId &&
                isDeepStrictEqual(firstRow(rows)?.envelope, envelope),
              "The decision journal did not confirm the seeded result.",
            );
            if (mode === "stale") {
              // Commit sibling cancellation between read and settlement.
              await query(
                `update opencharter_private.agent_jobs
                  set status = 'cancelled', terminal_code = 'authority_revoked',
                    lease_expires_at = null, lease_digest = null, finished_at = clock_timestamp()
                  where company_id = '${companyId}' and run_id = '${runId}'
                    and id = '${siblingId}' and status = 'leased';`,
                deadline,
              );
            }
            return lineage;
          },
          (lineage) => lineage,
        );
        if (mode === "stale") {
          const unavailable = await settle.then(() => false, isUnavailable);
          const committed = await state({ runId });
          const current = committed.jobs.find(({ id }) => id === job.job_id);
          const cancelled = committed.jobs.find(({ id }) => id === siblingId);
          requireCheck(
            unavailable &&
              committed.run?.status === "running" &&
              committed.slot?.jobId === job.job_id &&
              current?.status === "leased" &&
              cancelled?.status === "cancelled",
            "Stale decision settlement changed the current owner or job.",
          );
          return;
        }
        requireCheck(
          (await settle).settlement === expected,
          "The decision guard selected the wrong settlement.",
        );
      }
      const committed = await state({ runId });
      const done = committed.jobs.find((item) => item.id === job.job_id);
      const pending = committed.jobs.find(({ id }) => id === siblingId);
      requireCheck(
        committed.run?.status === (remaining ? "running" : "succeeded") &&
          committed.slot === null &&
          done?.status === "succeeded" &&
          done.finished &&
          !done.hasLease &&
          pending?.status === (remaining ? "leased" : "succeeded"),
        "Decision settlement committed an unexpected run, job or slot.",
      );
    }
  }

  await decisionGateway("worker");
  await decisionGateway("root-first");
  await decisionGateway("replacement-first");
  await decisionGateway("rollback");
  await decisionGateway("stale");
}
