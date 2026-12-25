import { setImmediate } from "node:timers/promises";
import { JournalCheckpointSaver } from "@opencharter/agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runAgentPolling } from "../poller/polling.ts";
import { continuationFixture } from "./fixture.ts";

const cleanups: (() => Promise<void>)[] = [];
const unavailable = "WORKER_DECISION_CONTINUATION_UNAVAILABLE";
const executeRpc = "/rest/v1/rpc/execute_agent_action_job";
const resolveRpc = "/rest/v1/rpc/resolve_agent_action_job";
const lineageRpc = "/rest/v1/rpc/read_agent_decision_lineage";

beforeEach(() => {
  for (const name of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
      vi.stubEnv(name, undefined);
    }
  }
});
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("waits for the production decision callback after prompt cancellation", async () => {
  const f = await continuationFixture(cleanups);
  const job = f.job("approved");
  const entered = deferred();
  const drained = deferred();
  const list = JournalCheckpointSaver.prototype.list;
  vi.spyOn(JournalCheckpointSaver.prototype, "list").mockImplementation(
    async function* (this: JournalCheckpointSaver, ...args) {
      entered.resolve();
      await drained.promise;
      yield* list.apply(this, args);
    },
  );
  const queue = { claim: vi.fn(async () => job.claim), finish: vi.fn() };
  const stopped = vi.fn();
  const cancelled = vi.fn();
  const running = runAgentPolling(
    {
      companyId: job.claim.company_id,
      queue,
      sweep: vi.fn(),
      decision(receipt, signal, trackCleanup) {
        const result = f.run(receipt, signal, trackCleanup);
        void result.catch(cancelled);
        return result;
      },
    },
    f.caller.signal,
  ).then(stopped);
  try {
    await Promise.race([entered.promise, running]);
    f.caller.abort();
    await setImmediate();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(stopped).not.toHaveBeenCalled();
  } finally {
    f.caller.abort();
    drained.resolve();
    await running;
  }
  expect(stopped).toHaveBeenCalledOnce();
  expect(queue.claim).toHaveBeenCalledOnce();
  expect(queue.finish).not.toHaveBeenCalled();
  expect(f.executions).toEqual([]);
  expect(f.settlements).toEqual([]);
});

it("waits for a durable pause and recovers a committed execution with a missing reply", async () => {
  const f = await continuationFixture(cleanups);
  const job = f.job("approved");
  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "released" });
  expect(f.requests).not.toContain(executeRpc);
  expect(f.settlements).toEqual([]);
  expect(f.events).toEqual([]);

  await f.pause();
  const interrupt = f.events.pop();
  if (!interrupt) throw new Error("Expected an interrupt");
  expect(f.plaintext().join("")).not.toContain('["__interrupt__",');
  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "released" });
  expect(f.requests).not.toContain(executeRpc);
  expect(f.settlements).toEqual([]);
  f.events.push(interrupt);
  f.state.dropExecutionReply = true;
  await expect(f.run(job.claim)).rejects.toThrow(unavailable);
  expect(f.executions).toEqual([f.proposal.action_id]);
  expect(f.settlements).toEqual([]);
  f.state.dropExecutionReply = false;
  f.reclaim(job);

  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "succeeded" });
  expect(f.executions).toEqual([f.proposal.action_id]);
  expect(f.settlements).toEqual([
    { jobId: job.claim.job_id, outcome: "succeeded" },
  ]);
  const plaintext = f.plaintext();
  const audit = plaintext.flatMap((payload) => {
    const record = JSON.parse(payload) as {
      kind: string;
      decision?: string;
      writes?: [string, unknown][];
    };
    if (record.kind === "decision") return [record.decision];
    return (record.writes ?? [])
      .filter(([channel]) =>
        ["request", "proposal", "__interrupt__", "outcome"].includes(channel),
      )
      .map(([channel]) => channel);
  });
  expect(audit).toEqual([
    "request",
    "proposal",
    "__interrupt__",
    job.claim.decision_id,
    "outcome",
  ]);
  const result = plaintext.join("");
  expect(result).toContain(job.decision.review_id);
  expect(result).toContain(job.decision.decided_by);
  expect(f.containsPrivateData(result)).toBe(false);
  expect(f.containsPrivateData(JSON.stringify(f.events))).toBe(false);
  expect(JSON.stringify(f.events)).not.toContain(job.claim.decision_id);
  expect(f.events.map(({ sequence }) => sequence)).toEqual(
    f.events.map((_, index) => index + 1),
  );
  expect(f.requests).not.toContain("/auth/v1/user");
  expect(f.requests).not.toContain("/rest/v1/rpc/finish_agent_job");
});

it.each(["rejected", "expired"] as const)(
  "journals an exact %s decision with no effect dispatch",
  async (status) => {
    const f = await continuationFixture(cleanups);
    await f.pause();
    const job = f.job(status);
    await expect(f.run(job.claim)).resolves.toEqual({
      settlement: "succeeded",
    });
    expect(f.requests).not.toContain(executeRpc);
    expect(f.plaintext().join("")).toContain(`"status":"${status}"`);
    expect(f.settlements).toHaveLength(1);
  },
);

it("journals expiry after resolution and before execution can commit", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const job = f.job("approved");
  f.state.expireAtExecution = true;
  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "succeeded" });
  expect(f.requests.filter((path) => path === executeRpc)).toHaveLength(1);
  expect(f.executions).toEqual([]);
  expect(f.plaintext().join("")).toContain('"status":"expired"');
});

it.each([
  { phase: "initial", read: 1 },
  { phase: "pre-dispatch", read: 4 },
])("journals expiry between the two $phase reads", async ({ read }) => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const job = f.job("approved");
  job.claim.attempt = 4;
  f.db.registerClaim(job.claim);
  f.state.expireOnLineageRead = read;

  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "succeeded" });
  expect(f.requests).not.toContain(executeRpc);
  expect(f.executions).toEqual([]);
  const outcome = f.plaintext().find((row) => row.includes('["outcome",'));
  expect(outcome).toContain('"status":"expired"');
  expect(f.settlements).toEqual([
    { jobId: job.claim.job_id, outcome: "succeeded" },
  ]);
});

it.each([
  { mismatch: "rejected decision", lineageReads: 1, resolutions: 1 },
  { mismatch: "different review", lineageReads: 1, resolutions: 1 },
  { mismatch: "approval on retry", lineageReads: 1, resolutions: 2 },
  { mismatch: "different pause on retry", lineageReads: 2, resolutions: 2 },
])(
  "denies a $mismatch during initial lineage verification",
  async ({ mismatch, lineageReads, resolutions }) => {
    const f = await continuationFixture(cleanups);
    await f.pause();
    const job = f.job("approved");
    const before = f.plaintext();

    if (mismatch === "different pause on retry") {
      f.state.expireOnLineageRead = 1;
      f.state.rootRequestId = f.proposal.action_id;
      f.state.onLineage = () => {
        f.state.rootRequestId = f.proposal.requestId;
      };
    } else {
      f.state.lineageDecision = (decision) => ({
        ...decision,
        status: mismatch === "rejected decision" ? "rejected" : "expired",
        review_id:
          mismatch === "different review"
            ? f.proposal.action_id
            : decision.review_id,
        replacement_action_id: null,
        execution_id: null,
      });
    }

    await expect(f.run(job.claim)).rejects.toThrow(unavailable);
    expect(f.requests.filter((path) => path === resolveRpc)).toHaveLength(
      resolutions,
    );
    expect(f.requests.filter((path) => path === lineageRpc)).toHaveLength(
      lineageReads,
    );
    expect(f.requests).not.toContain(executeRpc);
    expect(f.plaintext()).toEqual(before);
    expect(f.settlements).toEqual([]);
  },
);

it.each(["root first", "replacement first"])(
  "keeps an independently approved replacement separate when claimed %s",
  async (order) => {
    const f = await continuationFixture(cleanups);
    await f.pause();
    const root = f.job("edited");
    const rootFirst = order === "root first";
    if (rootFirst) {
      f.state.awaitingReplacement = true;
      await expect(f.run(root.claim)).resolves.toEqual({
        settlement: "intermediate",
      });
      expect(f.executions).toEqual([]);
      f.state.awaitingReplacement = false;
    }
    const replacement = f.job("approved", true);
    const before = f.events.length;
    await expect(f.run(replacement.claim)).resolves.toEqual({
      settlement: rootFirst ? "succeeded" : "intermediate",
    });
    expect(f.events.slice(before).map(({ purpose }) => purpose)).toEqual([
      "output",
    ]);
    if (!rootFirst) {
      expect(f.plaintext().join("")).not.toContain('"kind":"decision"');
      await expect(f.run(root.claim)).resolves.toEqual({
        settlement: "succeeded",
      });
    }
    expect(f.executions).toEqual([f.replacementActionId]);
    const rows = f.plaintext();
    const decisions = rows.filter((row) => row.includes('"kind":"decision"'));
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toContain(root.claim.decision_id);
    expect(decisions[0]).not.toContain(replacement.claim.decision_id);
    expect(f.plaintext()[before]).toContain(replacement.claim.decision_id);
    expect(f.settlements).toEqual([
      {
        jobId: (rootFirst ? root : replacement).claim.job_id,
        outcome: "intermediate",
      },
      {
        jobId: (rootFirst ? replacement : root).claim.job_id,
        outcome: "succeeded",
      },
    ]);
    expect(f.requests).not.toContain("/rest/v1/rpc/finish_agent_job");
  },
);

it("rejects a foreign job and a lineage that disagrees with authenticated history", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const job = f.job("approved");
  const before = f.events.length;
  await expect(
    f.run({ ...job.claim, job_id: f.proposal.action_id }),
  ).rejects.toThrow(unavailable);
  f.state.rootRequestId = f.proposal.action_id;
  await expect(f.run(job.claim)).rejects.toThrow(unavailable);
  expect(f.events).toHaveLength(before);
  expect(f.requests).not.toContain(executeRpc);
  expect(f.settlements).toEqual([]);
});

it("rejects an authenticated interrupt for the wrong task", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const replacement = f.job("approved", true);
  const index = f
    .plaintext()
    .findIndex((row) => row.includes('["__interrupt__",'));
  f.rewriteCheckpoint(index, (record) => {
    if (record.kind !== "writes") throw new Error("Expected an interrupt");
    record.taskId = "1c2b3a49-8b5c-5d3d-b3ea-aa4f0c389113";
  });
  const before = f.plaintext();

  await expect(f.run(replacement.claim)).rejects.toThrow(unavailable);
  expect(f.plaintext()).toEqual(before);
  expect(f.requests).not.toContain(executeRpc);
  expect(f.settlements).toEqual([]);
});

it("rejects an authenticated checkpoint with work scheduled", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const root = f.job("edited");
  f.state.awaitingReplacement = true;
  await expect(f.run(root.claim)).resolves.toEqual({
    settlement: "intermediate",
  });
  f.state.awaitingReplacement = false;
  const replacement = f.job("approved", true);
  f.rewriteCheckpoint(f.events.length - 1, (record) => {
    if (record.kind !== "checkpoint") throw new Error("Expected a checkpoint");
    const { channel_values, channel_versions } = record.checkpoint;
    const trigger = "branch:to:approval";
    channel_values[trigger] = "approval";
    channel_versions[trigger] = (channel_versions[trigger] ?? 0) + 1;
  });
  const before = f.plaintext();

  await expect(f.run(replacement.claim)).rejects.toThrow(unavailable);
  expect(f.plaintext()).toEqual(before);
  expect(f.requests).not.toContain(executeRpc);
  expect(f.settlements).toEqual([
    { jobId: root.claim.job_id, outcome: "intermediate" },
  ]);
});

it.each(["cancellation", "lease loss", "revocation"])(
  "stops between resolution and execution on %s",
  async (failure) => {
    const f = await continuationFixture(cleanups);
    await f.pause();
    const job = f.job("approved");
    f.state.onLineage = () => {
      if (f.state.lineageReads !== 3) return;
      if (failure === "cancellation") f.caller.abort();
      if (failure === "revocation") f.db.state.revoked = true;
      if (failure === "lease loss") {
        f.db.state.now = () => Date.parse(job.claim.lease_expires_at) + 1;
      }
    };
    await expect(f.run(job.claim)).rejects.toThrow(unavailable);
    expect(f.state.lineageReads).toBe(3);
    expect(f.requests).not.toContain(executeRpc);
    expect(f.settlements).toEqual([]);
    expect(f.plaintext().join("")).not.toContain('["outcome",');
  },
);

it("reapplies a durable task write after losing the lease before final checkpoint", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const job = f.job("approved");
  f.state.loseAfterApprovalWrite = true;
  await expect(f.run(job.claim)).rejects.toThrow(unavailable);
  expect(f.executions).toEqual([f.proposal.action_id]);
  expect(f.settlements).toEqual([]);
  const partial = f.plaintext();
  expect(partial.at(-1)).toContain('["outcome",');
  f.reclaim(job);
  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "succeeded" });
  expect(f.plaintext().slice(0, partial.length)).toEqual(partial);
  expect(f.executions).toEqual([f.proposal.action_id]);
});

it("recovers a completed graph when settlement rejects a stale outcome", async () => {
  const f = await continuationFixture(cleanups);
  await f.pause();
  const job = f.job("approved");
  f.state.refuseSettlement = true;
  await expect(f.run(job.claim)).rejects.toThrow(unavailable);
  expect(f.executions).toEqual([f.proposal.action_id]);
  const durable = f.plaintext();

  f.state.refuseSettlement = false;
  // T108 leaves a possibly settled owner alone. Wait for its synthetic expiry.
  f.db.state.now = () => Date.parse(job.claim.lease_expires_at) + 1;
  f.reclaim(job);
  await expect(f.run(job.claim)).resolves.toEqual({ settlement: "succeeded" });
  expect(f.plaintext()).toEqual(durable);
  expect(f.executions).toEqual([f.proposal.action_id]);
});
