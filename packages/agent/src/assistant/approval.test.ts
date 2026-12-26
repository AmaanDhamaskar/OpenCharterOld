import { encodeAgentRequest, type AgentWireRequest } from "@opencharter/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordV1 } from "../checkpoints/format.ts";
import {
  type CheckpointJournal,
  JournalCheckpointSaver,
} from "../checkpoints/saver.ts";
import { runWithAgentPrivacy } from "../privacy/runtime.ts";
import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
} from "./approval-state.ts";
import {
  compileClosureApprovalGraph,
  verifyClosureApprovalDecision,
  type ClosureApprovalContext,
} from "./approval.ts";
import { projectInteractiveAgentHistory } from "./history.ts";

const id = (number: number) =>
  `75325732-02e0-48c7-a7c9-${String(number).padStart(12, "0")}`;
const grantAt = "2026-01-01T00:00:00.000001Z";
const input = {
  request: {
    companyId: id(1),
    runId: id(2),
    userId: id(3),
    membershipId: id(4),
    membershipUpdatedAt: grantAt,
    requestId: id(5),
    displayedObligation: { id: id(6), revision: 3 },
    selection: {
      obligationId: id(6),
      evidence: { document_id: id(7), document_version_id: id(8) },
    },
  },
};
const proposal = {
  company_id: id(1),
  run_id: id(2),
  action_id: id(9),
  actor_id: id(3),
  membership_id: id(4),
  membership_updated_at: "2026-01-01T00:00:00.000001+00:00",
  effect: "close_obligation",
  obligation_id: id(6),
  obligation_revision: 3,
  evidence_document_id: id(7),
  evidence_document_version_id: id(8),
  proposed_at: "2026-01-02T00:00:00Z",
  expires_at: "2026-01-03T00:00:00Z",
  requestId: id(5),
};
const job = {
  company_id: id(1),
  run_id: id(2),
  job_id: id(10),
  decision_id: id(11),
};
const approval = {
  ...job,
  action_id: id(9),
  review_id: id(12),
  decided_by: id(13),
  status: "approved",
  replacement_action_id: null,
  execution_id: null,
};
const executed = { ...approval, status: "executed", execution_id: id(14) };
const receipt = {
  company_id: id(1),
  run_id: id(2),
  action_id: id(9),
  decision_id: id(11),
  execution_id: id(14),
  obligation_id: id(6),
  obligation_revision: 4,
  evidence_document_id: id(7),
  evidence_document_version_id: id(8),
  completed_by: id(13),
  executed_at: "2026-01-02T01:00:00Z",
};
const secret = "synthetic-credential-marker";

function project(records: readonly string[]) {
  const request: AgentWireRequest = {
    version: 1,
    binding: {
      runId: input.request.runId,
      requestId: input.request.requestId,
      run: {
        kind: "interactive",
        task: "compliance_close",
        workspace: "compliance",
        companyId: input.request.companyId,
        userId: input.request.userId,
        membershipId: input.request.membershipId,
        membershipUpdatedAt: input.request.membershipUpdatedAt,
      },
    },
    command: {
      task: "compliance_close",
      obligationId: input.request.displayedObligation.id,
      obligationRevision: input.request.displayedObligation.revision,
      evidence: input.request.selection.evidence,
    },
  };
  const requestBytes = encodeAgentRequest(request);
  if (!requestBytes) throw new Error("Expected a registered closure");
  return projectInteractiveAgentHistory({
    requestBytes,
    binding: request.binding,
    originalSessionId: id(30),
    signal: new AbortController().signal,
    snapshot: {
      revision: records.length,
      checkpoints: records.map((payload, index) => ({
        sequence: index + 1,
        payload,
      })),
    },
  });
}

function fixture() {
  const records: string[] = [];
  const effects = vi.fn();
  const proposals = vi.fn();
  const control = {
    allowed: true,
    loss: "",
    resolution: approval as unknown,
  };
  const journal: CheckpointJournal = {
    async read() {
      if (!control.allowed) throw new Error(secret);
      return { revision: records.length, records: [...records] };
    },
    async append(revision, payload) {
      if (!control.allowed || revision !== records.length) {
        throw new Error(secret);
      }
      records.push(payload);
    },
  };
  const verify = vi.fn(async () => {
    if (!control.allowed) throw new Error(secret);
  });
  const propose = vi.fn(async () => {
    if (!proposals.mock.calls.length) proposals();
    if (control.loss === "proposal") throw new Error(secret);
    return proposal;
  });
  const resolve = vi.fn(async () => control.resolution);
  const execute = vi.fn(async (): Promise<unknown> => {
    if (!effects.mock.calls.length) effects();
    control.resolution = executed;
    if (control.loss === "execution") throw new Error(secret);
    return { ...executed, receipt };
  });

  function compile(
    phase: ClosureApprovalContext["kind"],
    expectedJob = job,
    signal = new AbortController().signal,
  ) {
    const saver = new JournalCheckpointSaver(
      input.request.runId,
      journal,
      closureApprovalGraphData,
    );
    const context: ClosureApprovalContext =
      phase === "proposal"
        ? { kind: phase, input, signal, verify, propose }
        : { kind: phase, job: expectedJob, signal, verify, resolve, execute };
    const graph = compileClosureApprovalGraph(saver, context);
    const config = saver.invocationConfig();
    return { saver, graph, config };
  }

  function start(request: typeof input = input) {
    const { graph, config } = compile("proposal");
    const initial = JournalCheckpointSaver.snapshotInput(
      request,
      closureApprovalInputSchema,
      closureApprovalGraphData,
      input.request.runId,
    );
    return runWithAgentPrivacy(graph, "invoke", initial, {
      ...config,
      configurable: { ...config.configurable, accessToken: secret },
    });
  }

  async function resume(expectedJob = job, signal?: AbortSignal) {
    const { graph, saver, config } = compile("decision", expectedJob, signal);
    const snapshot = await runWithAgentPrivacy(graph, "getState", config);
    const pause = snapshot.tasks.flatMap((task) => task.interrupts)[0];
    const checkpointId: unknown = snapshot.config.configurable?.checkpoint_id;
    if (typeof checkpointId !== "string" || !pause?.id) {
      throw new Error("No current pause");
    }
    await verify();
    const answer = verifyClosureApprovalDecision(
      pause.value,
      expectedJob,
      await resolve(),
    );
    await verify();
    return saver.resume(graph, checkpointId, pause.id, answer, signal);
  }

  return {
    records,
    effects,
    proposals,
    control,
    verify,
    propose,
    resolve,
    execute,
    compile,
    start,
    resume,
  };
}

describe("closure approval graph", () => {
  beforeEach(() => {
    for (const name of Object.keys(process.env)) {
      if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
        vi.stubEnv(name, undefined);
      }
    }
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    try {
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("restores the exact pause, records the outcome in order, and denies replay", async () => {
    const app = fixture();
    await expect(app.start()).resolves.toMatchObject({
      __interrupt__: [{ value: proposal }],
    });
    const { graph, config, saver } = app.compile("proposal");
    const before = [...app.records];
    await expect(project(before)).resolves.toMatchObject({
      kind: "closure",
      proposal,
      pause: { interruptId: expect.any(String), taskId: expect.any(String) },
      complete: false,
      decisionId: undefined,
      outcome: undefined,
    });
    expect(app.execute).not.toHaveBeenCalled();
    const wrongTask = before.map((payload) => {
      const record = JSON.parse(payload) as RecordV1;
      if (record.kind === "writes" && record.writes[0][0] === "__interrupt__") {
        record.taskId = "75325732-02e0-58c7-a7c9-000000000099";
      }
      return JSON.stringify(record);
    });
    await expect(project(wrongTask)).rejects.toThrow("AGENT_HISTORY_INVALID");

    const paused = await runWithAgentPrivacy(graph, "getState", config);
    const checkpointId: unknown = paused.config.configurable?.checkpoint_id;
    if (typeof checkpointId !== "string") throw new Error("Expected pause");
    await expect(
      saver.recover(graph, checkpointId, new AbortController().signal),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    const pauseRecord = before
      .map((item) => JSON.parse(item) as RecordV1)
      .find(
        (item) =>
          item.kind === "writes" && item.writes[0][0] === "__interrupt__",
      );
    if (pauseRecord?.kind !== "writes") throw new Error("Expected interrupt");
    await saver.putWrites(
      paused.config,
      pauseRecord.writes,
      pauseRecord.taskId,
      pauseRecord.path,
    );
    expect(app.records).toEqual(before);
    expect(app.propose).toHaveBeenCalledTimes(1);
    expect(app.execute).not.toHaveBeenCalled();

    const final = { ...executed, receipt };
    await expect(app.resume()).resolves.toMatchObject({ outcome: final });
    await expect(project(app.records)).resolves.toMatchObject({
      kind: "closure",
      complete: true,
      proposal,
      decisionId: job.decision_id,
      outcome: final,
    });
    const changedReceipt = app.records.map((payload) => {
      const record = JSON.parse(payload) as RecordV1;
      const outcome = {
        ...final,
        receipt: { ...receipt, evidence_document_version_id: id(99) },
      };
      if (record.kind === "writes") {
        const write = record.writes.find(([channel]) => channel === "outcome");
        if (write) write[1] = outcome;
      } else if (
        record.kind === "checkpoint" &&
        record.checkpoint.channel_values.outcome
      ) {
        record.checkpoint.channel_values.outcome = outcome;
      }
      return JSON.stringify(record);
    });
    await expect(project(changedReceipt)).rejects.toThrow(
      "AGENT_HISTORY_INVALID",
    );

    await expect(app.resume()).rejects.toThrow("No current pause");

    const records = app.records.map((item) => JSON.parse(item) as RecordV1);
    const audit = records.flatMap((item) => {
      if (item.kind === "decision") return [item.decision];
      if (item.kind !== "writes") return [];
      return item.writes
        .filter(([channel]) =>
          ["request", "proposal", "__interrupt__", "outcome"].includes(channel),
        )
        .map(([channel]) => channel);
    });
    expect(audit).toEqual([
      "request",
      "proposal",
      "__interrupt__",
      job.decision_id,
      "outcome",
    ]);
    const fresh = app.compile("decision");
    await expect(
      runWithAgentPrivacy(fresh.graph, "getState", fresh.config),
    ).resolves.toMatchObject({
      values: { ...input, proposal, outcome: final },
    });
    expect(app.effects).toHaveBeenCalledTimes(1);
    expect(app.records.join("")).not.toMatch(
      /synthetic-credential-marker|accessToken|sessionId|lease_token/u,
    );
  });

  it("recovers a committed proposal and execution after both replies are lost", async () => {
    const app = fixture();
    app.control.loss = "proposal";
    await expect(app.start()).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_UNAVAILABLE",
    );
    app.control.loss = "";
    const { graph, config, saver } = app.compile("proposal");
    const tuple = await saver.getTuple(config);
    if (!tuple) throw new Error("Expected checkpoint");
    await expect(
      saver.recover(graph, tuple.checkpoint.id, new AbortController().signal),
    ).resolves.toMatchObject({ __interrupt__: [{ value: proposal }] });
    expect(app.propose).toHaveBeenCalledTimes(2);
    expect(app.proposals).toHaveBeenCalledTimes(1);

    app.control.loss = "execution";
    await expect(app.resume()).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_UNAVAILABLE",
    );
    const count = app.records.length;
    await expect(project(app.records)).resolves.toMatchObject({
      kind: "closure",
      complete: false,
      pause: expect.any(Object),
      decisionId: job.decision_id,
      outcome: undefined,
    });
    app.control.loss = "";
    await expect(app.resume()).resolves.toMatchObject({
      outcome: { ...executed, receipt },
    });
    expect(app.records.length).toBeGreaterThan(count);
    expect(
      app.records.filter((item) => item.includes('"kind":"decision"')),
    ).toHaveLength(1);
    expect(app.execute).toHaveBeenCalledTimes(2);
    expect(app.effects).toHaveBeenCalledTimes(1);
  });

  it.each(["rejected", "edited", "expired"])(
    "records an exact %s decision without executing a closure",
    async (status) => {
      const app = fixture();
      await app.start();
      const resolution = {
        ...approval,
        status,
        replacement_action_id: status === "edited" ? id(15) : null,
      };
      app.control.resolution = resolution;
      await expect(app.resume()).resolves.toMatchObject({
        outcome: resolution,
      });
      expect(app.execute).not.toHaveBeenCalled();
    },
  );

  it("keeps an independently approved replacement from consuming the original pause", async () => {
    const app = fixture();
    await app.start();
    const replacementJob = { ...job, job_id: id(16), decision_id: id(17) };
    const before = [...app.records];
    app.control.resolution = {
      ...approval,
      ...replacementJob,
      action_id: id(15),
    };
    await expect(app.resume(replacementJob)).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_DENIED",
    );
    expect(app.records).toEqual(before);
    expect(app.execute).not.toHaveBeenCalled();

    app.control.resolution = {
      ...approval,
      status: "edited",
      replacement_action_id: id(15),
    };
    await expect(app.resume()).resolves.toMatchObject({
      outcome: app.control.resolution,
    });
  });

  it("denies a substituted selection and an inaccessible initiating grant", async () => {
    const app = fixture();
    const changed = structuredClone(input);
    changed.request.selection.evidence.document_version_id = id(18);
    await expect(app.start(changed)).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_DENIED",
    );
    expect(app.propose).not.toHaveBeenCalled();

    const revoked = fixture();
    revoked.verify.mockRejectedValueOnce(new Error(secret));
    await expect(revoked.start()).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_DENIED",
    );
    expect(revoked.propose).not.toHaveBeenCalled();
  });

  it("rechecks the scalar against the stored decision inside the resumed task", async () => {
    const app = fixture();
    await app.start();
    app.resolve
      .mockResolvedValueOnce(approval)
      .mockResolvedValueOnce({ ...approval, decision_id: id(19) });
    await expect(app.resume()).rejects.toThrow("AGENT_CLOSURE_APPROVAL_DENIED");
    expect(app.execute).not.toHaveBeenCalled();
  });

  it("denies an arbitrary scalar even when the caller bypasses the preflight verifier", async () => {
    const app = fixture();
    await app.start();
    const { graph, config, saver } = app.compile("decision");
    const snapshot = await runWithAgentPrivacy(graph, "getState", config);
    const pause = snapshot.tasks.flatMap((task) => task.interrupts)[0];
    const checkpointId: unknown = snapshot.config.configurable?.checkpoint_id;
    if (typeof checkpointId !== "string" || !pause?.id) {
      throw new Error("Expected pause");
    }
    await expect(
      saver.resume(graph, checkpointId, pause.id, id(20)),
    ).rejects.toThrow("AGENT_CLOSURE_APPROVAL_DENIED");
    expect(app.resolve).not.toHaveBeenCalled();
    expect(app.execute).not.toHaveBeenCalled();
  });

  it("keeps a stale obligation or an unverified execution result unsettled", async () => {
    const app = fixture();
    await app.start();
    app.execute
      .mockResolvedValueOnce({ status: "unavailable" })
      .mockResolvedValueOnce({
        ...executed,
        receipt: { ...receipt, obligation_revision: 5 },
      });
    await expect(app.resume()).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_UNAVAILABLE",
    );
    await expect(app.resume()).rejects.toThrow(
      "AGENT_CLOSURE_APPROVAL_UNAVAILABLE",
    );
    expect(app.records.join("")).not.toContain('"outcome"');
    expect(app.effects).not.toHaveBeenCalled();
  });

  it.each(["authority", "cancellation", "tracing"] as const)(
    "stops effect dispatch when %s changes after the decision check",
    async (change) => {
      const app = fixture();
      await app.start();
      const controller = new AbortController();
      app.resolve.mockResolvedValueOnce(approval).mockImplementationOnce(() => {
        app.verify.mockImplementationOnce(async () => {
          await Promise.resolve();
          if (change === "tracing") vi.stubEnv("LANGSMITH_TRACING", "true");
          if (change === "cancellation") controller.abort();
          if (change === "authority") throw new Error(secret);
        });
        return Promise.resolve(approval);
      });
      const error = {
        authority: /AGENT_CLOSURE_APPROVAL_DENIED/u,
        cancellation: /AGENT_CLOSURE_APPROVAL_DENIED|aborted/iu,
        tracing: /AGENT_RUNTIME_UNSAFE_ENVIRONMENT/u,
      }[change];
      await expect(app.resume(job, controller.signal)).rejects.toThrow(error);
      expect(app.execute).not.toHaveBeenCalled();
    },
  );
});
