import type { AgentWireRequest } from "@opencharter/core";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createAgentWorkerTransport } from "./transport.ts";

vi.mock("server-only", () => ({}));
vi.mock("@opencharter/core/server/agent-network-diagnostics", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});
vi.mock("./run/index.ts", async () => {
  const { AgentRunError } = await import("./run/transport.ts");
  return { AgentRunError };
});

const id = (digit: string) => digit.repeat(8) + "-0000-4000-8000-000000000000";

const submission: AgentWireRequest = {
  version: 1,
  binding: {
    requestId: id("1"),
    runId: id("2"),
    run: {
      kind: "interactive",
      companyId: id("3"),
      userId: id("4"),
      membershipId: id("5"),
      membershipUpdatedAt: "2026-01-01T00:00:00.000001Z",
      workspace: "compliance",
      task: "compliance_obligations",
    },
  },
  command: {
    task: "compliance_obligations",
    question: "Review fixture dates?",
  },
};

function createUntrustedPeer(onRequest: () => void) {
  const directory = mkdtempSync(join(tmpdir(), "opencharter-agent-tls-"));
  const keyFile = join(directory, "key.pem");
  const certFile = join(directory, "cert.pem");
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        keyFile,
        "-out",
        certFile,
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ],
      { stdio: "ignore", timeout: 2000 },
    );
    const cert = readFileSync(certFile);
    const key = readFileSync(keyFile);
    try {
      return createServer({ key, cert }, (_, response) => {
        onRequest();
        response.writeHead(204).end();
      });
    } finally {
      key.fill(0);
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

afterEach(() => vi.unstubAllEnvs());

it("rejects an untrusted worker before sending the request", async () => {
  let requests = 0;
  let connections = 0;
  const peer = createUntrustedPeer(() => requests++);
  peer.on("connection", () => connections++);

  try {
    await once(peer.listen(0, "127.0.0.1"), "listening");
    const address = peer.address();
    if (!address || typeof address === "string") throw new Error("unavailable");
    vi.stubEnv("VAULT_WORKER_ORIGIN", "https://127.0.0.1:" + address.port);
    vi.stubEnv("WORKER_SECRET", "x".repeat(32));
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");

    await expect(
      createAgentWorkerTransport()(
        submission,
        "Bearer fixture.claims.signature",
        id("6"),
        undefined,
        AbortSignal.timeout(2000),
      ),
    ).rejects.toMatchObject({ code: "unavailable", message: "unavailable" });
    expect(connections).toBe(1);
    expect(requests).toBe(0);
  } finally {
    await new Promise<void>((resolve) => peer.close(() => resolve()));
  }
});
