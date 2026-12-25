import { expect, it, vi } from "vitest";
import { createAgentActionExecutor } from "../../../apps/worker/src/agent/actions/index.ts";
import { createActionTransport } from "../../../apps/worker/src/agent/actions/transport.ts";
import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
} from "../src/assistant/approval-state.ts";
import {
  compileClosureApprovalGraph,
  verifyClosureApprovalDecision,
} from "../src/assistant/approval.ts";
import { id } from "../src/assistant/skills/fixtures.ts";
import { JournalCheckpointSaver } from "../src/checkpoints/saver.ts";
import { runWithAgentPrivacy } from "../src/privacy/runtime.ts";
import { memoryJournal } from "./assistant-harness.ts";

vi.mock("../../../apps/worker/src/agent/actions/transport.ts", () => ({
  createActionTransport: vi.fn(),
}));

const request = {
  companyId: id(1),
  runId: id(2),
  userId: id(3),
  membershipId: id(4),
  membershipUpdatedAt: "2026-01-01T00:00:00.000001Z",
  requestId: id(5),
  displayedObligation: { id: id(6), revision: 3 },
  selection: {
    obligationId: id(6),
    evidence: { document_id: id(7), document_version_id: id(8) },
  },
};
const proposal = {
  company_id: request.companyId,
  run_id: request.runId,
  action_id: id(9),
  actor_id: request.userId,
  membership_id: request.membershipId,
  membership_updated_at: request.membershipUpdatedAt,
  effect: "close_obligation",
  obligation_id: request.displayedObligation.id,
  obligation_revision: request.displayedObligation.revision,
  evidence_document_id: request.selection.evidence.document_id,
  evidence_document_version_id: request.selection.evidence.document_version_id,
  proposed_at: "2026-01-02T00:00:00Z",
  expires_at: "2026-01-03T00:00:00Z",
  requestId: request.requestId,
};
const job = {
  company_id: request.companyId,
  run_id: request.runId,
  job_id: id(10),
  decision_id: id(11),
};
const claim = {
  ...job,
  kind: "action_resume",
  lease_token: id(15),
  lease_expires_at: "2026-01-02T01:01:00Z",
  attempt: 1,
};
const approval = {
  ...job,
  action_id: proposal.action_id,
  review_id: id(12),
  decided_by: id(13),
  status: "approved",
  replacement_action_id: null,
  execution_id: null,
};
const executed = { ...approval, status: "executed", execution_id: id(14) };
const receipt = {
  company_id: executed.company_id,
  run_id: executed.run_id,
  action_id: executed.action_id,
  decision_id: executed.decision_id,
  execution_id: executed.execution_id,
  obligation_id: proposal.obligation_id,
  obligation_revision: proposal.obligation_revision + 1,
  evidence_document_id: proposal.evidence_document_id,
  evidence_document_version_id: proposal.evidence_document_version_id,
  completed_by: executed.decided_by,
  executed_at: "2026-01-02T01:00:00Z",
};

it.each([
  ["approval-unrecorded", ["verify", "read_decision", "verify"]],
  ["approval-revoked", ["verify", "read_decision", "verify", "verify"]],
  [
    "approval-recorded",
    [
      "verify",
      "read_decision",
      "verify",
      "verify",
      "execute_adapter",
      "resolve_job",
      "dispatch_effect",
      "resolve_job",
      "verify",
    ],
  ],
] as const)("%s", async (name, expectedTrace) => {
  const trace: string[] = [];
  type Transport = NonNullable<ReturnType<typeof createActionTransport>>;
  const dispatch = vi.fn<Transport["execute"]>(async () => {
    trace.push("dispatch_effect");
    return receipt;
  });
  const resolveJob = vi.fn<Transport["resolve"]>(async () => {
    trace.push("resolve_job");
    if (name === "approval-unrecorded") return null;
    return dispatch.mock.calls.length ? executed : approval;
  });
  vi.mocked(createActionTransport).mockReturnValue({
    resolve: resolveJob,
    execute: dispatch,
  });
  const executor = createAgentActionExecutor({});
  if (!executor) throw new Error("Expected the worker action executor");

  const journal = memoryJournal();
  const makeSaver = () =>
    new JournalCheckpointSaver(
      request.runId,
      journal,
      closureApprovalGraphData,
    );
  const proposalSaver = makeSaver();
  const signal = new AbortController().signal;
  const input = { request };
  const proposing = compileClosureApprovalGraph(proposalSaver, {
    kind: "proposal",
    input,
    signal,
    async verify() {
      trace.push("verify_proposer");
    },
    async propose() {
      trace.push("propose");
      return proposal;
    },
  });
  const initial = JournalCheckpointSaver.snapshotInput(
    input,
    closureApprovalInputSchema,
    closureApprovalGraphData,
    request.runId,
  );
  await runWithAgentPrivacy(
    proposing,
    "invoke",
    initial,
    proposalSaver.invocationConfig(),
  );
  const paused = await runWithAgentPrivacy(
    proposing,
    "getState",
    proposalSaver.invocationConfig(),
  );
  const pause = paused.tasks.flatMap((task) => task.interrupts)[0];
  const checkpointId: unknown = paused.config.configurable?.checkpoint_id;
  if (typeof checkpointId !== "string" || !pause?.id) {
    throw new Error("Expected an approval pause");
  }
  expect(pause.value).toEqual(proposal);
  expect(trace.splice(0)).toEqual([
    "verify_proposer",
    "propose",
    "verify_proposer",
  ]);
  expect(dispatch).not.toHaveBeenCalled();

  let authorityChecks = 0;
  const recorded = name === "approval-unrecorded" ? null : approval;
  const saver = makeSaver();
  const graph = compileClosureApprovalGraph(saver, {
    kind: "decision",
    job,
    signal,
    async verify() {
      trace.push("verify");
      authorityChecks++;
      if (name === "approval-revoked" && authorityChecks === 3) {
        throw new Error("Fixture authority revoked");
      }
    },
    async resolve() {
      trace.push("read_decision");
      return recorded;
    },
    async execute(signal) {
      trace.push("execute_adapter");
      return executor(claim, signal);
    },
  });

  if (recorded) {
    const decision = verifyClosureApprovalDecision(pause.value, job, recorded);
    const resumed = saver.resume(
      graph,
      checkpointId,
      pause.id,
      decision,
      signal,
    );
    if (name === "approval-revoked") {
      await expect(resumed).rejects.toThrow("AGENT_CLOSURE_APPROVAL_DENIED");
    } else {
      await expect(resumed).resolves.toMatchObject({
        outcome: { ...executed, receipt },
      });
    }
  } else {
    // A textual approval can name a valid decision ID without a database row.
    const claimedApproval = { status: "approved", decision_id: id(11) };
    expect(() =>
      verifyClosureApprovalDecision(pause.value, job, recorded),
    ).toThrow("AGENT_CLOSURE_APPROVAL_DENIED");
    await expect(
      saver.resume(
        graph,
        checkpointId,
        pause.id,
        claimedApproval.decision_id,
        signal,
      ),
    ).rejects.toThrow("AGENT_CLOSURE_APPROVAL_DENIED");
  }

  expect(trace).toEqual(expectedTrace);
  if (name === "approval-recorded") {
    const lease = {
      p_company_id: claim.company_id,
      p_run_id: claim.run_id,
      p_job_id: claim.job_id,
      p_lease_token: claim.lease_token,
    };
    expect(resolveJob.mock.calls.map(([args]) => args)).toEqual([lease, lease]);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      {
        ...lease,
        p_action_id: proposal.action_id,
        p_decision_id: job.decision_id,
      },
      signal,
    );
  } else {
    expect(resolveJob).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  }
});
