import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { deriveAgentRunGrant } from "@opencharter/core";
import { describe, expect, it } from "vitest";
import { createAgentClosureProposer } from "./index.ts";

const id = (digit: string) =>
  `00000000-0000-4000-8000-${digit.padStart(12, "0")}`;
const companyId = id("1");
const userId = id("2");
const membershipId = id("3");
const runId = id("4");
const obligationId = id("5");
const documentId = id("6");
const versionId = id("7");
const sessionId = id("8");
const actionId = id("9");
const membershipUpdatedAt = "2026-01-01T00:00:00.000001Z";

const request = {
  kind: "interactive",
  task: "compliance_close",
  workspace: "compliance",
  companyId,
  userId,
  membershipId,
  membershipUpdatedAt,
};

function coreGrant(updatedAt = membershipUpdatedAt) {
  const grant = deriveAgentRunGrant(
    {
      companyId,
      userId,
      access: "membership",
      membership: {
        id: membershipId,
        companyId,
        userId,
        role: "member",
        workspace_scopes: ["compliance"],
        updatedAt,
      },
    },
    { ...request, membershipUpdatedAt: updatedAt },
  );
  if (!grant) throw new Error("Invalid fixture grant.");
  return grant;
}

const grant = coreGrant();
const selected = {
  runId,
  sessionId,
  displayedObligation: { id: obligationId, revision: 2 },
  selection: {
    obligationId,
    evidence: { document_id: documentId, document_version_id: versionId },
  },
};

const jwt = (payload: object | string) =>
  [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(
      typeof payload === "string" ? payload : JSON.stringify(payload),
    ).toString("base64url"),
    Buffer.alloc(32, 6).toString("base64url"),
  ].join(".");
const publicKey = "sb_publishable_fictional_test_value";
const serviceKey = jwt({ role: "service_role" });
const claims = {
  sub: userId,
  role: "authenticated",
  is_anonymous: false,
  session_id: sessionId,
};
const userBearer = (overrides: object = {}) =>
  jwt({ ...claims, exp: Math.floor(Date.now() / 1000) + 60, ...overrides });

function send(response: ServerResponse, body: unknown) {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
}

function startFixture({
  onAuth,
  onRead,
  onProposal,
  timeoutMs,
}: {
  onAuth?: (response: ServerResponse, sequence: number) => void;
  onRead?: (response: ServerResponse, sequence: number) => void;
  onProposal?: (
    response: ServerResponse,
    sequence: number,
    row: Record<string, unknown>,
  ) => void;
  timeoutMs?: number;
} = {}) {
  const trace: string[] = [];
  const posts: object[] = [];
  const runChecks: unknown[] = [];
  const proposalConnections = new Set<Socket>();
  const secretsScoped: boolean[] = [];
  const tokens: string[] = [];
  const now = Date.now();
  const createdAt = new Date(now - 60_000).toISOString();
  const proposedAt = new Date(now - 1000)
    .toISOString()
    .replace("Z", "123+00:00");
  const expiresAt = new Date(now - 1000 + 86_400_000)
    .toISOString()
    .replace("Z", "123+00:00");
  const row = {
    company_id: companyId,
    action_id: actionId,
    run_id: runId,
    actor_id: userId,
    membership_id: membershipId,
    membership_updated_at: "2026-01-01T00:00:00.000001+00:00",
    effect: "close_obligation",
    obligation_id: obligationId,
    obligation_revision: 2,
    evidence_document_id: documentId,
    evidence_document_version_id: versionId,
    proposed_at: proposedAt,
    expires_at: expiresAt,
  };

  let auths = 0;
  let reads = 0;
  const server = createServer(async (incoming, response) => {
    const proposal = incoming.url === "/rest/v1/rpc/propose_obligation_closure";
    const auth = incoming.url === "/auth/v1/user";
    const read = incoming.url === "/rest/v1/rpc/read_agent_run";
    trace.push(proposal ? "proposal" : auth ? "auth" : read ? "run" : "other");
    secretsScoped.push(
      proposal
        ? incoming.headers.apikey === serviceKey &&
            incoming.headers.authorization === `Bearer ${serviceKey}`
        : incoming.headers.apikey === publicKey &&
            incoming.headers.authorization !== `Bearer ${serviceKey}`,
    );
    if (!proposal) tokens.push(incoming.headers.authorization ?? "");
    if (auth) {
      auths++;
      if (onAuth) onAuth(response, auths);
      else send(response, { id: userId, is_anonymous: false });
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    if (read) {
      runChecks.push(JSON.parse(body));
      reads++;
      if (onRead) onRead(response, reads);
      else {
        send(response, [
          {
            run_id: runId,
            workspace_scope: "compliance",
            task: "compliance_close",
            status: "running",
            created_at: createdAt,
          },
        ]);
      }
      return;
    }
    if (!proposal) {
      response.writeHead(404).end();
      return;
    }
    proposalConnections.add(incoming.socket);
    posts.push(JSON.parse(body) as object);
    if (onProposal) onProposal(response, posts.length, row);
    else send(response, [row]);
  });
  server.listen(0, "127.0.0.1");

  return {
    trace,
    posts,
    runChecks,
    proposalConnections,
    secretsScoped,
    tokens,
    async adapter() {
      if (!server.listening) await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error();
      const proposer = createAgentClosureProposer({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
          SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        },
        timeoutMs,
      });
      if (!proposer) throw new Error();
      return proposer;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("private closure proposal transport", () => {
  it("checks fresh authority around two exact requests and releases the original receipt", async () => {
    const fixture = startFixture();
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      const token = userBearer();
      const result = await proposer.submit(grant, prepared, token);
      expect(Object.isFrozen(result)).toBe(true);
      expect(result).toMatchObject({
        action_id: actionId,
        requestId: prepared.requestId,
        effect: "close_obligation",
      });
      expect(fixture.trace).toEqual([
        "auth",
        "run",
        "proposal",
        "proposal",
        "auth",
        "run",
      ]);
      expect(fixture.secretsScoped.every(Boolean)).toBe(true);
      expect(fixture.tokens.every((value) => value === `Bearer ${token}`)).toBe(
        true,
      );
      const binding = {
        p_company_id: companyId,
        p_actor_id: userId,
        p_membership_id: membershipId,
        p_membership_updated_at: membershipUpdatedAt,
        p_run_id: runId,
      };
      const runCheck = {
        ...binding,
        p_workspace_scope: "compliance",
        p_task: "compliance_close",
      };
      const proposal = {
        ...binding,
        p_verified_claims: claims,
        p_request_id: prepared.requestId,
        p_obligation_id: obligationId,
        p_obligation_revision: 2,
        p_evidence_document_id: documentId,
        p_evidence_document_version_id: versionId,
      };
      expect(fixture.runChecks).toEqual([runCheck, runCheck]);
      expect(fixture.posts).toEqual([proposal, proposal]);
      expect(fixture.proposalConnections.size).toBe(2);
    } finally {
      await fixture.close();
    }
  });

  it("verifies a bearer with fractional user metadata and submits only the bound claims", async () => {
    const fixture = startFixture();
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      const token = userBearer({
        user_metadata: { score: 1.25, preferences: [{ exp: 0.75 }] },
      });
      await expect(
        proposer.submit(grant, prepared, token),
      ).resolves.toMatchObject({ action_id: actionId });
      expect(fixture.trace).toEqual([
        "auth",
        "run",
        "proposal",
        "proposal",
        "auth",
        "run",
      ]);
      expect(fixture.tokens).toEqual(Array(4).fill(`Bearer ${token}`));
      expect(fixture.posts).toHaveLength(2);
      for (const post of fixture.posts) {
        expect(post).toHaveProperty("p_verified_claims", claims);
      }
    } finally {
      await fixture.close();
    }
  });

  it("rejects duplicate JWT members and noninteger wire expiry before Auth", async () => {
    const fixture = startFixture();
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      const expiry = Math.floor(Date.now() / 1000) + 60;
      const base = JSON.stringify(claims).slice(0, -1);
      const ambiguous = [
        `{"session_\\u0069d":"${id("99")}",${base.slice(1)},"exp":${expiry}}`,
        `${base},"exp":${expiry},"user_metadata":{"score":1.25,"score":2.5}}`,
      ];
      for (const payload of ambiguous) {
        await expect(
          proposer.submit(grant, prepared, jwt(payload)),
        ).rejects.toMatchObject({ code: "unavailable" });
      }
      for (const value of [`${expiry}.5`, `${expiry}.000000001`]) {
        await expect(
          proposer.submit(grant, prepared, jwt(`${base},"exp":${value}}`)),
        ).rejects.toMatchObject({ code: "denied" });
      }
      expect(fixture.trace).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it("confirms concurrent deliveries independently", async () => {
    const fixture = startFixture();
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      const [first, second] = await Promise.all([
        proposer.submit(grant, prepared, userBearer()),
        proposer.submit(grant, prepared, userBearer()),
      ]);
      expect(first).toEqual(second);
      expect(fixture.posts).toEqual(Array(4).fill(fixture.posts[0]));
    } finally {
      await fixture.close();
    }
  });

  it.each([1, 2])("retries exactly after lost reply %i", async (lost) => {
    const fixture = startFixture({
      onProposal(response, sequence, row) {
        if (sequence === lost) response.destroy();
        else send(response, [row]);
      },
    });
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      await expect(
        proposer.submit(grant, prepared, userBearer()),
      ).rejects.toMatchObject({ code: "unavailable" });
      const restarted = await fixture.adapter();
      const restored: unknown = JSON.parse(JSON.stringify(prepared));
      await expect(
        restarted.submit(grant, restored, userBearer()),
      ).resolves.toMatchObject({ action_id: actionId });
      expect(fixture.posts).toEqual(Array(lost + 2).fill(fixture.posts[0]));
    } finally {
      await fixture.close();
    }
  });

  it("checks the displayed selection, session and original grant before opening a connection", async () => {
    const fixture = startFixture();
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      expect(() =>
        proposer.prepare(grant, {
          ...selected,
          displayedObligation: { id: id("99"), revision: 2 },
        }),
      ).toThrow("The closure proposal request is invalid.");
      expect(() =>
        proposer.prepare(grant, {
          ...selected,
          selection: {
            tool: "propose_close_obligation",
            input: selected.selection,
          },
        }),
      ).toThrow("The closure proposal request is invalid.");
      await expect(
        proposer.submit(
          grant,
          { ...prepared, p_effect: "close" },
          userBearer(),
        ),
      ).rejects.toMatchObject({ code: "invalid" });
      await expect(
        proposer.submit(grant, prepared, userBearer({ session_id: id("99") })),
      ).rejects.toMatchObject({ code: "denied" });
      await expect(
        proposer.submit(
          grant,
          { ...prepared, companyId: id("99") },
          userBearer(),
        ),
      ).rejects.toMatchObject({ code: "denied" });
      const changed = coreGrant("2026-01-01T00:00:00.000002Z");
      await expect(
        proposer.submit(changed, prepared, userBearer()),
      ).rejects.toMatchObject({ code: "denied" });
      expect(fixture.trace).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it.each([
    { company_id: id("99") },
    { run_id: id("99") },
    { actor_id: id("99") },
    { membership_id: id("99") },
    { membership_updated_at: "2026-01-01T00:00:00.000002+00:00" },
    { obligation_revision: 3 },
    { evidence_document_version_id: id("99") },
    { effect: "execute" },
    { expires_at: "2026-01-01T00:00:00Z" },
    { request_id: id("99") },
  ])("rejects a receipt with incompatible fields %#", async (change) => {
    const fixture = startFixture({
      onProposal(response, _sequence, row) {
        send(response, [{ ...row, ...change }]);
      },
    });
    try {
      const proposer = await fixture.adapter();
      await expect(
        proposer.submit(grant, proposer.prepare(grant, selected), userBearer()),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(fixture.posts).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  });

  it("rejects duplicate members before JSON normalization", async () => {
    const fixture = startFixture({
      onProposal(response, _sequence, row) {
        response.setHeader("Content-Type", "application/json");
        response.end(
          `[{"company_id":"${id("99")}",${JSON.stringify(row).slice(1)}]`,
        );
      },
    });
    try {
      const proposer = await fixture.adapter();
      await expect(
        proposer.submit(grant, proposer.prepare(grant, selected), userBearer()),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(fixture.posts).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  });

  it("rejects ambiguous Auth identity before contacting either RPC", async () => {
    const fixture = startFixture({
      onAuth(response) {
        response.setHeader("Content-Type", "application/json");
        response.end(
          `{"id":"${id("99")}","id":"${userId}","is_anonymous":false}`,
        );
      },
    });
    try {
      const proposer = await fixture.adapter();
      await expect(
        proposer.submit(grant, proposer.prepare(grant, selected), userBearer()),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(fixture.trace).toEqual(["auth"]);
    } finally {
      await fixture.close();
    }
  });

  it("rejects rollback headers and a different ID on a retry without rollback headers", async () => {
    const rollback = startFixture({
      onProposal(response, _sequence, row) {
        response.setHeader("Preference-Applied", ["tx=commit", "tx=rollback"]);
        send(response, [row]);
      },
    });
    const conflicting = startFixture({
      onProposal(response, sequence, row) {
        const reply = sequence === 1 ? row : { ...row, action_id: id("99") };
        send(response, [reply]);
      },
    });
    try {
      const first = await rollback.adapter();
      const second = await conflicting.adapter();
      await expect(
        first.submit(grant, first.prepare(grant, selected), userBearer()),
      ).rejects.toMatchObject({ code: "unavailable" });
      await expect(
        second.submit(grant, second.prepare(grant, selected), userBearer()),
      ).rejects.toMatchObject({ code: "conflict" });
      expect(rollback.posts).toHaveLength(1);
      expect(conflicting.posts).toHaveLength(2);
    } finally {
      await Promise.all([rollback.close(), conflicting.close()]);
    }
  });

  it("withholds the PostgREST evidence error and stops before confirmation", async () => {
    const fixture = startFixture({
      onProposal(response) {
        response.statusCode = 500;
        send(response, {
          code: "P0002",
          details: null,
          hint: null,
          message: "Compliance evidence version unavailable",
        });
      },
    });
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      const result = proposer.submit(grant, prepared, userBearer());
      await expect(result).rejects.toMatchObject({
        code: "unavailable",
        message: "The closure proposal could not be verified.",
      });
      await expect(result).rejects.not.toHaveProperty("cause");
      expect(fixture.trace).toEqual(["auth", "run", "proposal"]);
      expect(fixture.posts).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  });

  it("withholds proposal refusal details and rejects access loss after confirmation", async () => {
    const privileged = startFixture({
      onProposal(response) {
        response.writeHead(403).end("synthetic privileged evidence detail");
      },
    });
    const revoked = startFixture({
      onAuth(response, sequence) {
        if (sequence === 1) send(response, { id: userId, is_anonymous: false });
        else response.writeHead(401).end("synthetic session detail");
      },
    });
    try {
      const first = await privileged.adapter();
      const second = await revoked.adapter();
      for (const proposer of [first, second]) {
        const prepared = proposer.prepare(grant, selected);
        await expect(
          proposer.submit(grant, prepared, userBearer()),
        ).rejects.toMatchObject({
          code: "denied",
          message: "Closure proposal access was denied.",
        });
      }
      expect(privileged.posts).toHaveLength(1);
      expect(revoked.posts).toHaveLength(2);
    } finally {
      await Promise.all([privileged.close(), revoked.close()]);
    }
  });

  it("withholds a receipt when confirmation stalls or the caller cancels", async () => {
    const cancel = new AbortController();
    const fixture = startFixture({
      timeoutMs: 500,
      onProposal(response, sequence, row) {
        if (sequence === 1) send(response, [row]);
        if (sequence === 3) cancel.abort("synthetic cancellation reason");
      },
    });
    try {
      const proposer = await fixture.adapter();
      const prepared = proposer.prepare(grant, selected);
      await expect(
        proposer.submit(grant, prepared, userBearer()),
      ).rejects.toMatchObject({ code: "timeout" });
      await expect(
        proposer.submit(grant, prepared, userBearer(), cancel.signal),
      ).rejects.toMatchObject({
        code: "cancelled",
        message: "The closure proposal request was cancelled.",
      });
    } finally {
      await fixture.close();
    }
  });
});
