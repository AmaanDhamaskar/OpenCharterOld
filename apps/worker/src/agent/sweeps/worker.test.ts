import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { JournalCheckpointSaver } from "@opencharter/agent";
import { afterEach, expect, it, vi } from "vitest";
import {
  instrument,
  offTargetInstrument,
  offTargetRowId,
  protectedInstrument,
  protectedRowId,
  rowId,
  scope,
  secondRowId,
  targetBatch,
} from "../../../../../packages/agent/src/sweeps/integrity/integrity.fixture.ts";
import type { EquitySweepItem } from "../invocations/sweep-facts-schema.ts";
import { pollAgentJob } from "../poller/polling.ts";
import { complianceFacts, decisionIds, id } from "./detector-inputs.fixture.ts";
import { sweepWorkerFixture } from "./worker.fixture.ts";

const rejected =
  /AGENT_INVOCATION_UNAVAILABLE|SWEEP_GRAPH_(?:DENIED|UNAVAILABLE)/u;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function equityItems(): EquitySweepItem[] {
  const { objects, postedEvidence } = targetBatch().ledger.snapshot;
  return objects.map((row, index) => {
    const evidence = postedEvidence[index - 2];
    const protectedSource = row.id === protectedRowId;
    return {
      row: { ...row, source: "native" },
      transaction: evidence
        ? {
            selected: row.id !== offTargetRowId,
            consent_linked: row.id === secondRowId,
            instrument_status: protectedSource ? "unavailable" : "current",
            suppress_instrument_finding: protectedSource,
            instrument: protectedSource
              ? null
              : row.id === secondRowId
                ? { document_id: id(60), document_version_id: id(61) }
                : evidence.instrument,
            review_available: row.id === rowId,
          }
        : null,
    };
  });
}

async function fixture(workspace: "equity" | "compliance" = "compliance") {
  const f = await sweepWorkerFixture(
    workspace,
    { scope, instrument },
    workspace === "equity" ? equityItems() : [],
  );
  cleanups.push(f.close);
  return f;
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function polling(f: Awaited<ReturnType<typeof fixture>>, sweep = f.run) {
  const queue = {
    claim: vi.fn(async () => f.claim),
    finish: vi.fn(),
  };
  const controller = new AbortController();
  const poll = () =>
    pollAgentJob(
      {
        companyId: f.claim.company_id,
        queue,
        sweep,
        decision: vi.fn(),
      },
      controller.signal,
    );
  return { poll, queue, controller };
}

it.each([-180_000, 180_000])(
  "honors database lease time when the worker clock is skewed by %i ms",
  async (skew) => {
    const f = await fixture();
    const now = Date.now();
    f.db.state.now = () => now;
    vi.spyOn(Date, "now").mockReturnValue(now + skew);
    const { poll, queue } = polling(f);
    await expect(poll()).resolves.toBe("completed");
    expect(f.db.state.claimChecks).toHaveLength(1);
    expect(f.db.state.terminal).toBe("succeeded");
    expect(queue.finish).not.toHaveBeenCalled();
  },
);

it("leaves an expired lease for database recovery", async () => {
  const f = await fixture();
  f.db.state.now = () => Date.parse(f.claim.lease_expires_at) + 1;
  const { poll, queue } = polling(f);
  await expect(poll()).resolves.toBe("job_unconfirmed");
  expect(f.db.state.claimChecks).toHaveLength(1);
  expect(f.db.state.calls).toHaveLength(0);
  expect(f.facts).toHaveLength(0);
  expect(queue.finish).not.toHaveBeenCalled();
});

it("drains the production sweep callback after its invocation expires", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  const f = await fixture();
  f.db.state.durationMs = 1_000;
  const entered = deferred();
  const drained = deferred();
  vi.spyOn(JournalCheckpointSaver.prototype, "getTuple").mockImplementation(
    async () => {
      entered.resolve();
      await drained.promise;
      return undefined;
    },
  );
  const cancelled = vi.fn();
  const { poll, queue, controller } = polling(f, (...args) => {
    const result = f.run(...args);
    void result.catch(cancelled);
    return result;
  });
  const result = poll();
  const finished = vi.fn();
  void result.then(finished);
  try {
    await Promise.race([entered.promise, result]);
    expect(finished).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    await setImmediate();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
  } finally {
    controller.abort();
    drained.resolve();
    await result;
  }
  expect(finished).toHaveBeenCalledWith("job_unconfirmed");
  expect(queue.finish).not.toHaveBeenCalled();
  expect(f.db.state.terminal).toBeUndefined();
});

it("files and confirms a selected Equity mismatch from authenticated review pages", async () => {
  const f = await fixture("equity");
  const result = await f.run();
  const mismatch = f.calls.filter(
    ({ fact }) => fact.kind === "instrument_term_mismatch",
  );
  expect(mismatch.length).toBeGreaterThan(0);
  for (const { fact } of mismatch) {
    expect(fact).toMatchObject({
      source_id: rowId,
      ledger_revision: "3",
      term_field: "amount",
      review_decision_ids: decisionIds,
      fact_version: [
        "1",
        3,
        instrument.document_id,
        instrument.document_version_id,
        null,
        [decisionIds[0]],
      ],
    });
  }
  expect(f.reviews.slice(0, 4)).toEqual([
    "status",
    "text",
    "suggestions",
    "decisions",
  ]);
  const protectedKinds = f.calls
    .filter(({ fact }) => fact.source_id === protectedRowId)
    .map(({ fact }) => fact.kind);
  expect([...new Set(protectedKinds)]).toEqual(["corporate_consent_missing"]);
  expect(f.calls.some(({ fact }) => fact.source_id === offTargetRowId)).toBe(
    false,
  );
  const wire = JSON.stringify({ calls: f.calls, result });
  for (const value of [
    ...f.sensitive,
    protectedInstrument.document_id,
    offTargetInstrument.document_id,
    "9,007,199,254,740,993.0600",
    "Valuation Cap",
    "wrapped_key",
  ]) {
    expect(wire.includes(value)).toBe(false);
  }
  expect(result.filings.length).toBe(f.filings.size);
  expect(f.db.state.terminal).toBe("succeeded");
});

it("keeps an empty Equity target set empty through settlement", async () => {
  const f = await fixture("equity");
  f.state.targets = [];
  for (const item of f.state.items) {
    if ("row" in item && item.transaction) {
      item.transaction.selected = false;
      item.transaction.review_available = false;
    }
  }
  await expect(f.run()).resolves.toEqual({ filings: [] });
  expect(f.calls).toEqual([]);
  expect(f.reviews).toEqual([]);
  expect(f.db.state.terminal).toBe("succeeded");
});

it("files a Compliance deadline only after reading the same durable receipt", async () => {
  const f = await fixture();
  const result = await f.run();
  const fact = {
    workspace: "compliance",
    kind: "manual_deadline",
    source_id: id(40),
    fact_key: `compliance:manual_deadline:${scope.companyId}:${id(40)}`,
    fact_version: "7:2027-01-02",
    deadline_state: "approaching",
  };
  expect(f.calls.map(({ procedure }) => procedure)).toEqual([
    "check_sweep_finding",
    "check_sweep_finding",
    "read_sweep_finding_receipt",
    "file_sweep_finding",
    "read_sweep_finding_receipt",
  ]);
  expect(f.calls.map((call) => call.fact)).toEqual(f.calls.map(() => fact));
  expect(result.filings).toMatchObject([{ factKey: fact.fact_key }]);
  expect(f.filings.get(result.filings[0].filingId)).toMatchObject({
    severity: "medium",
    company_id: f.claim.company_id,
    run_id: f.claim.run_id,
    job_id: f.claim.job_id,
    attempt: f.claim.attempt,
  });
  expect(f.db.state.terminal).toBe("succeeded");
});

it.each(["duplicate", "dismissed"] as const)(
  "files a current %s disposition without explanation",
  async (disposition) => {
    const f = await fixture();
    f.state.disposition = disposition;
    await expect(f.run()).resolves.toMatchObject({
      filings: [{ explanation: null }],
    });
    expect(f.filings.size).toBe(1);
    expect(f.db.state.terminal).toBe("succeeded");
  },
);

it("recovers a committed filing after a lost reply without writing it twice", async () => {
  const f = await fixture();
  f.state.write = "lost";
  await expect(f.run()).rejects.toThrow(rejected);
  expect(f.db.state.terminal).toBeUndefined();
  const [filingId] = f.filings.keys();
  f.state.write = "commit";
  await expect(f.run()).resolves.toMatchObject({ filings: [{ filingId }] });
  expect(
    f.calls.filter(({ procedure }) => procedure === "file_sweep_finding"),
  ).toHaveLength(1);
  expect(f.rows.some(({ purpose }) => purpose === "output")).toBe(true);
  expect(f.db.state.terminal).toBe("succeeded");
});

it.each(["rollback", "uncommitted", "revoke", "mixed receipt"] as const)(
  "withholds success when filing returns %s",
  async (mode) => {
    const f = await fixture();
    if (mode === "mixed receipt") f.state.wrongReceipt = true;
    else f.state.write = mode;
    await expect(f.run()).rejects.toThrow(rejected);
    expect(
      f.calls.some(({ procedure }) => procedure === "file_sweep_finding"),
    ).toBe(true);
    expect(f.db.state.terminal).toBeUndefined();
  },
);

it("refuses malformed, mixed-tenant and stale claim receipts before reading facts", async () => {
  const f = await fixture();
  const claims = [
    { ...f.claim, attempt: "1" },
    { ...f.claim, company_id: id(99) },
    { ...f.claim, lease_token: randomUUID() },
    { ...f.claim, lease_expires_at: "2000-01-01T00:00:00Z" },
  ];
  for (const claim of claims) {
    await expect(f.run(claim)).rejects.toThrow(rejected);
  }
  expect(f.db.state.calls).toEqual([]);
  expect(f.facts).toEqual([]);
  expect(f.calls).toEqual([]);
});

it("refuses a disabled schedule even when the claim was previously issued", async () => {
  const f = await fixture();
  f.state.enabled = false;
  await expect(f.run()).rejects.toThrow(rejected);
  expect(f.calls).toEqual([]);
  expect(f.db.state.terminal).toBeUndefined();
});

it("discards a partial Compliance scan when the last page contains another tenant", async () => {
  const f = await fixture();
  const [base] = complianceFacts(scope).items;
  f.state.targets = null;
  f.state.items = Array.from({ length: 51 }, (_, index) => ({
    ...base,
    companyId: index === 50 ? id(99) : scope.companyId,
    obligationId: id(300 + index),
  }));
  await expect(f.run()).rejects.toThrow(rejected);
  expect(f.facts.map(({ offset }) => offset)).toEqual([0, 50]);
  expect(f.calls).toEqual([]);
  expect(f.db.state.terminal).toBeUndefined();
});

it("fails closed when a single source exceeds the fact page limit", async () => {
  const f = await fixture();
  f.state.oversize = true;
  await expect(f.run()).rejects.toThrow(rejected);
  expect(f.facts.map(({ limit }) => limit)).toEqual([50, 25, 12, 6, 3, 1]);
  expect(f.calls).toEqual([]);
  expect(f.db.state.terminal).toBeUndefined();
});
