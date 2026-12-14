import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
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

type RpcCall = {
  method: string | undefined;
  path: string | undefined;
  args: unknown;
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
        const call = {
          method: request.method,
          path: request.url,
          args: JSON.parse(body) as unknown,
          response,
        };
        calls.push(call);
        reply(call);
      });
    }),
  );
  return { calls, port };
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
      await expect(health.json()).resolves.toEqual({ status: "ok" });
      await delay(1_100);
      await worker.stop("SIGINT");
      expect(upstream.calls).toEqual([]);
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
      expect(upstream.calls).toEqual([]);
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
    await expect(response.text()).resolves.toBe("occupied");
    expect(upstream.calls).toEqual([]);
  });

  it("claims after binding, aborts an active source read and resumes on restart", async () => {
    const status: number[] = [];
    let nextLease = lease(companyId, 1);
    const upstream = await fakeRpc((call) => {
      if (call.path !== claim) return;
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
      await worker.ready(() => expect(upstream.calls).toHaveLength(start + 2));
      const [claimCall, readCall] = upstream.calls.slice(start);
      expect(claimCall).toEqual({
        method: "POST",
        path: claim,
        args: { p_company_id: companyId },
        response: expect.anything(),
      });
      expect(readCall).toEqual({
        method: "POST",
        path: read,
        args: {
          p_company_id: companyId,
          p_document_id: documentId,
          p_version_id: versionId,
          p_attempt: attempt,
        },
        response: expect.anything(),
      });
      const readClosed = once(readCall.response, "close", {
        signal: AbortSignal.timeout(3_000),
      });
      await Promise.all([worker.stop(), readClosed]);
      worker.expectOutput({ stderr: "" });
      expect(upstream.calls).toHaveLength(start + 2);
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
    await vi.waitFor(() => expect(upstream.calls).toHaveLength(2), 4_000);
    await worker.stop();
    expect(upstream.calls.map((call) => [call.path, call.args])).toEqual([
      [claim, { p_company_id: companyId }],
      [claim, { p_company_id: companyId }],
    ]);
  });
});
