import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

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

// Allow for cold child startup, loopback requests and graceful shutdown on CI.
const startupMs = 15_000;
const restartTimeout = 2 * startupMs;
const cleanupTimeout = 5_000;

type WorkerExit = [code: number | null, signal: NodeJS.Signals | null];

const workers: { child: ChildProcess; done: Promise<WorkerExit> }[] = [];
const servers = new Set<Server>();

function closeServer(server: Server) {
  servers.delete(server);
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

afterEach(async () => {
  await Promise.all([
    ...workers.splice(0).map(({ child, done }) => {
      if (
        child.pid !== undefined &&
        child.exitCode === null &&
        child.signalCode === null
      ) {
        child.kill("SIGKILL");
      }
      return done;
    }),
    ...[...servers].map(closeServer),
  ]);
}, cleanupTimeout);

async function listen(server: Server, signal: AbortSignal) {
  signal.throwIfAborted();
  servers.add(server);
  server.listen(0, host);
  await once(server, "listening", { signal });
  return (server.address() as AddressInfo).port;
}

async function availablePort(signal: AbortSignal) {
  const server = createServer();
  const port = await listen(server, signal);
  await closeServer(server);
  return port;
}

function startWorker(
  port: number,
  upstream: number,
  signal: AbortSignal,
  env?: NodeJS.ProcessEnv,
) {
  signal.throwIfAborted();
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
  const exited = new AbortController();
  child.on("error", () => {
    exited.abort(new Error("Worker process could not be started."));
  });
  const done = new Promise<WorkerExit>((resolve) => {
    child.once("close", (code, exitSignal) => resolve([code, exitSignal]));
  }).finally(() => {
    exited.abort(new Error("Worker exited before startup completed."));
  });
  workers.push({ child, done });

  const url = `http://${host}:${port}/health`;
  const listeningLine = `Worker health server listening at ${url}\n`;
  const readiness = new EventEmitter();
  const running = AbortSignal.any([signal, exited.signal]);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data) => {
    stdout += data;
    if (stdout === listeningLine) readiness.emit("listening");
  });
  child.stderr.setEncoding("utf8").on("data", (data) => (stderr += data));
  return {
    done,
    running,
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
    async ready() {
      running.throwIfAborted();
      if (stdout !== listeningLine) {
        await once(readiness, "listening", { signal: running }).catch(
          (error: unknown) => {
            throw running.reason ?? error;
          },
        );
      }
      running.throwIfAborted();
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

async function fakeRpc(
  signal: AbortSignal,
  reply: (call: RpcCall) => void = () => {},
) {
  const calls: RpcCall[] = [];
  const requests = new EventEmitter();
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
        requests.emit("call");
      });
    }),
    signal,
  );
  return {
    calls,
    port,
    async waitForCalls(
      signal: AbortSignal,
      observed: (calls: readonly RpcCall[]) => boolean,
    ) {
      // A request may already have arrived while the test awaited readiness.
      while (!observed(calls)) {
        await once(requests, "call", { signal });
      }
      signal.throwIfAborted();
    },
  };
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

describe("worker extraction startup", { timeout: startupMs }, () => {
  it.for([undefined, ""])(
    "keeps liveness available with a disabled company setting (%j)",
    async (setting, { signal }) => {
      const upstream = await fakeRpc(signal);
      const port = await availablePort(signal);
      const worker = startWorker(port, upstream.port, signal, {
        WORKER_EXTRACTION_COMPANY_ID: setting,
      });
      await worker.ready();
      const health = await fetch(`${worker.url}?companyId=${otherCompanyId}`, {
        signal,
      });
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
          signal,
        });
        expect(holder.status).toBe(503);
        expect(holder.headers.get("Cache-Control")).toBe("no-store");
        await expect(holder.text()).resolves.toBe("");
      }
      // Keep the disabled-extraction check open for a full polling interval.
      await delay(1_100, undefined, { signal });
      await worker.stop("SIGINT");
      expect(upstream.calls.length).toBe(0);
    },
  );

  it.for([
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
    async ([description, env], { signal }) => {
      const upstream = await fakeRpc(signal);
      const port = await availablePort(signal);
      const worker = startWorker(port, upstream.port, signal, env);
      await expect(worker.done).resolves.toEqual([1, null]);
      const stderr = description.endsWith("encryption key")
        ? "Extraction requires a valid APP_ENCRYPTION_KEY.\n"
        : "Extraction requires a valid WORKER_EXTRACTION_COMPANY_ID, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.\n";
      worker.expectOutput({ stdout: "", stderr });
      expect(upstream.calls.length).toBe(0);
    },
  );

  it("does not claim jobs or close the owner of an occupied listener", async (context) => {
    const { signal } = context;
    const upstream = await fakeRpc(signal);
    const port = await listen(
      createServer((_request, response) => response.end("occupied")),
      signal,
    );
    const worker = startWorker(port, upstream.port, signal);
    await expect(worker.ready()).rejects.toThrow(
      "Worker exited before startup completed.",
    );
    await expect(worker.done).resolves.toEqual([1, null]);
    worker.expectOutput({
      stdout: "",
      stderr: "Worker health server could not start.\n",
    });
    const response = await fetch(worker.url, { signal });
    const body = await response.text().catch(() => undefined);
    expect(body === "occupied", "Unexpected occupied listener body.").toBe(
      true,
    );
    expect(upstream.calls.length).toBe(0);
  });

  it(
    "claims after binding, aborts an active source read and resumes on restart",
    { timeout: restartTimeout },
    async ({ signal }) => {
      const status: number[] = [];
      let nextLease = lease(companyId, 1);
      const upstream = await fakeRpc(signal, (call) => {
        if (call.request.path !== claim) return;
        void fetch(`http://${host}:${port}/health`, { signal })
          .then(async (response) => {
            await response.text();
            status.push(response.status);
            call.response.writeHead(200, {
              "Content-Type": "application/json",
            });
            call.response.end(JSON.stringify(nextLease));
          })
          .catch(() => call.response.destroy());
      });
      // Keep the upstream bound while selecting the worker's loopback port.
      const port = await availablePort(signal);
      expect(port).not.toBe(upstream.port);
      for (const attempt of [1, 2]) {
        // The fixture grants a new lease after an interrupted attempt's expiry.
        nextLease = lease(companyId, attempt);
        const worker = startWorker(port, upstream.port, signal, {
          WORKER_EXTRACTION_COMPANY_ID: companyId.toUpperCase(),
        });
        const start = (attempt - 1) * 2;
        await worker.ready();
        await upstream.waitForCalls(
          worker.running,
          (calls) => calls.length >= start + 2,
        );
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
        const readClosed = once(readCall.response, "close", { signal });
        await Promise.all([worker.stop(), readClosed]);
        worker.expectOutput({ stderr: "" });
        expect(upstream.calls.length).toBe(start + 2);
      }
      expect(status).toEqual([200, 200]);
    },
  );

  it("does not read or settle a lease returned for a different company", async (context) => {
    const { signal } = context;
    const upstream = await fakeRpc(signal, ({ response }) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(lease(otherCompanyId, 1)));
    });
    const port = await availablePort(signal);
    const worker = startWorker(port, upstream.port, signal);
    await worker.ready();
    await upstream.waitForCalls(worker.running, (calls) => calls.length >= 2);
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

describe("private worker agent polling startup", { timeout: startupMs }, () => {
  it("keeps polling disabled with only a company configured", async (context) => {
    const { signal } = context;
    const upstream = await fakeRpc(signal);
    const port = await availablePort(signal);
    const worker = startWorker(port, upstream.port, signal, {
      ...pollingEnv(upstream.port),
      WORKER_AGENT_POLL_ENABLED: "0",
      WORKER_EXTRACTION_COMPANY_ID: undefined,
    });
    await worker.ready();
    const health = await fetch(worker.url, { signal });
    expect(health.status).toBe(200);
    await health.text();
    await worker.stop();
    expect(upstream.calls).toHaveLength(0);
  });

  it.for([
    { WORKER_AGENT_POLL_ENABLED: "yes" },
    { WORKER_AGENT_POLL_COMPANY_ID: "invalid" },
    { WORKER_AGENT_COMPLIANCE_TIME_ZONE: "America/Invalid" },
    { WORKER_AGENT_COMPLIANCE_LEAD_DAYS: "366" },
    { AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: undefined },
    { APP_ENCRYPTION_KEY: undefined },
  ])(
    "rejects invalid opt-in configuration before startup",
    async (env, { signal }) => {
      const upstream = await fakeRpc(signal);
      const port = await availablePort(signal);
      const worker = startWorker(port, upstream.port, signal, {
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
    },
  );

  it("runs alongside extraction and verifies the exact claim", async (context) => {
    const { signal } = context;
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
    const upstream = await fakeRpc(signal, ({ request, response }) => {
      if (request.path === claim) replyJson(response, null);
      if (request.path === agentClaim) {
        replyJson(response, agentClaimed ? null : receipt);
        agentClaimed = true;
      }
      if (request.path === agentVerify) replyJson(response, { verified: true });
    });
    const port = await availablePort(signal);
    const worker = startWorker(
      port,
      upstream.port,
      signal,
      pollingEnv(upstream.port),
    );
    await worker.ready();
    await upstream.waitForCalls(worker.running, (calls) =>
      [claim, agentVerify].every((path) =>
        calls.some(({ request }) => request.path === path),
      ),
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

  it("fails an interactive queue job under its verified lease", async (context) => {
    const { signal } = context;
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
    const upstream = await fakeRpc(signal, ({ request, response }) => {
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
    const port = await availablePort(signal);
    const worker = startWorker(port, upstream.port, signal, {
      ...pollingEnv(upstream.port),
      WORKER_EXTRACTION_COMPANY_ID: undefined,
    });
    await worker.ready();
    // The next claim shows the worker has completed the settlement attempt.
    await upstream.waitForCalls(worker.running, (calls) => {
      const finished = calls.findIndex(
        ({ request }) => request.path === agentFinish,
      );
      return (
        finished >= 0 &&
        calls
          .slice(finished + 1)
          .some(({ request }) => request.path === agentClaim)
      );
    });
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
