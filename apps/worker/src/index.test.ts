import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

const host = "127.0.0.1";
const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
const companyId = "a1000000-0000-4000-8000-000000000001";
const otherCompanyId = "a1000000-0000-4000-8000-000000000002";
const documentId = "b1000000-0000-4000-8000-000000000001";
const versionId = "c1000000-0000-4000-8000-000000000001";
const actorId = "d1000000-0000-4000-8000-000000000001";
const claim = "/rest/v1/rpc/claim_document_extraction_job";
const read = "/rest/v1/rpc/read_document_extraction_source";
const base64url = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const serviceCredential = [
  base64url({ alg: "HS256" }),
  base64url({ role: "service_role", iss: "fictional-loopback" }),
  Buffer.alloc(32, 11).toString("base64url"),
].join(".");

const workers: { child: ChildProcess; done: Promise<unknown> }[] = [];
const servers = new Set<Server>();

function closeServer(server: Server) {
  servers.delete(server);
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

afterEach(async () => {
  await Promise.all(
    workers.splice(0).map(async ({ child, done }) => {
      child.kill("SIGKILL");
      await done;
    }),
  );
  await Promise.all([...servers].map(closeServer));
});

async function listen(server: Server) {
  servers.add(server);
  server.listen(0, host);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

async function availablePort() {
  const server = createServer();
  const port = await listen(server);
  await closeServer(server);
  return port;
}

function startWorker(port: number, upstream: number, env?: NodeJS.ProcessEnv) {
  // Start the real entry point with a closed environment and no env file loader.
  const child = spawn(process.execPath, [entry], {
    env: {
      DO_NOT_TRACK: "1",
      WORKER_HEALTH_PORT: String(port),
      WORKER_EXTRACTION_COMPANY_ID: companyId,
      NEXT_PUBLIC_SUPABASE_URL: `http://${host}:${upstream}`,
      SUPABASE_SERVICE_ROLE_KEY: serviceCredential,
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 22).toString("base64"),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let spawnFailed = false;
  const done = once(child, "close").catch(() => {
    spawnFailed = true;
    return null;
  });
  workers.push({ child, done });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data) => (stdout += data));
  child.stderr.setEncoding("utf8").on("data", (data) => (stderr += data));
  const url = `http://${host}:${port}/health`;
  return {
    done,
    expectOutput(expected: { stdout?: string; stderr: string }) {
      // Compare exactly without exposing captured output in a failure diff.
      if (expected.stdout !== undefined) {
        expect(stdout === expected.stdout, "Unexpected worker stdout.").toBe(
          true,
        );
      }
      expect(stderr === expected.stderr, "Unexpected worker stderr.").toBe(
        true,
      );
    },
    async ready(assertStarted?: () => void) {
      const exited = await vi.waitFor(() => {
        if (
          spawnFailed ||
          child.exitCode !== null ||
          child.signalCode !== null
        ) {
          return true;
        }
        expect(
          stdout === `Worker health server listening at ${url}\n`,
          "Worker health listener did not become ready.",
        ).toBe(true);
        assertStarted?.();
        return false;
      }, 4_000);
      if (exited) throw new Error("Worker exited before startup completed.");
    },
    async stop(signal: "SIGINT" | "SIGTERM" = "SIGTERM") {
      expect(child.kill(signal)).toBe(true);
      await expect(done).resolves.toEqual([0, null]);
    },
    url,
  };
}

type RpcRequest = {
  method: string | undefined;
  path: string | undefined;
  args: unknown;
};

type RpcCall = {
  request: RpcRequest;
  response: ServerResponse;
};

async function fakeRpc(reply: (call: RpcCall) => void = () => {}) {
  const calls: RpcCall[] = [];
  const port = await listen(
    createServer((request, response) => {
      request.setEncoding("utf8");
      let body = "";
      request.on("data", (part) => (body += part));
      request.on("end", () => {
        let args: unknown;
        try {
          args = JSON.parse(body);
        } catch {
          // An invalid body cannot match any of the expected RPC requests.
          args = undefined;
        }
        const call = {
          request: { method: request.method, path: request.url, args },
          response,
        };
        calls.push(call);
        reply(call);
      });
    }),
  );
  return { calls, port };
}

function expectRpcRequest(actual: RpcRequest, expected: RpcRequest) {
  // Report the expected route without rendering the observed HTTP values.
  expect(
    isDeepStrictEqual(actual, expected),
    `Unexpected RPC method, path or body for ${expected.path}.`,
  ).toBe(true);
}

function lease(id: string, attempt: number) {
  return {
    company_id: id,
    document_id: documentId,
    document_version_id: versionId,
    actor_id: actorId,
    attempt,
    lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
  };
}

describe("worker extraction startup", () => {
  it.each([undefined, ""])(
    "keeps liveness available with a disabled company setting (%j)",
    async (setting) => {
      const upstream = await fakeRpc();
      const port = await availablePort();
      const worker = startWorker(port, upstream.port, {
        WORKER_EXTRACTION_COMPANY_ID: setting,
      });
      await worker.ready();
      const health = await fetch(`${worker.url}?companyId=${otherCompanyId}`);
      const body: unknown = await health.json().catch(() => undefined);
      expect(
        isDeepStrictEqual(body, { status: "ok" }),
        "Unexpected health response body.",
      ).toBe(true);
      for (const path of [
        "/holder",
        "/holder/instruments",
        "/holder/instruments/confirm",
      ]) {
        const holder = await fetch(new URL(path, worker.url), {
          method: "POST",
          headers: {
            Authorization: "Bearer synthetic-test-bearer",
            "Content-Type": "application/json",
          },
          body: "{}",
        });
        expect(holder.status).toBe(503);
        expect(holder.headers.get("Cache-Control")).toBe("no-store");
        await expect(holder.text()).resolves.toBe("");
      }
      await delay(1_100);
      await worker.stop("SIGINT");
      expect(upstream.calls.length).toBe(0);
    },
  );

  it.each([
    [
      "malformed company",
      { WORKER_EXTRACTION_COMPANY_ID: "fictional-invalid" },
    ],
    ["whitespace company", { WORKER_EXTRACTION_COMPANY_ID: " " }],
    ["missing origin", { NEXT_PUBLIC_SUPABASE_URL: undefined }],
    ["invalid origin", { NEXT_PUBLIC_SUPABASE_URL: "http://localhost" }],
    ["missing credential", { SUPABASE_SERVICE_ROLE_KEY: undefined }],
    ["invalid credential", { SUPABASE_SERVICE_ROLE_KEY: "fictional-invalid" }],
    ["missing encryption key", { APP_ENCRYPTION_KEY: undefined }],
    ["invalid encryption key", { APP_ENCRYPTION_KEY: "fictional-invalid" }],
  ] satisfies [string, NodeJS.ProcessEnv][])(
    "fails startup with %s and emits a fixed diagnostic",
    async (description, env) => {
      const upstream = await fakeRpc();
      const port = await availablePort();
      const worker = startWorker(port, upstream.port, env);
      await expect(worker.done).resolves.toEqual([1, null]);
      const stderr = description.endsWith("encryption key")
        ? "Extraction requires a valid APP_ENCRYPTION_KEY.\n"
        : "Extraction requires a valid WORKER_EXTRACTION_COMPANY_ID, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.\n";
      worker.expectOutput({ stdout: "", stderr });
      expect(upstream.calls.length).toBe(0);
    },
  );

  it("does not claim jobs or close the owner of an occupied listener", async () => {
    const upstream = await fakeRpc();
    const port = await listen(
      createServer((_request, response) => response.end("occupied")),
    );
    const worker = startWorker(port, upstream.port);
    await expect(worker.ready()).rejects.toThrow(
      "Worker exited before startup completed.",
    );
    await expect(worker.done).resolves.toEqual([1, null]);
    worker.expectOutput({
      stdout: "",
      stderr: "Worker health server could not start.\n",
    });
    const response = await fetch(worker.url);
    const body = await response.text().catch(() => undefined);
    expect(body === "occupied", "Unexpected occupied listener body.").toBe(
      true,
    );
    expect(upstream.calls.length).toBe(0);
  });

  it("claims after binding, aborts an active source read and resumes on restart", async () => {
    const status: number[] = [];
    let nextLease = lease(companyId, 1);
    const upstream = await fakeRpc((call) => {
      if (call.request.path !== claim) return;
      void fetch(`http://${host}:${port}/health`)
        .then(async (response) => {
          await response.text();
          status.push(response.status);
          call.response.writeHead(200, { "Content-Type": "application/json" });
          call.response.end(JSON.stringify(nextLease));
        })
        .catch(() => call.response.destroy());
    });
    // Keep the upstream bound while selecting the worker's loopback port.
    const port = await availablePort();
    expect(port).not.toBe(upstream.port);
    for (const attempt of [1, 2]) {
      // The fixture grants a new lease after an interrupted attempt's expiry.
      nextLease = lease(companyId, attempt);
      const worker = startWorker(port, upstream.port, {
        WORKER_EXTRACTION_COMPANY_ID: companyId.toUpperCase(),
      });
      const start = (attempt - 1) * 2;
      await worker.ready(() => expect(upstream.calls.length).toBe(start + 2));
      const [claimCall, readCall] = upstream.calls.slice(start);
      expectRpcRequest(claimCall.request, {
        method: "POST",
        path: claim,
        args: { p_company_id: companyId },
      });
      expectRpcRequest(readCall.request, {
        method: "POST",
        path: read,
        args: {
          p_company_id: companyId,
          p_document_id: documentId,
          p_version_id: versionId,
          p_attempt: attempt,
        },
      });
      const readClosed = once(readCall.response, "close", {
        signal: AbortSignal.timeout(3_000),
      });
      await Promise.all([worker.stop(), readClosed]);
      worker.expectOutput({ stderr: "" });
      expect(upstream.calls.length).toBe(start + 2);
    }
    expect(status).toEqual([200, 200]);
  }, 12_000);

  it("does not read or settle a lease returned for a different company", async () => {
    const upstream = await fakeRpc(({ response }) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(lease(otherCompanyId, 1)));
    });
    const port = await availablePort();
    const worker = startWorker(port, upstream.port);
    await vi.waitFor(() => expect(upstream.calls.length).toBe(2), 4_000);
    await worker.stop();
    expect(upstream.calls.length).toBe(2);
    for (const call of upstream.calls) {
      expectRpcRequest(call.request, {
        method: "POST",
        path: claim,
        args: { p_company_id: companyId },
      });
    }
  });
});

const agentClaim = "/rest/v1/rpc/claim_agent_job";
const agentVerify = "/rest/v1/rpc/verify_agent_job_claim";
const agentFinish = "/rest/v1/rpc/finish_agent_job";

function pollingEnv(port: number): NodeJS.ProcessEnv {
  return {
    WORKER_AGENT_POLL_ENABLED: "1",
    WORKER_AGENT_POLL_COMPANY_ID: otherCompanyId.toUpperCase(),
    WORKER_AGENT_COMPLIANCE_TIME_ZONE: "America/New_York",
    WORKER_AGENT_COMPLIANCE_LEAD_DAYS: "7",
    AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: `http://${host}:${port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_fictional_loopback",
  };
}

function replyJson(response: ServerResponse, body: unknown) {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

describe("private worker agent polling startup", () => {
  it("keeps polling disabled with only a company configured", async () => {
    const upstream = await fakeRpc();
    const port = await availablePort();
    const worker = startWorker(port, upstream.port, {
      ...pollingEnv(upstream.port),
      WORKER_AGENT_POLL_ENABLED: "0",
      WORKER_EXTRACTION_COMPANY_ID: undefined,
    });
    await worker.ready();
    await worker.stop();
    expect(upstream.calls).toHaveLength(0);
  });

  it.each([
    { WORKER_AGENT_POLL_ENABLED: "yes" },
    { WORKER_AGENT_POLL_COMPANY_ID: "invalid" },
    { WORKER_AGENT_COMPLIANCE_TIME_ZONE: "America/Invalid" },
    { WORKER_AGENT_COMPLIANCE_LEAD_DAYS: "366" },
    { AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: undefined },
    { APP_ENCRYPTION_KEY: undefined },
  ])("rejects invalid opt-in configuration before startup", async (env) => {
    const upstream = await fakeRpc();
    const port = await availablePort();
    const worker = startWorker(port, upstream.port, {
      ...pollingEnv(upstream.port),
      WORKER_EXTRACTION_COMPANY_ID: undefined,
      ...env,
    });
    await expect(worker.done).resolves.toEqual([1, null]);
    worker.expectOutput({
      stdout: "",
      stderr: "Agent polling requires valid private worker configuration.\n",
    });
    expect(upstream.calls).toHaveLength(0);
  });

  it("runs alongside extraction and verifies the exact claim", async () => {
    const receipt = {
      company_id: otherCompanyId,
      run_id: documentId,
      job_id: versionId,
      lease_token: actorId,
      lease_expires_at: new Date(Date.now() + 120_000)
        .toISOString()
        .replace(/Z$/u, "123+00:00"),
      attempt: 1,
      kind: "compliance_sweep",
      decision_id: null,
    };
    let agentClaimed = false;
    const upstream = await fakeRpc(({ request, response }) => {
      if (request.path === claim) replyJson(response, null);
      if (request.path === agentClaim) {
        replyJson(response, agentClaimed ? null : receipt);
        agentClaimed = true;
      }
      if (request.path === agentVerify) replyJson(response, { verified: true });
    });
    const port = await availablePort();
    const worker = startWorker(port, upstream.port, pollingEnv(upstream.port));
    await worker.ready(() =>
      expect(
        upstream.calls.some(({ request }) => request.path === agentVerify),
      ).toBe(true),
    );
    await worker.stop();
    const find = (path: string) =>
      upstream.calls.find(({ request }) => request.path === path)!.request;
    expectRpcRequest(find(claim), {
      method: "POST",
      path: claim,
      args: { p_company_id: companyId },
    });
    expectRpcRequest(find(agentClaim), {
      method: "POST",
      path: agentClaim,
      args: { p_company_id: otherCompanyId },
    });
    expectRpcRequest(find(agentVerify), {
      method: "POST",
      path: agentVerify,
      args: {
        p_company_id: receipt.company_id,
        p_run_id: receipt.run_id,
        p_job_id: receipt.job_id,
        p_lease_token: receipt.lease_token,
        p_kind: receipt.kind,
        p_decision_id: null,
        p_attempt: 1,
        p_lease_expires_at: receipt.lease_expires_at,
      },
    });
    expect(
      upstream.calls.every(({ request }) =>
        [claim, agentClaim, agentVerify].includes(request.path ?? ""),
      ),
    ).toBe(true);
  });

  it("fails an interactive queue job under its verified lease", async () => {
    const receipt = {
      company_id: otherCompanyId,
      run_id: documentId,
      job_id: versionId,
      lease_token: actorId,
      lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
      attempt: 1,
      kind: "interactive",
      decision_id: null,
    };
    let agentClaimed = false;
    const upstream = await fakeRpc(({ request, response }) => {
      if (request.path === agentClaim) {
        replyJson(response, agentClaimed ? null : receipt);
        agentClaimed = true;
      }
      if (request.path === agentVerify) replyJson(response, true);
      if (request.path === agentFinish) {
        replyJson(response, {
          job_id: receipt.job_id,
          attempt: 1,
          status: "failed",
          available_at: null,
          finished_at: new Date().toISOString(),
          terminal_code: "worker_failed",
        });
      }
    });
    const port = await availablePort();
    const worker = startWorker(port, upstream.port, {
      ...pollingEnv(upstream.port),
      WORKER_EXTRACTION_COMPANY_ID: undefined,
    });
    await worker.ready(() =>
      expect(
        upstream.calls.some(({ request }) => request.path === agentFinish),
      ).toBe(true),
    );
    await worker.stop();
    const relevant = upstream.calls.filter(({ request }) =>
      [agentVerify, agentFinish].includes(request.path ?? ""),
    );
    expect(relevant.map(({ request }) => request.path)).toEqual([
      agentVerify,
      agentFinish,
    ]);
    expectRpcRequest(relevant[1].request, {
      method: "POST",
      path: agentFinish,
      args: {
        p_company_id: receipt.company_id,
        p_run_id: receipt.run_id,
        p_job_id: receipt.job_id,
        p_lease_token: receipt.lease_token,
        p_outcome: "fail",
      },
    });
    expect(
      upstream.calls.every(({ request }) =>
        [agentClaim, agentVerify, agentFinish].includes(request.path ?? ""),
      ),
    ).toBe(true);
  });
});
