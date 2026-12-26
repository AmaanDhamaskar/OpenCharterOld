import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { createHistoryTransport } from "./history/access/transport.ts";
import { createInvocationTransport } from "./invocations/transport.ts";
import { createJournalTransport } from "./journal/transport.ts";
import { createClosureTransport } from "./proposals/transport.ts";
import { createComplianceTransport } from "./readers/compliance/transport.ts";
import { createSelectionTransport } from "./readers/vault-selection/transport.ts";
import { createSweepFindingRpc } from "./sweeps/finding-rpc.ts";

function credential(role: "anon" | "service_role") {
  return [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify({ role })).toString("base64url"),
    Buffer.alloc(32).toString("base64url"),
  ].join(".");
}

function configured<T>(client: T | null): T {
  if (!client) throw new Error("Test gateway setup failed.");
  return client;
}

it("guards direct Agent RPCs after the transports are configured", async () => {
  const calls: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    request.resume();
    calls.push(request.url);
    response.writeHead(200, { "Content-Type": "application/json" }).end("[]");
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const url = `http://127.0.0.1:${address.port}`;
    const env = {
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: credential("anon"),
      SUPABASE_SERVICE_ROLE_KEY: credential("service_role"),
      AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
    };
    const history = configured(createHistoryTransport(env));
    const invocations = configured(createInvocationTransport(env));
    const journal = configured(createJournalTransport(env));
    const proposals = configured(createClosureTransport(env));
    const compliance = configured(createComplianceTransport(env));
    const vaultSelection = configured(createSelectionTransport(env));
    const findings = configured(createSweepFindingRpc(env));
    const scope = { p_company_id: randomUUID() };
    const lease = {
      ...scope,
      p_run_id: randomUUID(),
      p_job_id: randomUUID(),
      p_lease_token: randomUUID(),
    };
    const signal = new AbortController().signal;
    const check = () => signal.throwIfAborted();
    const activity = { signal, check };
    const bearer = "fictional-user-bearer";
    const dispatch = [
      () => history.rpc("binding", scope, signal),
      () =>
        invocations(
          { operation: "acquire", args: { ...lease, p_fence: randomUUID() } },
          signal,
          check,
        ),
      () => journal.rpc("manifest", scope, 1, signal, check),
      () => proposals.propose(scope, activity),
      () => compliance.readRun(bearer, scope, signal),
      () => vaultSelection("status", bearer, signal, undefined, scope),
      () =>
        findings(
          {
            operation: "preview",
            args: {
              ...lease,
              p_fact: {
                workspace: "compliance",
                kind: "manual_deadline",
                source_id: randomUUID(),
                fact_key: "fictional-fact",
                fact_version: "1:2026-01-02",
                deadline_state: "approaching",
              },
            },
          },
          signal,
        ),
    ];

    vi.stubEnv("SSLKEYLOGFILE", "fictional-keylog-path");
    for (const request of dispatch) {
      await expect(request()).rejects.toThrow("Agent RPC is unavailable.");
    }
    expect(calls).toHaveLength(0);

    vi.unstubAllEnvs();
    for (const request of dispatch) await request();
    expect(calls).toEqual([
      "/rest/v1/rpc/verify_agent_history_binding",
      "/rest/v1/rpc/acquire_agent_invocation",
      "/rest/v1/rpc/read_agent_run_manifest",
      "/rest/v1/rpc/propose_obligation_closure",
      "/rest/v1/rpc/read_agent_run",
      "/rest/v1/rpc/get_document_extraction_status",
      "/rest/v1/rpc/check_sweep_finding",
    ]);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});
