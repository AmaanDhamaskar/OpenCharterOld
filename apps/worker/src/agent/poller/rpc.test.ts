import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { pollAgentJob } from "./polling.ts";
import { type AgentJobClaim, createAgentQueue } from "./rpc.ts";

const host = "127.0.0.1";
const token = [
  Buffer.from('{"alg":"HS256"}').toString("base64url"),
  Buffer.from('{"role":"service_role"}').toString("base64url"),
  Buffer.alloc(32, 7).toString("base64url"),
].join(".");

it.each([
  { rpc: "claim_agent_job", outcome: "claim_unavailable" },
  { rpc: "finish_agent_job", outcome: "settlement_unconfirmed" },
])("rejects fractional attempts from $rpc", async ({ rpc, outcome }) => {
  const claim: AgentJobClaim = {
    company_id: randomUUID(),
    run_id: randomUUID(),
    job_id: randomUUID(),
    lease_token: randomUUID(),
    lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
    attempt: 1,
    kind: rpc === "claim_agent_job" ? "compliance_sweep" : "interactive",
    decision_id: null,
  };
  const replies = new Map([
    ["claim_agent_job", JSON.stringify(claim)],
    ["verify_agent_job_claim", "true"],
    [
      "finish_agent_job",
      JSON.stringify({
        job_id: claim.job_id,
        attempt: 1,
        status: "failed",
        available_at: null,
        finished_at: new Date().toISOString(),
        terminal_code: "worker_failed",
      }),
    ],
  ]);
  const calls: string[] = [];
  const server = createServer((request, response) => {
    request.resume();
    const operation = request.url?.split("/").at(-1) ?? "";
    const reply = replies.get(operation);
    calls.push(operation);
    if (reply === undefined) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, { "Content-Type": "application/json" })
      .end(
        operation === rpc
          ? reply.replace('"attempt":1', '"attempt":1.0000000000000001')
          : reply,
      );
  });
  server.listen(0, host);
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const url = `http://${host}:${address.port}`;
    const queue = createAgentQueue(
      {
        NEXT_PUBLIC_SUPABASE_URL: url,
        SUPABASE_SERVICE_ROLE_KEY: token,
        AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
      },
      claim.company_id,
    );
    if (!queue) throw new Error();
    const sweep = vi.fn();
    const decision = vi.fn();
    await expect(
      pollAgentJob(
        { companyId: claim.company_id, queue, sweep, decision },
        new AbortController().signal,
      ),
    ).resolves.toBe(outcome);
    expect(sweep).not.toHaveBeenCalled();
    expect(decision).not.toHaveBeenCalled();
    expect(calls).toEqual(
      rpc === "claim_agent_job" ? ["claim_agent_job"] : [...replies.keys()],
    );
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});

it("rechecks process diagnostics before each attempt to claim a job", async () => {
  const calls: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    request.resume();
    calls.push(request.url);
    const authenticated =
      request.headers.apikey === token &&
      request.headers.authorization === "Bearer " + token;
    response
      .writeHead(authenticated ? 200 : 403, {
        "Content-Type": "application/json",
      })
      .end("null");
  });
  server.listen(0, host);
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const url = `http://${host}:${address.port}`;
    const companyId = randomUUID();
    const queue = createAgentQueue(
      {
        NEXT_PUBLIC_SUPABASE_URL: url,
        SUPABASE_SERVICE_ROLE_KEY: token,
        AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
      },
      companyId,
    );
    if (!queue) throw new Error();
    const poller = { companyId, queue, sweep: vi.fn(), decision: vi.fn() };
    const signal = new AbortController().signal;
    const claimPath = "/rest/v1/rpc/claim_agent_job";
    expect(await pollAgentJob(poller, signal)).toBe("idle");

    vi.stubEnv("NODE_DEBUG_NATIVE", "http");
    expect(await pollAgentJob(poller, signal)).toBe("claim_unavailable");
    expect(await pollAgentJob(poller, signal)).toBe("claim_unavailable");
    expect(calls).toEqual([claimPath]);

    vi.unstubAllEnvs();
    expect(await pollAgentJob(poller, signal)).toBe("idle");
    expect(calls).toEqual([claimPath, claimPath]);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});
