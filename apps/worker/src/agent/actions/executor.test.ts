import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentActionExecutor } from "./index.ts";

const id = (value: number) =>
  "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
const claim = {
  company_id: id(1),
  run_id: id(2),
  job_id: id(3),
  decision_id: id(4),
  kind: "action_resume",
  lease_token: id(5),
  lease_expires_at: "2026-12-01T12:02:00+00:00",
  attempt: 1,
};
const approved = {
  company_id: claim.company_id,
  run_id: claim.run_id,
  job_id: claim.job_id,
  decision_id: claim.decision_id,
  action_id: id(6),
  review_id: id(7),
  decided_by: id(8),
  status: "approved",
  replacement_action_id: null,
  execution_id: null,
};
const receipt = {
  company_id: claim.company_id,
  run_id: claim.run_id,
  decision_id: claim.decision_id,
  action_id: approved.action_id,
  execution_id: id(9),
  completed_by: approved.decided_by,
  obligation_id: id(10),
  obligation_revision: 2,
  evidence_document_id: id(11),
  evidence_document_version_id: id(12),
  executed_at: "2026-12-01T12:00:00.123456+00:00",
};
const executed = {
  ...approved,
  status: "executed",
  execution_id: receipt.execution_id,
};

const resolvePath = "/rest/v1/rpc/resolve_agent_action_job";
const executePath = "/rest/v1/rpc/execute_agent_action_job";
const leaseArgs = {
  p_company_id: claim.company_id,
  p_run_id: claim.run_id,
  p_job_id: claim.job_id,
  p_lease_token: claim.lease_token,
};
const executeArgs = {
  ...leaseArgs,
  p_action_id: approved.action_id,
  p_decision_id: approved.decision_id,
};
const unavailable = { status: "unavailable" };

type Call = { path: string | undefined; args: unknown };
type Reply = (response: ServerResponse, call: Call) => void;

function reply(response: ServerResponse, body: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function fixtureCredential() {
  return [
    Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url"),
    Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url"),
    Buffer.alloc(32).toString("base64url"),
  ].join(".");
}

describe("private worker obligation closure", () => {
  const credential = fixtureCredential();
  const calls: Call[] = [];
  let handler: Reply;
  let origin: string;

  async function receive(request: IncomingMessage, response: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const args: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const call = { path: request.url, args };
    calls.push(call);
    if (
      request.method !== "POST" ||
      request.headers.apikey !== credential ||
      request.headers.authorization !== "Bearer " + credential ||
      request.headers.prefer !== "tx=commit"
    ) {
      reply(response, { code: "42501" }, 403);
      return;
    }
    handler(response, call);
  }

  const server = createServer((request, response) => {
    void receive(request, response).catch(() => response.destroy());
  });

  beforeEach(async () => {
    calls.length = 0;
    handler = (response) => reply(response, { code: "P0002" }, 404);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });

  function executor(timeoutMs?: number) {
    const execute = createAgentActionExecutor(
      {
        NEXT_PUBLIC_SUPABASE_URL: origin,
        SUPABASE_SERVICE_ROLE_KEY: credential,
      },
      timeoutMs,
    );
    if (!execute) throw new Error("Fixture was not configured.");
    return execute;
  }

  function sequence(...responses: unknown[]) {
    handler = (response) => reply(response, responses[calls.length - 1]);
  }

  it("releases the T15 receipt only after a separate committed resolution", async () => {
    sequence(approved, receipt, executed);

    expect(await executor()(claim)).toEqual({ ...executed, receipt });
    expect(calls).toEqual([
      { path: resolvePath, args: leaseArgs },
      { path: executePath, args: executeArgs },
      { path: resolvePath, args: leaseArgs },
    ]);
  });

  it.each([
    { after: 0, expected: [] },
    { after: 1, expected: [resolvePath] },
    { after: 2, expected: [resolvePath, executePath] },
  ])("guards actions after $after replies", async ({ after, expected }) => {
    const execute = executor();
    const responses = [approved, receipt, executed];
    handler = (response) => {
      if (calls.length === after) vi.stubEnv("NODE_DEBUG", "http");
      reply(response, responses[calls.length - 1]);
    };
    if (after === 0) vi.stubEnv("NODE_DEBUG", "http");

    expect(await execute(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual(expected);
    expect(await execute(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual(expected);

    vi.unstubAllEnvs();
    calls.length = 0;
    sequence(approved, receipt, executed);
    expect(await execute(claim)).toEqual({ ...executed, receipt });
    expect(calls.map(({ path }) => path)).toEqual([
      resolvePath,
      executePath,
      resolvePath,
    ]);
  });

  it("denies inputs that are missing a decision or include effect parameters", async () => {
    const execute = executor();
    expect(await execute(null)).toEqual(unavailable);
    expect(await execute({ ...claim, decision_id: null })).toEqual(unavailable);
    expect(await execute({ ...claim, kind: "interactive" })).toEqual(
      unavailable,
    );
    expect(
      await execute({ ...claim, evidence_document_id: receipt.obligation_id }),
    ).toEqual(unavailable);
    expect(await execute({ ...claim, action_id: approved.action_id })).toEqual(
      unavailable,
    );
    expect(calls).toHaveLength(0);
  });

  it("does not dispatch when the database cannot find a recorded decision", async () => {
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual([resolvePath]);
  });

  it.each([
    ["rejected", null],
    ["edited", id(13)],
    ["expired", null],
  ] as const)(
    "returns the %s decision without dispatching an effect",
    async (status, replacement) => {
      const terminal = {
        ...approved,
        status,
        replacement_action_id: replacement,
      };
      sequence(terminal);
      expect(await executor()(claim)).toEqual(terminal);
      expect(calls.map(({ path }) => path)).toEqual([resolvePath]);
    },
  );

  it.each(["company_id", "run_id", "job_id", "decision_id"])(
    "denies mismatched resolution %s",
    async (field) => {
      sequence({ ...approved, [field]: id(20) });
      expect(await executor()(claim)).toEqual(unavailable);
      expect(calls.map(({ path }) => path)).toEqual([resolvePath]);
    },
  );

  it.each([
    ["withdrawn approval", "P0002", 404],
    ["changed grant or account", "42501", 403],
  ] as const)("denies execution after %s", async (_reason, code, status) => {
    handler = (response, call) => {
      if (call.path === resolvePath) reply(response, approved);
      else reply(response, { code }, status);
    };
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual([resolvePath, executePath]);
  });

  it("denies release if authority is lost after execution", async () => {
    handler = (response, call) => {
      if (calls.length === 1) reply(response, approved);
      else if (call.path === executePath) reply(response, receipt);
      else reply(response, { code: "P0002" }, 404);
    };
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual([
      resolvePath,
      executePath,
      resolvePath,
    ]);
  });

  it("denies invalid receipts", async () => {
    const invalidReceipts = [
      { ...receipt, company_id: id(21) },
      { ...receipt, run_id: id(21) },
      { ...receipt, action_id: id(21) },
      { ...receipt, decision_id: id(21) },
      { ...receipt, completed_by: id(21) },
      { ...receipt, obligation_revision: Number.MAX_SAFE_INTEGER },
      { ...receipt, executed_at: "yesterday" },
      { ...receipt, evidence_document_version_id: null },
      { ...receipt, extra: true },
      [receipt],
    ];
    const execute = executor();
    for (const value of invalidReceipts) {
      calls.length = 0;
      sequence(approved, value, executed);
      expect(await execute(claim)).toEqual(unavailable);
      expect(calls).toHaveLength(2);
    }
  });

  it.each(["action_id", "review_id", "decided_by", "execution_id"])(
    "denies a changed %s in the committed resolution",
    async (field) => {
      sequence(approved, receipt, { ...executed, [field]: id(20) });
      expect(await executor()(claim)).toEqual(unavailable);
      expect(calls).toHaveLength(3);
    },
  );

  it("denies a rolled-back receipt even when the execution response claims success", async () => {
    sequence(approved, receipt, approved);
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls).toHaveLength(3);
  });

  it("rejects an explicitly rolled-back execution response", async () => {
    handler = (response, call) => {
      if (call.path === resolvePath) {
        reply(response, approved);
        return;
      }
      response.setHeader("Preference-Applied", "tx=rollback");
      reply(response, receipt);
    };
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls).toHaveLength(2);
  });

  it("rejects duplicate JSON members and redirects", async () => {
    handler = (response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify(approved).replace(
          /"status":"approved"/u,
          '"status":"rejected","status":"approved"',
        ),
      );
    };
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls).toHaveLength(1);

    handler = (response) => {
      response.writeHead(307, { Location: origin + executePath });
      response.end();
    };
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls.map(({ path }) => path)).toEqual([resolvePath, resolvePath]);
  });

  it("recovers an original commit under a new lease after a timed-out response", async () => {
    let committed = false;
    let writes = 0;
    const recoveredClaim = { ...claim, lease_token: id(23), attempt: 2 };
    handler = (response, call) => {
      if (call.path === resolvePath) {
        reply(response, committed ? executed : approved);
      } else if (!committed) {
        committed = true;
        writes++;
        // Simulate a lost response from a transaction that already committed.
      } else {
        reply(response, receipt);
      }
    };

    expect(await executor(300)(claim)).toEqual(unavailable);
    expect(writes).toBe(1);
    expect(await executor()(recoveredClaim)).toEqual({ ...executed, receipt });
    expect(writes).toBe(1);
    expect(calls.at(-1)).toEqual({
      path: resolvePath,
      args: { ...leaseArgs, p_lease_token: recoveredClaim.lease_token },
    });
  });

  it("waits for independent proof on concurrent delivery and preserves execution identity", async () => {
    let writes = 0;
    let resolves = 0;
    const proofs: ServerResponse[] = [];
    let proofsArrived!: () => void;
    const ready = new Promise<void>((resolve) => {
      proofsArrived = resolve;
    });
    handler = (response, call) => {
      if (call.path === executePath) {
        if (writes === 0) writes++;
        reply(response, receipt);
      } else if (++resolves <= 2) {
        reply(response, approved);
      } else {
        proofs.push(response);
        if (proofs.length === 2) proofsArrived();
      }
    };

    const execute = executor();
    let settled = 0;
    const first = execute(claim).finally(() => settled++);
    const second = execute(claim).finally(() => settled++);
    await ready;
    expect(settled).toBe(0);
    expect(writes).toBe(1);
    for (const response of proofs) reply(response, executed);
    expect(await Promise.all([first, second])).toEqual([
      { ...executed, receipt },
      { ...executed, receipt },
    ]);
  });

  it("rejects a replay that comes back with a different execution ID", async () => {
    sequence(executed, { ...receipt, execution_id: id(21) }, executed);
    expect(await executor()(claim)).toEqual(unavailable);
    expect(calls).toHaveLength(2);
  });
});
