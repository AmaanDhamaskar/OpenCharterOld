import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { setImmediate } from "node:timers/promises";
import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
  compileClosureApprovalGraph,
  JournalCheckpointSaver,
  runWithAgentPrivacy,
  verifyClosureApprovalDecision,
} from "@opencharter/agent";
import {
  loadMasterKey,
  sealAgentPayload,
  type WrappedCompanyKey,
} from "@opencharter/signing";
import { afterEach, expect, it, vi } from "vitest";
import { invocationDatabase } from "../invocations/fixture.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import { createAgentJobAdapters } from "../jobs/index.ts";
import {
  createAgentJournal,
  type AgentJournalSession,
  maxPlaintextBytes,
} from "../journal/index.ts";
import { sequenceBytes, type AgentJournalRow } from "../journal/schema.ts";
import { createLeasedCheckpointStorage } from "./leased.ts";
import type { RunInvocationOwnership } from "./invoke.ts";

const companyId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";
const actorId = "00000000-0000-4000-8000-000000000003";
const sessionId = "00000000-0000-4000-8000-000000000004";
const jobId = "00000000-0000-4000-8000-000000000005";
const decisionId = "00000000-0000-4000-8000-000000000006";
const actionId = "00000000-0000-4000-8000-000000000007";
const otherId = "00000000-0000-4000-8000-000000000008";
const createdAt = "2026-12-01T00:00:00.000001Z";
const proposalExpiry = "2026-12-02T00:00:00.000001Z";
const requestId = "00000000-0000-4000-8000-000000000009";
const claims = {
  role: "authenticated",
  sub: actorId,
  is_anonymous: false,
  session_id: sessionId,
};

function token(payload: object) {
  return [
    Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    Buffer.alloc(32, 4).toString("base64url"),
  ].join(".");
}

const session: AgentJournalSession = {
  accessToken: token({ ...claims, exp: 4_000_000_000 }),
  runId,
  run: {
    kind: "interactive",
    task: "equity_cap_table",
    workspace: "equity",
    companyId,
    userId: actorId,
    membershipId: otherId,
    membershipUpdatedAt: createdAt,
  },
};

const kinds = [
  "record_integrity_sweep",
  "compliance_sweep",
  "action_resume",
] as const;
type JobKind = (typeof kinds)[number];
type AppendMode = "commit" | "drop-committed" | "drop-uncommitted" | "rollback";
type Storage = ReturnType<typeof createLeasedCheckpointStorage>;
type JournalArgs = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
  p_fence: string;
  p_invocation_id: string;
  p_action_id: string | null;
  p_decision_id: string | null;
  p_after_sequence: number;
  p_through_sequence: number | null;
  p_limit: number;
  p_sequence: number;
  p_payload_id: string;
  p_purpose: AgentJournalRow["purpose"];
  p_envelope: AgentJournalRow["envelope"];
  p_wrapped_key?: WrappedCompanyKey;
};

const serviceKey = token({ role: "service_role" });
const publicKey = token({ role: "anon" });

function send(response: ServerResponse, value: unknown) {
  response
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify(value));
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0)) await close();
  vi.unstubAllEnvs();
});

async function fixture(kind: JobKind = "compliance_sweep") {
  const isAction = kind === "action_resume";
  const db = invocationDatabase(companyId, runId, claims);
  const claim = {
    company_id: companyId,
    run_id: runId,
    job_id: jobId,
    kind,
    decision_id: isAction ? decisionId : null,
    lease_token: randomUUID(),
    lease_expires_at: new Date(Date.now() + 60_000)
      .toISOString()
      .replace("Z", "123+00:00"),
    attempt: 1,
  };

  db.registerClaim(claim);

  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  const companyKeys = loadMasterKey();
  const key = Buffer.alloc(32, 2);
  const wrapped = companyKeys.wrapCompanyKey(companyId, key);
  cleanups.push(async () => {
    key.fill(0);
  });
  const stateKey = {
    stored: wrapped as WrappedCompanyKey | undefined,
    confirmCandidate: true,
    calls: [] as (WrappedCompanyKey | undefined)[],
    receipt: (reply: string) => reply,
    preference: "tx=commit",
  };
  const readWrappedCompanyKey = vi.fn(async () => stateKey.stored);
  const rows: AgentJournalRow[] = [];
  const appends: AgentJournalRow[] = [];
  const operations: string[] = [];
  const state = {
    modes: [] as AppendMode[],
    grantCurrent: true,
    resolvedDecision: decisionId,
    decisionStatus: "approved" as "approved" | "rejected",
    settlement: "commit" as "commit" | "lost",
    settlements: [] as unknown[],
    readPage: (page: AgentJournalRow[]) => page,
    authRequests: 0,
  };

  const server = createServer(async (request, response) => {
    if (request.url === "/auth/v1/user") {
      state.authRequests++;
      if (
        request.headers.authorization === `Bearer ${session.accessToken}` &&
        request.headers.apikey === publicKey
      ) {
        send(response, { id: actorId, is_anonymous: false });
      } else {
        response.writeHead(401).end();
      }
      return;
    }
    if (
      request.headers.authorization !== `Bearer ${serviceKey}` ||
      request.headers.apikey !== serviceKey ||
      request.headers.prefer !== "tx=commit"
    ) {
      response.writeHead(401).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const args = JSON.parse(
      Buffer.concat(chunks).toString("utf8"),
    ) as JournalArgs;
    if (db.handle(request.url, args, response)) return;
    const op = request.url;
    if (
      !state.grantCurrent ||
      args.p_job_id !== jobId ||
      args.p_run_id !== runId ||
      args.p_company_id !== companyId ||
      args.p_lease_token !== claim.lease_token
    ) {
      response.writeHead(403).end();
      return;
    }
    const action = isAction
      ? {
          company_id: companyId,
          run_id: runId,
          job_id: jobId,
          action_id: actionId,
          decision_id: state.resolvedDecision,
          decided_by: actorId,
          review_id: otherId,
          status: state.decisionStatus,
          replacement_action_id: null,
          execution_id: null,
        }
      : null;
    if (op === "/rest/v1/rpc/resolve_agent_action_job" && action) {
      send(response, action);
      return;
    }
    const owned = db.state.calls.at(-1);
    if (
      owned?.operation !== "verify" ||
      owned.args.p_fence !== args.p_fence ||
      owned.args.p_invocation_id !== args.p_invocation_id ||
      args.p_action_id !== (isAction ? actionId : null) ||
      args.p_decision_id !== claim.decision_id
    ) {
      response.writeHead(403).end();
      return;
    }

    if (op === "/rest/v1/rpc/resolve_agent_job_journal_key") {
      stateKey.calls.push(args.p_wrapped_key);
      let wrapped_key = await readWrappedCompanyKey();
      if (
        !wrapped_key &&
        args.p_wrapped_key &&
        !isAction &&
        rows.length === 0
      ) {
        wrapped_key = args.p_wrapped_key;
        if (stateKey.confirmCandidate) stateKey.stored = wrapped_key;
      }
      response.setHeader("Preference-Applied", stateKey.preference);
      if (!wrapped_key) {
        response
          .writeHead(500, { "Content-Type": "application/json" })
          .end(
            JSON.stringify({
              code: "P0002",
              details: null,
              hint: null,
              message: "Agent journal key unavailable",
            }),
          );
        return;
      }
      const body = JSON.stringify([
        { company_id: companyId, run_id: runId, wrapped_key },
      ]);
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(stateKey.receipt(body));
      return;
    }

    const head = rows.length;
    switch (op) {
      case "/rest/v1/rpc/read_agent_decision_lineage":
        if (!action) {
          response.writeHead(404).end();
          return;
        }
        send(response, {
          decision: action,
          actor_id: actorId,
          membership_id: otherId,
          membership_updated_at: createdAt,
          effect: "close_obligation",
          obligation_id: otherId,
          obligation_revision: 1,
          root: {
            action_id: actionId,
            request_id: requestId,
            evidence_document_id: otherId,
            evidence_document_version_id: sessionId,
            proposed_at: createdAt,
            expires_at: proposalExpiry,
          },
          evidence_document_id: otherId,
          evidence_document_version_id: sessionId,
          has_remaining_decision_work: false,
        });
        return;
      case "/rest/v1/rpc/settle_agent_decision_job":
        state.settlements.push(args);
        if (state.settlement === "lost") response.destroy();
        else response.writeHead(204).end();
        return;
      case "/rest/v1/rpc/read_agent_job_manifest": {
        operations.push("manifest");
        const through = args.p_through_sequence ?? head;
        const last = Math.min(through, args.p_after_sequence + args.p_limit);
        send(response, [
          {
            company_id: companyId,
            run_id: runId,
            run_status: "running",
            committed_last_sequence: head,
            through_sequence: through,
            next_after_sequence: last < through ? last : null,
            entries: rows
              .slice(args.p_after_sequence, last)
              .map(({ sequence, payload_id, purpose }) => ({
                sequence,
                payload_id,
                purpose,
              })),
          },
        ]);
        return;
      }
      case "/rest/v1/rpc/read_agent_job_events":
        operations.push("read");
        send(
          response,
          state.readPage(
            rows.slice(
              args.p_after_sequence,
              args.p_after_sequence + args.p_limit,
            ),
          ),
        );
        return;
      case "/rest/v1/rpc/append_agent_job_event": {
        operations.push("append");
        const receipt = {
          company_id: companyId,
          run_id: runId,
          actor_id: actorId,
          sequence: args.p_sequence,
          payload_id: args.p_payload_id,
          purpose: args.p_purpose,
          created_at: createdAt,
        };
        const row = { ...receipt, envelope: args.p_envelope };
        appends.push(row);
        const stored = rows[row.sequence - 1];
        if (
          (isAction &&
            row.purpose !== "checkpoint" &&
            row.purpose !== "output") ||
          (stored
            ? JSON.stringify(stored) !== JSON.stringify(row)
            : row.sequence !== head + 1)
        ) {
          response.writeHead(409).end();
          return;
        }
        const mode = state.modes.shift() ?? "commit";
        if (!stored && (mode === "commit" || mode === "drop-committed"))
          rows.push(row);
        if (mode.startsWith("drop")) {
          response.destroy();
          return;
        }
        if (mode === "rollback")
          response.setHeader("Preference-Applied", "tx=rollback");
        send(response, [receipt]);
        return;
      }
      default:
        response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );

  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const url = `http://127.0.0.1:${address.port}`;
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
  };
  const worker = () => createAgentInvocationGuard(env)!;
  const options = { companyId, runId, companyKeys };
  const signal = new AbortController().signal;
  return {
    appends,
    claim,
    db,
    env,
    operations,
    options,
    readWrappedCompanyKey,
    stateKey,
    rows,
    signal,
    state,
    worker,
    wrapped,
    add(purpose: AgentJournalRow["purpose"], payload: string | Buffer) {
      const sequence = rows.length + 1;
      const payloadId = randomUUID();
      const framed = Buffer.alloc(4 + Buffer.byteLength(payload));
      framed.writeUInt32BE(sequence);
      if (typeof payload === "string") framed.write(payload, 4);
      else payload.copy(framed, 4);
      const envelope = sealAgentPayload(
        key,
        { companyId, runId, payloadId, purpose },
        framed,
      );
      framed.fill(0);
      rows.push({
        company_id: companyId,
        run_id: runId,
        actor_id: actorId,
        sequence,
        payload_id: payloadId,
        purpose,
        created_at: createdAt,
        envelope,
      });
    },
    reclaim() {
      claim.lease_token = randomUUID();
      claim.attempt++;
      db.registerClaim(claim);
    },
    own<Result>(work: (storage: Storage) => Promise<Result>) {
      const guard = worker();
      return guard.job(claim, signal, (owner) =>
        work(createLeasedCheckpointStorage(guard, owner, options)),
      );
    },
  };
}

it.each(kinds)(
  "recovers encrypted %s history without a user session",
  async (kind) => {
    const f = await fixture(kind);
    const continuation = JSON.stringify({ version: 1, kind, step: "paused" });
    const output = JSON.stringify({
      companyId,
      runId,
      jobId,
      workspace: kind === "record_integrity_sweep" ? "equity" : "compliance",
      attempt: 1,
      version: 1,
      kind: kind === "action_resume" ? "decision_outcome" : "sweep_recovery",
      filings: [],
    });
    f.add("input", "synthetic immutable input");
    await f.own(async ({ journal, outputJournal }) => {
      await journal.append(1, continuation);
      await outputJournal.append(2, output);
    });
    expect(f.rows.map(({ purpose }) => purpose)).toEqual([
      "input",
      "checkpoint",
      "output",
    ]);
    expect(JSON.stringify(f.rows)).not.toContain(continuation);
    expect(JSON.stringify(f.rows)).not.toContain(output);

    f.reclaim();
    await f.own(async ({ journal, outputJournal }) => {
      await expect(journal.read()).resolves.toEqual({
        revision: 3,
        records: [continuation],
      });
      await expect(outputJournal.read()).resolves.toEqual({
        revision: 3,
        records: [output],
      });
      await expect(journal.append(2, "stale")).rejects.toThrow(
        "AGENT_CHECKPOINT_JOURNAL_CONFLICT",
      );
    });
    expect(f.state.authRequests).toBe(0);
  },
);

it("recovers a lost committed output reply and retries only an identical seal when absent", async () => {
  const f = await fixture();
  f.state.modes.push("drop-committed");
  await f.own(({ outputJournal }) => outputJournal.append(0, "recovery"));
  expect(f.appends).toHaveLength(1);
  const appendIndex = f.operations.lastIndexOf("append");
  const afterAppend = f.operations.slice(appendIndex + 1);
  expect(afterAppend).toEqual(expect.arrayContaining(["manifest", "read"]));

  f.reclaim();
  f.state.modes.push("drop-uncommitted");
  await f.own(async ({ journal, outputJournal }) => {
    await expect(outputJournal.read()).resolves.toEqual({
      revision: 1,
      records: ["recovery"],
    });
    await journal.append(1, "resume");
  });
  expect(f.appends).toHaveLength(3);
  expect(f.appends[1]).toEqual(f.appends[2]);
  expect(f.rows).toHaveLength(2);
});

it("refuses rollback responses and proves the next owner sees only committed events", async () => {
  const f = await fixture();
  f.state.modes.push("rollback", "rollback");
  const append = f.own(({ journal }) => journal.append(0, "never committed"));
  await expect(append).rejects.toMatchObject({ code: "unavailable" });
  expect(f.appends).toHaveLength(2);
  expect(f.appends[0]).toEqual(f.appends[1]);
  await expect(f.own(({ journal }) => journal.read())).resolves.toEqual({
    revision: 0,
    records: [],
  });
});

it("denies a substituted decision and authorizes only decision write purposes", async () => {
  const f = await fixture("action_resume");
  await f.own(async ({ history, journal }) => {
    f.state.resolvedDecision = otherId;
    await expect(journal.read()).rejects.toMatchObject({ code: "unavailable" });
    expect(f.readWrappedCompanyKey).not.toHaveBeenCalled();
    f.state.resolvedDecision = decisionId;
    const event = await history.prepare(
      { sequence: 1, purpose: "tool-request" },
      Buffer.alloc(0),
      f.signal,
    );
    await expect(history.append(event, f.signal)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(f.appends).toHaveLength(0);
    await journal.append(0, "decision checkpoint");
  });
});

it("checks the owned tenant and run before resolving a key", async () => {
  const f = await fixture();
  const guard = f.worker();
  await guard.job(f.claim, f.signal, async (owner) => {
    for (const changed of [{ companyId: otherId }, { runId: otherId }]) {
      const storage = createLeasedCheckpointStorage(guard, owner, {
        ...f.options,
        ...changed,
      });
      const append = storage.journal.append(0, "wrong binding");
      await expect(append).rejects.toMatchObject({ code: "unavailable" });
    }
  });
  expect(f.readWrappedCompanyKey).not.toHaveBeenCalled();
  expect(f.appends).toHaveLength(0);
});

it("rejects missing and corrupt history outside the checkpoint view", async () => {
  const f = await fixture();
  f.add("checkpoint", "prior checkpoint");
  for (let index = 0; index < 5; index++) f.add("tool-result", "prior audit");
  await f.own(async ({ journal }) => {
    f.state.readPage = (page) => page.filter(({ sequence }) => sequence !== 5);
    await expect(journal.read()).rejects.toMatchObject({ code: "unavailable" });
    f.state.readPage = (page) => page;
    const { envelope } = f.rows[4];
    const first = envelope.ciphertext[0] === "A" ? "B" : "A";
    envelope.ciphertext = first + envelope.ciphertext.slice(1);
    await expect(journal.append(6, "replacement")).rejects.toMatchObject({
      code: "unavailable",
    });
  });
  expect(f.appends).toHaveLength(0);
});

it("enforces checkpoint and output capacity against the authenticated prefix", async () => {
  const f = await fixture();
  f.add("checkpoint", "valid checkpoint");
  for (let index = 0; index < 128; index++) f.add("output", "recovery");
  await f.own(async ({ journal, outputJournal }) => {
    await expect(outputJournal.append(129, "excess")).rejects.toMatchObject({
      code: "invalid",
    });
    const oversized = "é".repeat(32_769);
    await expect(journal.append(129, oversized)).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(journal.read()).resolves.toEqual({
      revision: 129,
      records: ["valid checkpoint"],
    });
  });

  for (let index = f.rows.length; index < 256; index++) {
    f.add("tool-result", "audit");
  }
  await f.own(async ({ journal }) => {
    await expect(journal.append(256, "excess")).rejects.toMatchObject({
      code: "unavailable",
    });
  });
  expect(f.appends).toHaveLength(0);
});

it("bounds audit appends by event count and preserves exact retries", async () => {
  const f = await fixture();
  for (let index = 0; index < 255; index++) f.add("tool-result", "audit");
  await f.own(async ({ history }) => {
    const event = await history.prepare(
      { sequence: 256, purpose: "tool-result" },
      Buffer.alloc(0),
      f.signal,
    );
    const receipt = await history.append(event, f.signal);
    await expect(history.append(event, f.signal)).resolves.toEqual(receipt);

    const changed = await history.prepare(
      { sequence: 256, purpose: "tool-result" },
      Buffer.alloc(0),
      f.signal,
    );
    await expect(history.append(changed, f.signal)).rejects.toMatchObject({
      code: "unavailable",
    });

    const excess = await history.prepare(
      { sequence: 257, purpose: "tool-result" },
      Buffer.alloc(0),
      f.signal,
    );
    await expect(history.append(excess, f.signal)).rejects.toMatchObject({
      code: "unavailable",
    });
  });
  expect(f.rows).toHaveLength(256);
  expect(f.appends).toHaveLength(2);
  expect(f.appends[1]).toEqual(f.appends[0]);
}, 15_000);

it("reserves ciphertext space before dispatching an audit append", async () => {
  const f = await fixture();
  const bytes = Buffer.alloc(maxPlaintextBytes);
  for (let index = 0; index < 5; index++) f.add("tool-result", bytes);
  f.add("tool-result", bytes.subarray(4));
  await f.own(async ({ history }) => {
    const event = await history.prepare(
      { sequence: 7, purpose: "tool-result" },
      Buffer.alloc(4 * 1024),
      f.signal,
    );
    const ciphertextLimit = 64 * 1024 * 1024;
    const used = f.rows.reduce(
      (total, { envelope }) => total + envelope.ciphertext.length,
      0,
    );
    expect(used).toBeLessThanOrEqual(ciphertextLimit);
    expect(used + event.envelope.ciphertext.length).toBeGreaterThan(
      ciphertextLimit,
    );
    await expect(history.append(event, f.signal)).rejects.toMatchObject({
      code: "unavailable",
    });
  });
  expect(f.appends).toHaveLength(0);
}, 15_000);

it("routes checkpoint and output writes through record limits", async () => {
  const f = await fixture();
  await f.own(async ({ history, journal, outputJournal }) => {
    const audit = await history.prepare(
      { sequence: 1, purpose: "tool-result" },
      Buffer.alloc(0),
      f.signal,
    );
    for (const purpose of ["checkpoint", "output"] as const) {
      const event = { sequence: 1, purpose };
      await expect(
        history.prepare(event, Buffer.alloc(0), f.signal),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        history.append({ ...audit, purpose }, f.signal),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    expect(f.appends).toHaveLength(0);
    await journal.append(0, "checkpoint");
    await outputJournal.append(1, "output");
  });
  expect(f.rows.map(({ purpose }) => purpose)).toEqual([
    "checkpoint",
    "output",
  ]);
});

it("limits the response body before decoding a leased history page", async () => {
  const f = await fixture();
  f.add("tool-result", "x".repeat(2_048));
  const guard = f.worker();
  await guard.job(f.claim, f.signal, async (owner) => {
    const request = guard.jobJournal(owner);
    const read = {
      operation: "read",
      args: { p_after_sequence: 0, p_limit: 1 },
    } as const;
    await expect(request(read, owner.signal, 0)).rejects.toThrow(
      "AGENT_INVOCATION_UNAVAILABLE",
    );
    await expect(request(read, owner.signal)).resolves.toMatchObject({
      rows: f.rows,
    });
  });
});

it("initializes a sweep key once and clears raw keys", async () => {
  const f = await fixture();
  f.stateKey.stored = undefined;
  let candidate: Uint8Array | undefined;
  const keys = f.options.companyKeys;
  const wrap = keys.wrapCompanyKey;
  vi.spyOn(keys, "wrapCompanyKey").mockImplementation((company, bytes) => {
    candidate = bytes;
    return wrap(company, bytes);
  });
  let plaintextKey: Buffer | undefined;
  const unwrap = keys.unwrapCompanyKey;
  vi.spyOn(keys, "unwrapCompanyKey").mockImplementation((company, receipt) => {
    plaintextKey = unwrap(company, receipt);
    return plaintextKey;
  });

  await f.own(async ({ journal }) => {
    await journal.append(0, "fictional sweep checkpoint");
  });
  expect(f.stateKey.calls.slice(0, 3)).toEqual([
    undefined,
    f.stateKey.stored,
    undefined,
  ]);
  expect(candidate).toEqual(Buffer.alloc(32));
  expect(plaintextKey).toEqual(Buffer.alloc(32));
  await f.own(async ({ journal }) => {
    await expect(journal.read()).resolves.toEqual({
      revision: 1,
      records: ["fictional sweep checkpoint"],
    });
  });
  expect(f.stateKey.calls.filter(Boolean)).toHaveLength(1);
});

it("withholds the key when the committed read cannot confirm it", async () => {
  const f = await fixture();
  f.stateKey.stored = undefined;
  f.stateKey.confirmCandidate = false;
  const unwrap = vi.spyOn(f.options.companyKeys, "unwrapCompanyKey");
  await expect(
    f.own(({ journal }) => journal.append(0, "fictional checkpoint")),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(f.stateKey.calls).toHaveLength(3);
  expect(unwrap).not.toHaveBeenCalled();
  expect(f.appends).toEqual([]);
});

it("does not initialize a missing decision key", async () => {
  const f = await fixture("action_resume");
  f.stateKey.stored = undefined;
  const wrap = vi.spyOn(f.options.companyKeys, "wrapCompanyKey");
  await expect(
    f.own(({ journal }) => journal.append(0, "fictional checkpoint")),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(f.stateKey.calls).toEqual([undefined]);
  expect(wrap).not.toHaveBeenCalled();
});

it("accepts both key versions at full PostgreSQL scale", async () => {
  const f = await fixture("action_resume");
  const fraction = "0".repeat(16_383);
  f.stateKey.receipt = (body) =>
    body
      .replace('"formatVersion":1', `"formatVersion":1.${fraction}`)
      .replace('"masterKeyVersion":1', `"masterKeyVersion":1.${fraction}`);
  f.add("checkpoint", "fictional pause");
  await f.own(async ({ journal }) => {
    await expect(journal.read()).resolves.toEqual({
      revision: 1,
      records: ["fictional pause"],
    });
  });
});

it.each([
  "different company",
  "different run",
  "duplicate field",
  "rounded format version",
  "rounded master version",
  "rollback",
] as const)("denies a key reply with %s before decryption", async (kind) => {
  const f = await fixture();
  f.add("checkpoint", "fictional checkpoint");
  const unwrap = vi.spyOn(f.options.companyKeys, "unwrapCompanyKey");
  if (kind === "rollback") f.stateKey.preference = "tx=rollback";
  f.stateKey.receipt = (body) => {
    switch (kind) {
      case "different company":
        return body.replace(companyId, otherId);
      case "different run":
        return body.replace(runId, otherId);
      case "duplicate field":
        return body.replace(
          '"wrapped_key":',
          '"wrapped_key":null,"wrapped_key":',
        );
      case "rounded format version":
        return body.replace(
          '"formatVersion":1',
          '"formatVersion":1.00000000000000001',
        );
      case "rounded master version":
        return body.replace(
          '"masterKeyVersion":1',
          '"masterKeyVersion":1.00000000000000001',
        );
      default:
        return body;
    }
  };
  await expect(f.own(({ journal }) => journal.read())).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(unwrap).not.toHaveBeenCalled();
  expect(f.stateKey.calls).toEqual([undefined]);
});

it("rechecks changed grant and cancellation after async key lookup", async () => {
  const f = await fixture();
  f.add("checkpoint", "prior checkpoint");
  const controller = new AbortController();
  await f.own(async ({ history, journal }) => {
    f.readWrappedCompanyKey.mockImplementationOnce(async () => {
      f.state.grantCurrent = false;
      return f.wrapped;
    });
    await expect(journal.read()).rejects.toMatchObject({ code: "unavailable" });
    f.state.grantCurrent = true;

    f.readWrappedCompanyKey.mockImplementationOnce(async () => {
      controller.abort();
      return f.wrapped;
    });
    const prepared = history.prepare(
      { sequence: 2, purpose: "tool-result" },
      Buffer.alloc(0),
      controller.signal,
    );
    await expect(prepared).rejects.toMatchObject({ code: "cancelled" });
  });
  expect(f.appends).toHaveLength(0);
});

it("rejects prepare when frame cleanup crosses the owner deadline", async () => {
  const f = await fixture();
  f.db.state.durationMs = 5_000;
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const fill = Buffer.prototype.fill;
  const bytes = Buffer.from("synthetic audit frame");
  let clearedFrame: Buffer | undefined;
  let checkedInsideOwner = false;
  vi.spyOn(Buffer.prototype, "fill").mockImplementation(function (
    this: Buffer,
    ...args
  ) {
    const isFrame =
      this.length === sequenceBytes + bytes.length &&
      this.readUInt32BE(0) === 1 &&
      this.subarray(sequenceBytes).equals(bytes);
    Reflect.apply(fill, this, args);
    if (isFrame) {
      clearedFrame = Buffer.from(this);
      clock.mockReturnValue(5_001);
    }
    return this;
  });

  const result = f.own(async ({ history }) => {
    await expect(
      history.prepare({ sequence: 1, purpose: "input" }, bytes, f.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    checkedInsideOwner = true;
  });
  await expect(result).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
  expect(checkedInsideOwner).toBe(true);
  expect(clearedFrame).toEqual(Buffer.alloc(sequenceBytes + bytes.length));
});

it.each(["append", "confirm", "prepare", "read", "recover"] as const)(
  "withholds leased %s results when cleanup crosses the owner deadline",
  async (method) => {
    const f = await fixture();
    const guard = f.worker();
    f.db.state.durationMs = 5_000;
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    let checkedInsideOwner = false;
    const result = guard.job(f.claim, f.signal, async (owner) => {
      const { history } = createLeasedCheckpointStorage(
        guard,
        owner,
        f.options,
      );
      const bytes = Buffer.from("synthetic audit");
      const committed = await history.prepare(
        { sequence: 1, purpose: "input" },
        bytes,
        f.signal,
      );
      await history.append(committed, f.signal);
      const next = await history.prepare(
        { sequence: 2, purpose: "tool-result" },
        bytes,
        f.signal,
      );

      let operationSignal: AbortSignal | undefined;
      const add = AbortSignal.prototype.addEventListener;
      vi.spyOn(AbortSignal.prototype, "addEventListener").mockImplementation(
        function (this: AbortSignal, ...args) {
          operationSignal ??= this;
          Reflect.apply(add, this, args);
        },
      );
      const remove = AbortSignal.prototype.removeEventListener;
      const removeSpy = vi.spyOn(AbortSignal.prototype, "removeEventListener");
      removeSpy.mockImplementation(function (this: AbortSignal, ...args) {
        Reflect.apply(remove, this, args);
        if (this === operationSignal) clock.mockReturnValue(5_001);
      });
      const { sequence, payloadId, purpose } = committed;
      const operations = {
        append: () => history.append(next, f.signal),
        confirm: () => history.confirm(committed, f.signal),
        prepare: () =>
          history.prepare({ sequence: 2, purpose }, bytes, f.signal),
        read: () => history.read([{ sequence, payloadId, purpose }], f.signal),
        recover: () => history.recover(f.signal),
      };
      await expect(operations[method]()).rejects.toMatchObject({
        code: "cancelled",
      });
      checkedInsideOwner = true;
    });
    await expect(result).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
    expect(checkedInsideOwner).toBe(true);
  },
);

it.each([
  { code: "timeout", cleanup: "read", removal: 1 },
  { code: "timeout", cleanup: "operation", removal: 2 },
  { code: "cancelled", cleanup: "read", removal: 1 },
  { code: "cancelled", cleanup: "operation", removal: 2 },
])(
  "clears withheld plaintext on $code during $cleanup cleanup with a live owner",
  async ({ code, removal }) => {
    const f = await fixture();
    const guard = f.worker();
    f.db.state.durationMs = 5_000;
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const bytes = Buffer.from("synthetic audit");
    f.add("input", bytes);
    const [{ sequence, payload_id: payloadId, purpose }] = f.rows;
    const caller = new AbortController();

    await guard.job(f.claim, f.signal, async (owner) => {
      const { history } = createLeasedCheckpointStorage(guard, owner, {
        ...f.options,
        timeoutMs: 1_000,
      });
      let plaintext: Buffer | undefined;
      const subarray = Buffer.prototype.subarray;
      const subarraySpy = vi.spyOn(Buffer.prototype, "subarray");
      subarraySpy.mockImplementation(function (this: Buffer, start, end) {
        const view = subarray.call(this, start, end);
        if (
          start === sequenceBytes &&
          this.length === sequenceBytes + bytes.length &&
          view.equals(bytes)
        ) {
          plaintext = view;
        }
        return view;
      });

      let operationSignal: AbortSignal | undefined;
      const add = AbortSignal.prototype.addEventListener;
      vi.spyOn(AbortSignal.prototype, "addEventListener").mockImplementation(
        function (this: AbortSignal, ...args) {
          operationSignal ??= this;
          Reflect.apply(add, this, args);
        },
      );
      // The read removes its plaintext handler before the operation removes
      // its cancellation handler on the same signal.
      let removals = 0;
      const remove = AbortSignal.prototype.removeEventListener;
      const removeSpy = vi.spyOn(AbortSignal.prototype, "removeEventListener");
      removeSpy.mockImplementation(function (this: AbortSignal, ...args) {
        Reflect.apply(remove, this, args);
        if (this === operationSignal && ++removals === removal) {
          expect(plaintext).toEqual(bytes);
          if (code === "timeout") clock.mockReturnValue(1_001);
          else caller.abort();
        }
      });

      await expect(
        history.read([{ sequence, payloadId, purpose }], caller.signal),
      ).rejects.toMatchObject({ code });
      expect(plaintext).toEqual(Buffer.alloc(bytes.length));
      expect(owner.signal.aborted).toBe(false);
    });
  },
);

it("fails closed when the lease becomes stale during a key lookup", async () => {
  const f = await fixture();
  f.add("checkpoint", "prior checkpoint");
  f.readWrappedCompanyKey.mockImplementationOnce(async () => {
    f.db.state.now = () => Date.parse(f.claim.lease_expires_at) + 1;
    return f.wrapped;
  });
  await expect(f.own(({ journal }) => journal.read())).rejects.toThrow(
    "AGENT_INVOCATION_UNAVAILABLE",
  );
  expect(f.appends).toHaveLength(0);
});

it("rejects interactive, copied and released ownership", async () => {
  const f = await fixture();
  const guard = f.worker();
  let leased: Storage | undefined;
  await guard.interactive(session, f.signal, async (owner) => {
    const bind = () => createLeasedCheckpointStorage(guard, owner, f.options);
    expect(bind).toThrow("AGENT_INVOCATION_UNAVAILABLE");
  });
  await guard.job(f.claim, f.signal, async (owner) => {
    const copied: RunInvocationOwnership = { ...owner };
    const bind = () => createLeasedCheckpointStorage(guard, copied, f.options);
    expect(bind).toThrow("AGENT_INVOCATION_UNAVAILABLE");
    const otherGuard = f.worker();
    const bindToOtherGuard = () =>
      createLeasedCheckpointStorage(otherGuard, owner, f.options);
    expect(bindToOtherGuard).toThrow("AGENT_INVOCATION_UNAVAILABLE");
    leased = createLeasedCheckpointStorage(guard, owner, f.options);
  });
  await expect(leased?.journal.read()).rejects.toMatchObject({
    code: "cancelled",
  });
  const journal = createAgentJournal({
    ...f.options,
    env: f.env,
    readWrappedCompanyKey: async () => f.wrapped,
  })!;
  const claim = f.claim as unknown as AgentJournalSession;
  await expect(journal.recover(claim, f.signal)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(f.state.authRequests).toBe(1);
  expect(f.operations).toHaveLength(0);
});

it("resumes a restricted decision from a separate encrypted pause", async () => {
  const f = await fixture("action_resume");
  f.state.decisionStatus = "rejected";
  for (const key of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/iu.test(key)) {
      vi.stubEnv(key, undefined);
    }
  }
  const input = {
    request: {
      companyId,
      runId,
      userId: actorId,
      membershipId: otherId,
      membershipUpdatedAt: createdAt,
      requestId,
      displayedObligation: { id: otherId, revision: 1 },
      selection: {
        obligationId: otherId,
        evidence: {
          document_id: otherId,
          document_version_id: sessionId,
        },
      },
    },
  };
  const proposal = {
    company_id: companyId,
    run_id: runId,
    action_id: actionId,
    actor_id: actorId,
    membership_id: otherId,
    membership_updated_at: createdAt,
    effect: "close_obligation",
    obligation_id: otherId,
    obligation_revision: 1,
    evidence_document_id: otherId,
    evidence_document_version_id: sessionId,
    requestId,
    proposed_at: createdAt,
    expires_at: proposalExpiry,
  };
  const records: string[] = [];
  const initialSaver = new JournalCheckpointSaver(
    runId,
    {
      async read() {
        return { revision: records.length, records: [...records] };
      },
      async append(revision, payload) {
        expect(revision).toBe(records.length);
        records.push(payload);
      },
    },
    closureApprovalGraphData,
  );
  const start = compileClosureApprovalGraph(initialSaver, {
    kind: "proposal",
    input,
    signal: f.signal,
    async verify() {},
    async propose() {
      return proposal;
    },
  });
  await expect(
    runWithAgentPrivacy(
      start,
      "invoke",
      JournalCheckpointSaver.snapshotInput(
        input,
        closureApprovalInputSchema,
        closureApprovalGraphData,
        runId,
      ),
      initialSaver.invocationConfig(),
    ),
  ).resolves.toMatchObject({ __interrupt__: [{ value: proposal }] });
  for (const record of records) f.add("checkpoint", record);

  const execute = vi.fn(async () => {
    throw new Error("Unexpected effect");
  });
  const guard = f.worker();
  const driver = createAgentJobAdapters({
    guard,
    journal: f.options,
    env: f.env,
  });
  const settled = await driver.runDecision(f.claim, f.signal, async (scope) => {
    const { checkpointSaver, lineage, ownership, readLineage, outputJournal } =
      scope;
    expect(Object.keys(scope)).not.toContain("explain");
    expect(await guard.sweepBudget(ownership, {})).toBeUndefined();
    const job = {
      company_id: lineage.decision.company_id,
      run_id: lineage.decision.run_id,
      job_id: lineage.decision.job_id,
      decision_id: lineage.decision.decision_id,
    };
    const saver = checkpointSaver(closureApprovalGraphData);
    const { signal, verify } = ownership;
    const resume = compileClosureApprovalGraph(saver, {
      kind: "decision",
      job,
      signal,
      verify: () => verify(signal),
      resolve: async () => (await readLineage()).decision,
      execute,
    });
    const snapshot = await runWithAgentPrivacy(resume, "getState", {
      ...saver.invocationConfig(),
      signal,
    });
    const checkpointId = snapshot.config.configurable?.checkpoint_id;
    const [pause] = snapshot.tasks.flatMap(({ interrupts }) => interrupts);
    if (typeof checkpointId !== "string" || !pause?.id) throw new Error();
    const answer = verifyClosureApprovalDecision(
      pause.value,
      job,
      lineage.decision,
    );
    const value = await saver.resume(
      resume,
      checkpointId,
      pause.id,
      answer,
      signal,
    );
    expect(value.outcome?.status).toBe("rejected");
    const output = "synthetic verified decision result";
    const { revision } = await outputJournal.read();
    await outputJournal.append(revision, output);
    await expect(outputJournal.read()).resolves.toEqual({
      revision: revision + 1,
      records: [output],
    });
    return { result: value.outcome, durableLineage: await readLineage() };
  });
  expect(settled).toMatchObject({
    result: { decision_id: decisionId, status: "rejected" },
    settlement: "succeeded",
  });
  expect(f.state.settlements).toHaveLength(1);
  expect(f.rows.at(-1)?.purpose).toBe("output");
  expect(f.state.authRequests).toBe(0);
  expect(execute).not.toHaveBeenCalled();
  expect(JSON.stringify(f.rows)).not.toContain(f.claim.lease_token);
}, 20_000);

it.each(["attempt", "later expiry", "one microsecond"] as const)(
  "denies a decision claim with a substituted %s before acquiring",
  async (substitution) => {
    const f = await fixture("action_resume");
    const driver = createAgentJobAdapters({
      guard: f.worker(),
      journal: f.options,
    });
    const claim = {
      ...f.claim,
      ...(substitution === "attempt"
        ? { attempt: 2 }
        : {
            lease_expires_at:
              substitution === "later expiry"
                ? new Date(
                    Date.parse(f.claim.lease_expires_at) + 1_000,
                  ).toISOString()
                : f.claim.lease_expires_at.replace("123+00:00", "124+00:00"),
          }),
    };
    const callback = vi.fn();

    await expect(driver.runDecision(claim, f.signal, callback)).rejects.toThrow(
      "AGENT_INVOCATION_UNAVAILABLE",
    );
    expect(f.db.state.claimChecks).toEqual([
      {
        p_company_id: claim.company_id,
        p_run_id: claim.run_id,
        p_job_id: claim.job_id,
        p_lease_token: claim.lease_token,
        p_kind: claim.kind,
        p_decision_id: claim.decision_id,
        p_attempt: claim.attempt,
        p_lease_expires_at: claim.lease_expires_at,
      },
    ]);
    expect(f.db.state.calls).toEqual([]);
    expect(callback).not.toHaveBeenCalled();
  },
);

it.each(["caller cancellation", "owner expiry"] as const)(
  "bounds a stalled decision callback on %s without settling it",
  async (stop) => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
    });
    const f = await fixture("action_resume");
    f.db.state.durationMs = 1_000;
    f.state.decisionStatus = "rejected";
    const guard = f.worker();
    const driver = createAgentJobAdapters({ guard, journal: f.options });
    const caller = new AbortController();
    const entered = deferred();
    const stall = deferred();
    let owner: RunInvocationOwnership | undefined;
    const result = driver.runDecision(
      f.claim,
      caller.signal,
      async ({ lineage, ownership }) => {
        owner = ownership;
        entered.resolve();
        await stall.promise;
        return { result: null, durableLineage: lineage };
      },
    );
    const outcome = result.catch((error: unknown) => error);
    const operations = () => f.db.state.calls.map(({ operation }) => operation);

    try {
      await Promise.race([entered.promise, result]);
      if (stop === "caller cancellation") {
        caller.abort();
      } else {
        vi.advanceTimersByTime(999);
        expect(owner?.signal.aborted).toBe(false);
        vi.advanceTimersByTime(1);
      }
      expect(owner?.signal.aborted).toBe(true);
      await expect(
        Promise.race([outcome, setImmediate()]),
      ).resolves.toMatchObject({ message: "AGENT_INVOCATION_UNAVAILABLE" });
      if (stop === "caller cancellation") {
        const contender = vi.fn(async () => {});
        await expect(
          f.worker().job(f.claim, f.signal, contender),
        ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
        expect(contender).not.toHaveBeenCalled();
      }
      expect(f.state.settlements).toEqual([]);
      expect(operations()).not.toContain("release");
    } finally {
      stall.resolve();
      await setImmediate();
    }
    expect(f.state.settlements).toEqual([]);
    expect(f.db.state.terminal).toBeUndefined();
    expect(operations()).not.toContain("release");
  },
);

it("rejects mixed job kinds and never retries an ambiguous decision settlement", async () => {
  const f = await fixture("action_resume");
  const driver = createAgentJobAdapters({
    guard: f.worker(),
    journal: f.options,
  });
  const unexpected = vi.fn();
  await expect(driver.runSweep(f.claim, f.signal, unexpected)).rejects.toThrow(
    "AGENT_INVOCATION_UNAVAILABLE",
  );
  await expect(
    driver.runDecision(
      { ...f.claim, kind: "interactive", decision_id: null },
      f.signal,
      unexpected,
    ),
  ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
  expect(unexpected).not.toHaveBeenCalled();
  expect(f.db.state.calls).toEqual([]);

  f.state.decisionStatus = "rejected";
  f.state.settlement = "lost";
  await expect(
    driver.runDecision(f.claim, f.signal, async ({ lineage }) => ({
      result: null,
      durableLineage: lineage,
    })),
  ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
  expect(f.state.settlements).toHaveLength(1);
  expect(f.db.state.calls.map(({ operation }) => operation)).not.toContain(
    "release",
  );
}, 20_000);
