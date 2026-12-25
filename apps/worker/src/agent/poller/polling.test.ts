import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { expect, it, vi } from "vitest";
import { pollAgentJob, runAgentPolling } from "./polling.ts";
import type { AgentJobClaim } from "./rpc.ts";

const companyId = randomUUID();
const jobId = randomUUID();
const runId = randomUUID();

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function claim(kind: AgentJobClaim["kind"], attempt = 1): AgentJobClaim {
  return {
    company_id: companyId,
    job_id: jobId,
    run_id: runId,
    lease_token: randomUUID(),
    lease_expires_at: new Date(Date.now() + 60_000)
      .toISOString()
      .replace(/Z$/u, "123+00:00"),
    attempt,
    kind,
    decision_id: kind === "action_resume" ? randomUUID() : null,
  };
}

function fixture(receipt: unknown) {
  const queue = {
    claim: vi.fn<Parameters<typeof pollAgentJob>[0]["queue"]["claim"]>(
      async () => receipt,
    ),
    finish: vi
      .fn<Parameters<typeof pollAgentJob>[0]["queue"]["finish"]>()
      .mockResolvedValue("queued"),
  };
  const sweep = vi
    .fn<Parameters<typeof pollAgentJob>[0]["sweep"]>()
    .mockResolvedValue(undefined);
  const decision = vi
    .fn<Parameters<typeof pollAgentJob>[0]["decision"]>()
    .mockResolvedValue({ settlement: "succeeded" });
  const poller = { companyId, queue, sweep, decision };
  const stop = new AbortController();
  return {
    poller,
    stop,
    poll: () => pollAgentJob(poller, stop.signal),
    queue,
    sweep,
    decision,
  };
}

it.each(["record_integrity_sweep", "compliance_sweep"] as const)(
  "passes the exact %s claim to its runner without another settlement",
  async (kind) => {
    const receipt = claim(kind);
    const f = fixture(receipt);
    await expect(f.poll()).resolves.toBe("completed");
    expect(isDeepStrictEqual(f.sweep.mock.calls[0]?.[0], receipt)).toBe(true);
    expect(f.decision).not.toHaveBeenCalled();
    expect(f.queue.finish).not.toHaveBeenCalled();
  },
);

it.each(["released", "intermediate", "succeeded"] as const)(
  "handles %s decision settlement",
  async (settlement) => {
    const receipt = claim("action_resume");
    const f = fixture(receipt);
    f.decision.mockResolvedValue({ settlement });
    const released = settlement === "released";
    await expect(f.poll()).resolves.toBe(
      released ? "retry_queued" : "completed",
    );
    expect(f.queue.finish).toHaveBeenCalledTimes(released ? 1 : 0);
    if (released) expect(f.queue.finish.mock.calls[0]?.[1]).toBe("retry");
    expect(f.sweep).not.toHaveBeenCalled();
  },
);

it("uses the queue's fourth-attempt terminal retry outcome", async () => {
  const f = fixture(claim("action_resume", 4));
  f.decision.mockResolvedValue({ settlement: "released" });
  f.queue.finish.mockResolvedValue("failed");
  await expect(f.poll()).resolves.toBe("job_failed");
  expect(f.queue.finish.mock.calls[0]?.[1]).toBe("retry");
});

it("denies interactive jobs without a live user session", async () => {
  const f = fixture(claim("interactive"));
  f.queue.finish.mockResolvedValue("failed");
  await expect(f.poll()).resolves.toBe("job_failed");
  expect(f.queue.finish.mock.calls[0]?.[1]).toBe("fail");
  expect(f.sweep).not.toHaveBeenCalled();
  expect(f.decision).not.toHaveBeenCalled();
});

it("stops for a malformed, foreign or unavailable claim", async () => {
  const receipt = claim("compliance_sweep");
  const f = fixture(receipt);
  f.queue.claim.mockResolvedValueOnce({ ...receipt, attempt: 5 });
  await expect(f.poll()).resolves.toBe("invalid_claim");
  f.queue.claim.mockResolvedValueOnce({
    ...receipt,
    company_id: randomUUID(),
  });
  await expect(f.poll()).resolves.toBe("invalid_claim");
  f.queue.claim.mockRejectedValueOnce(new Error("Synthetic RPC failure"));
  await expect(f.poll()).resolves.toBe("claim_unavailable");
  expect(f.sweep).not.toHaveBeenCalled();
  expect(f.queue.finish).not.toHaveBeenCalled();
});

it("charges claim transit to the monotonic lease budget", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const receipt = claim("compliance_sweep");
    const f = fixture(null);
    const delayed = deferred<AgentJobClaim>();
    f.queue.claim.mockReturnValueOnce(delayed.promise);
    const result = f.poll();
    vi.advanceTimersByTime(120_000);
    delayed.resolve(receipt);
    await expect(result).resolves.toBe("cancelled");
    expect(f.sweep).not.toHaveBeenCalled();
    expect(f.queue.finish).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("lets competing pollers recover only through a fresh database lease", async () => {
  const f = fixture(null);
  const first = claim("action_resume");
  const recovered = { ...first, attempt: 2, lease_token: randomUUID() };
  const interrupted = deferred<never>();
  f.queue.claim.mockResolvedValueOnce(first);
  f.decision.mockReturnValueOnce(interrupted.promise);
  const original = f.poll();

  await expect(f.poll()).resolves.toBe("idle");
  interrupted.reject(new Error("Synthetic interruption"));
  await expect(original).resolves.toBe("job_unconfirmed");
  await expect(f.poll()).resolves.toBe("idle");

  f.queue.claim.mockResolvedValueOnce(recovered);
  await expect(f.poll()).resolves.toBe("completed");
  const attempts = f.decision.mock.calls.map(
    ([job]) => (job as AgentJobClaim).attempt,
  );
  expect(attempts).toEqual([1, 2]);
  expect(f.queue.finish).not.toHaveBeenCalled();
});

it("leaves work for expiry when authority changes after a release", async () => {
  const f = fixture(claim("action_resume"));
  f.decision.mockResolvedValue({ settlement: "released" });
  f.queue.finish.mockRejectedValue(new Error("Synthetic authority change"));
  await expect(f.poll()).resolves.toBe("settlement_unconfirmed");
  expect(f.queue.finish).toHaveBeenCalledTimes(1);
});

it("cancels active work and drains the runner before shutdown resolves", async () => {
  const f = fixture(claim("record_integrity_sweep"));
  const entered = deferred<AbortSignal>();
  const drained = deferred<void>();
  f.sweep.mockImplementation(async (_receipt, signal) => {
    entered.resolve(signal);
    await drained.promise;
  });
  const stopped = vi.fn();
  const running = runAgentPolling(f.poller, f.stop.signal).then(stopped);
  const signal = await entered.promise;
  f.stop.abort();
  expect(signal.aborted).toBe(true);
  expect(stopped).not.toHaveBeenCalled();
  drained.resolve();
  await running;
  expect(stopped).toHaveBeenCalledOnce();
  expect(f.queue.claim).toHaveBeenCalledOnce();
  expect(f.queue.finish).not.toHaveBeenCalled();
});
