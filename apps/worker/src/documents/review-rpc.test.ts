import { randomBytes } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createReviewRpc } from "./review-rpc.ts";
import { createVaultServiceRpc, type VaultRpcInput } from "./service-rpc.ts";

const servers: Server[] = [];
const companyId = "10000000-0000-4000-8000-00000000000a";
const actorId = "20000000-0000-4000-8000-00000000000b";
const otherActorId = "20000000-0000-4000-8000-00000000000c";
const documentId = "30000000-0000-4000-8000-00000000000d";
const nextDocumentId = "30000000-0000-4000-8000-00000000000e";
const versionId = "40000000-0000-4000-8000-00000000000f";
const otherVersionId = "40000000-0000-4000-8000-000000000010";
const historicalVersionId = "40000000-0000-4000-8000-000000000013";
const decisionId = "50000000-0000-4000-8000-000000000011";
const otherDecisionId = "50000000-0000-4000-8000-000000000012";
const createdAt = "2026-12-13T09:31:45.867123+00:00";
const identity = { companyId, userId: actorId };
const source = { p_document_id: documentId, p_version_id: versionId };
const versionWire = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: versionId,
};
const signal = new AbortController().signal;
const unavailable = { ok: false, error: "unavailable" };
const malformed = { ok: false, error: "malformed" };
const inaccessible = { ok: false, error: "inaccessible" };
const serviceCredential = [
  Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
  Buffer.from('{"role":"service_role"}').toString("base64url"),
  randomBytes(32).toString("base64url"),
].join(".");

function envelope(bytes: number) {
  return {
    formatVersion: 1 as const,
    nonce: "A".repeat(16),
    ciphertext: Buffer.alloc(bytes).toString("base64url"),
    tag: "A".repeat(22),
  };
}

const wrappedKey = { ...envelope(32), masterKeyVersion: 1 };
const statusWire = {
  ...versionWire,
  is_current: true,
  status: "ready",
  page_count: 2,
  proposal_count: 2,
  has_pdf: true,
};
const derivativeFields = {
  ...versionWire,
  encrypted_payload: envelope(33),
  wrapped_key: wrappedKey,
  page_count: 2,
  text_status: "text",
};
const reviewWire = {
  ...derivativeFields,
  derivative: "suggestions",
  proposal_count: 2,
};
const searchWire = {
  ...derivativeFields,
  derivative: "text",
  title: "Fictional charter",
};
const decisionFields = {
  decision_id: decisionId,
  proposal_index: 0,
  action: "correct",
  actor_id: actorId,
  created_at: createdAt,
};
const decisionEntry = {
  ...decisionFields,
  actor_id: otherActorId,
  decision_envelope: envelope(3),
};
const decisionsWire = {
  ...versionWire,
  wrapped_key: wrappedKey,
  decisions: [
    decisionEntry,
    {
      ...decisionEntry,
      decision_id: otherDecisionId,
      proposal_index: 1,
      action: "dismiss",
    },
  ],
};
const recordWire = { ...versionWire, ...decisionFields };
const decision = {
  ...source,
  p_decision_id: decisionId,
  p_proposal_index: 0,
  p_action: "correct" as const,
  p_decision_envelope: envelope(3),
};
const candidate = {
  document_id: documentId,
  document_version_id: versionId,
};
const nextCandidate = {
  document_id: nextDocumentId,
  document_version_id: otherVersionId,
};
const candidatesWire = {
  company_id: companyId,
  items: [candidate, nextCandidate],
  next_after_document_id: nextDocumentId,
};
const page = { p_after_document_id: null, p_limit: 2 };

async function listen(listener: RequestListener, timeoutMs?: number) {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const rpc = createVaultServiceRpc(
    {
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SERVICE_ROLE_KEY: serviceCredential,
    },
    timeoutMs,
  );
  if (!rpc) throw new Error("Expected a configured loopback client.");
  return rpc;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

type Request = { path: string | undefined; body: Record<string, unknown> };
async function fixture(
  reply: (request: Request) => { data: unknown; status?: number },
) {
  const requests: Request[] = [];
  const safeHeaders: boolean[] = [];
  const client = await listen(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const entry = {
      path: request.url,
      body: JSON.parse(bytes.toString("utf8")),
    };
    requests.push(entry);
    safeHeaders.push(
      request.method === "POST" &&
        request.headers.authorization === `Bearer ${serviceCredential}` &&
        request.headers.apikey === serviceCredential &&
        request.headers.cookie === undefined &&
        request.headers["accept-encoding"] === "identity" &&
        request.headers["cache-control"] === "no-store" &&
        request.headers["content-length"] === String(bytes.byteLength),
    );
    const { data, status = 200 } = reply(entry);
    response
      .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify(data));
  });
  return { requests, safeHeaders, client, rpc: createReviewRpc(client) };
}

describe("worker review RPC", () => {
  it("sends the approved wire arguments and accepts the exact SQL receipt for each operation", async () => {
    const responses = {
      get_document_extraction_status: statusWire,
      read_document_term_decisions: decisionsWire,
      list_document_search_candidates: candidatesWire,
      record_document_term_decision: recordWire,
    };
    const { rpc, requests, safeHeaders } = await fixture(({ path, body }) => ({
      data: path?.endsWith("/read_document_extraction_derivative")
        ? body.p_purpose === "search"
          ? searchWire
          : reviewWire
        : responses[path?.split("/").at(-1) as keyof typeof responses],
    }));

    expect(await rpc.getStatus(identity, source, signal)).toEqual({
      ok: true,
      data: statusWire,
    });
    expect(
      await rpc.readReviewDerivative(identity, source, "suggestions", signal),
    ).toEqual({ ok: true, data: reviewWire });
    expect(await rpc.readDecisions(identity, source, signal)).toEqual({
      ok: true,
      data: decisionsWire,
    });
    expect(await rpc.listSearchCandidates(identity, page, signal)).toEqual({
      ok: true,
      data: candidatesWire,
    });
    expect(await rpc.readSearchText(identity, source, signal)).toEqual({
      ok: true,
      data: searchWire,
    });
    expect(await rpc.recordDecision(identity, decision, signal)).toEqual({
      ok: true,
      data: recordWire,
    });

    const wireScope = { p_company_id: companyId, p_actor_id: actorId };
    expect(requests).toEqual([
      {
        path: "/rest/v1/rpc/get_document_extraction_status",
        body: { ...wireScope, ...source },
      },
      {
        path: "/rest/v1/rpc/read_document_extraction_derivative",
        body: {
          ...wireScope,
          ...source,
          p_purpose: "review",
          p_derivative: "suggestions",
        },
      },
      {
        path: "/rest/v1/rpc/read_document_term_decisions",
        body: { ...wireScope, ...source },
      },
      {
        path: "/rest/v1/rpc/list_document_search_candidates",
        body: { ...wireScope, ...page },
      },
      {
        path: "/rest/v1/rpc/read_document_extraction_derivative",
        body: {
          ...wireScope,
          ...source,
          p_purpose: "search",
          p_derivative: "text",
        },
      },
      {
        path: "/rest/v1/rpc/record_document_term_decision",
        body: { ...wireScope, ...decision },
      },
    ]);
    expect(safeHeaders).toEqual(Array(6).fill(true));
  });

  it("accepts historical text for review and denies search for the same version", async () => {
    const historicalSource = { ...source, p_version_id: historicalVersionId };
    const historicalStatus = {
      ...statusWire,
      document_version_id: historicalVersionId,
      is_current: false,
    };
    const historicalText = {
      ...derivativeFields,
      document_version_id: historicalVersionId,
      derivative: "text",
      proposal_count: historicalStatus.proposal_count,
    };
    const statusPath = "/rest/v1/rpc/get_document_extraction_status";
    const derivativePath = "/rest/v1/rpc/read_document_extraction_derivative";
    const { rpc, requests } = await fixture(({ path, body }) => {
      if (path === statusPath) return { data: historicalStatus };
      if (body.p_purpose === "review") return { data: historicalText };
      return { status: 404, data: { code: "P0002" } };
    });

    expect(await rpc.getStatus(identity, historicalSource, signal)).toEqual({
      ok: true,
      data: historicalStatus,
    });
    expect(
      await rpc.readReviewDerivative(
        identity,
        historicalSource,
        "text",
        signal,
      ),
    ).toEqual({ ok: true, data: historicalText });
    expect(
      await rpc.readSearchText(identity, historicalSource, signal),
    ).toEqual(inaccessible);

    const wireScope = { p_company_id: companyId, p_actor_id: actorId };
    const wireSource = { ...wireScope, ...historicalSource };
    expect(requests).toEqual([
      { path: statusPath, body: wireSource },
      {
        path: derivativePath,
        body: { ...wireSource, p_purpose: "review", p_derivative: "text" },
      },
      {
        path: derivativePath,
        body: { ...wireSource, p_purpose: "search", p_derivative: "text" },
      },
    ]);
  });

  it.each([
    {
      status: "queued",
      page_count: null,
      proposal_count: null,
      has_pdf: false,
    },
    {
      status: "failed",
      page_count: null,
      proposal_count: null,
      has_pdf: false,
    },
    {
      status: "unavailable",
      page_count: null,
      proposal_count: null,
      has_pdf: false,
    },
    { status: "empty", page_count: 256, proposal_count: 0, has_pdf: true },
    { status: "ready", page_count: 1, proposal_count: 0, has_pdf: false },
  ])(
    "accepts SQL status $status with its applicable counts",
    async (fields) => {
      const data = { ...statusWire, ...fields };
      const { rpc } = await fixture(() => ({ data }));
      expect(await rpc.getStatus(identity, source, signal)).toEqual({
        ok: true,
        data,
      });
    },
  );

  it("accepts empty decisions, a scanned review derivative and search pages ending at a null cursor", async () => {
    const noDecisions = { ...decisionsWire, decisions: [] };
    const scanned = {
      ...reviewWire,
      text_status: "scanned",
      proposal_count: 0,
      encrypted_payload: envelope(2),
    };
    const noCandidates = {
      ...candidatesWire,
      items: [],
      next_after_document_id: null,
    };
    const finalCandidates = { ...noCandidates, items: [nextCandidate] };
    const { rpc, requests } = await fixture(({ path, body }) => {
      if (path?.endsWith("read_document_term_decisions"))
        return { data: noDecisions };
      if (path?.endsWith("read_document_extraction_derivative"))
        return { data: scanned };
      return {
        data:
          body.p_after_document_id === documentId
            ? finalCandidates
            : noCandidates,
      };
    });
    expect(await rpc.readDecisions(identity, source, signal)).toEqual({
      ok: true,
      data: noDecisions,
    });
    expect(
      await rpc.readReviewDerivative(identity, source, "suggestions", signal),
    ).toEqual({ ok: true, data: scanned });
    expect(await rpc.listSearchCandidates(identity, page, signal)).toEqual({
      ok: true,
      data: noCandidates,
    });
    expect(
      await rpc.listSearchCandidates(
        identity,
        { ...page, p_after_document_id: documentId.toUpperCase() },
        signal,
      ),
    ).toEqual({ ok: true, data: finalCandidates });
    expect(requests[3].body.p_after_document_id).toBe(documentId);
  });

  it.each([
    { ...statusWire, status: "running" },
    { ...statusWire, is_current: null },
    { ...statusWire, page_count: null },
    { ...statusWire, page_count: 257 },
    { ...statusWire, proposal_count: 129 },
    { ...statusWire, proposal_count: 0.5 },
    { ...statusWire, status: "empty" },
    { ...statusWire, status: "queued" },
    { ...statusWire, status: "failed", page_count: null, proposal_count: null },
    { ...statusWire, privileged: false },
  ])("rejects inconsistent status fields", async (data) => {
    const { rpc } = await fixture(() => ({ data }));
    expect(await rpc.getStatus(identity, source, signal)).toEqual(unavailable);
  });

  it.each([
    { company_id: otherActorId },
    { document_id: nextDocumentId },
    { document_version_id: otherVersionId },
    { document_version_id: versionId.toUpperCase() },
  ])(
    "rejects swapped or noncanonical version identity $company_id$document_id$document_version_id",
    async (ids) => {
      const receipts = [
        statusWire,
        reviewWire,
        decisionsWire,
        searchWire,
        recordWire,
      ];
      const { rpc } = await fixture(() => ({
        data: { ...receipts.shift(), ...ids },
      }));
      expect(await rpc.getStatus(identity, source, signal)).toEqual(
        unavailable,
      );
      expect(
        await rpc.readReviewDerivative(identity, source, "suggestions", signal),
      ).toEqual(unavailable);
      expect(await rpc.readDecisions(identity, source, signal)).toEqual(
        unavailable,
      );
      expect(await rpc.readSearchText(identity, source, signal)).toEqual(
        unavailable,
      );
      expect(await rpc.recordDecision(identity, decision, signal)).toEqual(
        unavailable,
      );
    },
  );

  it("accepts one byte for PDF and preserves separation of purpose and derivative", async () => {
    const pdf = {
      ...reviewWire,
      derivative: "pdf",
      encrypted_payload: envelope(1),
    };
    const { rpc } = await fixture(() => ({ data: pdf }));
    expect(
      await rpc.readReviewDerivative(identity, source, "pdf", signal),
    ).toEqual({ ok: true, data: pdf });
    expect(
      await rpc.readReviewDerivative(identity, source, "text", signal),
    ).toEqual(unavailable);
    expect(await rpc.readSearchText(identity, source, signal)).toEqual(
      unavailable,
    );
    const { rpc: searchRpc } = await fixture(() => ({ data: searchWire }));
    expect(
      await searchRpc.readReviewDerivative(identity, source, "text", signal),
    ).toEqual(unavailable);
  });

  it.each([
    { ...searchWire, text_status: "scanned" },
    { ...searchWire, derivative: "pdf" },
    { ...searchWire, proposal_count: 2 },
    { ...searchWire, title: " \n" },
    { ...searchWire, title: "📄".repeat(256) },
    { ...searchWire, encrypted_payload: envelope(2) },
    { ...searchWire, wrapped_key: { ...wrappedKey, masterKeyVersion: 0 } },
    { ...searchWire, wrapped_key: { ...wrappedKey, extra: true } },
    {
      ...searchWire,
      wrapped_key: { ...wrappedKey, ciphertext: "A".repeat(42) + "B" },
    },
  ])("rejects illegal search receipt fields", async (data) => {
    const { rpc } = await fixture(() => ({ data }));
    expect(await rpc.readSearchText(identity, source, signal)).toEqual(
      unavailable,
    );
  });

  it.each([
    { ...reviewWire, title: "Fictional charter" },
    { ...reviewWire, proposal_count: 0 },
    { ...reviewWire, encrypted_payload: envelope(2) },
    { ...reviewWire, derivative: "pdf", encrypted_payload: envelope(0) },
    { ...reviewWire, text_status: "scanned" },
  ])(
    "rejects derivative counts and ciphertext that disagree with the review receipt",
    async (data) => {
      const { rpc } = await fixture(() => ({ data }));
      expect(
        await rpc.readReviewDerivative(
          identity,
          source,
          data.derivative === "pdf" ? "pdf" : "suggestions",
          signal,
        ),
      ).toEqual(unavailable);
    },
  );

  it.each([
    { formatVersion: 2 },
    { nonce: "A".repeat(15) },
    { tag: "A".repeat(21) + "B" },
    { ciphertext: "AA=" },
    { ciphertext: "AAAAB" },
    { ciphertext: "AAAAAB" },
    { ciphertext: "AAAAAAB" },
    { ciphertext: "AAAA\n" },
    { plaintext: "synthetic diagnostic" },
  ])(
    "rejects invalid encrypted framing in both requests and receipts",
    async (fields) => {
      const encrypted = { ...envelope(3), ...fields };
      const { rpc, requests } = await fixture(() => ({
        data: { ...reviewWire, encrypted_payload: encrypted },
      }));
      expect(
        await rpc.recordDecision(
          identity,
          { ...decision, p_decision_envelope: encrypted } as typeof decision,
          signal,
        ),
      ).toEqual(malformed);
      expect(requests).toHaveLength(0);
      expect(
        await rpc.readReviewDerivative(identity, source, "suggestions", signal),
      ).toEqual(unavailable);
    },
  );

  it.each([2, 16_384, 16_385])(
    "enforces decision ciphertext bounds for %d bytes in both directions",
    async (bytes) => {
      const sealed = envelope(bytes);
      const data = {
        ...decisionsWire,
        decisions: [{ ...decisionEntry, decision_envelope: sealed }],
      };
      const { rpc, requests } = await fixture(({ path }) => ({
        data: path?.endsWith("/record_document_term_decision")
          ? recordWire
          : data,
      }));
      const valid = bytes === 16_384;
      expect(
        await rpc.recordDecision(
          identity,
          { ...decision, p_decision_envelope: sealed },
          signal,
        ),
      ).toEqual(valid ? { ok: true, data: recordWire } : malformed);
      expect(requests).toHaveLength(valid ? 1 : 0);
      expect(await rpc.readDecisions(identity, source, signal)).toEqual(
        valid ? { ok: true, data } : unavailable,
      );
    },
  );

  it.each(
    [
      [{ ...decisionEntry, decision_id: otherDecisionId, proposal_index: -1 }],
      [{ ...decisionEntry, proposal_index: 128 }],
      [{ ...decisionEntry, actor_id: "not-a-uuid" }],
      [{ ...decisionEntry, action: "pending" }],
      [{ ...decisionEntry, created_at: "2026-02-29T09:31:45+00:00" }],
      [{ ...decisionEntry, created_at: "2026-12-13T09:31:45.8671234+00:00" }],
      [{ ...decisionEntry, created_at: "2026-12-13T09:31:45+01:00" }],
      [{ ...decisionEntry, created_at: "2026-12-13T09:31+00:00" }],
      [{ ...decisionEntry, unverified: true }],
      [decisionEntry, { ...decisionEntry, proposal_index: 1 }],
      [decisionEntry, { ...decisionEntry, decision_id: otherDecisionId }],
      [...decisionsWire.decisions].reverse(),
      Array(129).fill(decisionEntry),
    ].map((entries) => ({ entries })),
  )(
    "rejects malformed, duplicate, unordered and excessive decisions",
    async ({ entries }) => {
      const { rpc } = await fixture(() => ({
        data: { ...decisionsWire, decisions: entries },
      }));
      expect(await rpc.readDecisions(identity, source, signal)).toEqual(
        unavailable,
      );
    },
  );

  it.each([
    { decision_id: otherDecisionId },
    { proposal_index: 1 },
    { actor_id: otherActorId },
    { action: "confirm" },
    { created_at: "yesterday" },
    { decision_envelope: envelope(3) },
  ])(
    "rejects write receipts that misidentify the decision or return extra material",
    async (fields) => {
      const { rpc } = await fixture(() => ({
        data: { ...recordWire, ...fields },
      }));
      expect(await rpc.recordDecision(identity, decision, signal)).toEqual(
        unavailable,
      );
    },
  );

  it("binds a decision receipt to the submitted identifiers while the call is pending", async () => {
    const scope = { ...identity };
    const args = { ...decision, p_document_id: documentId.toUpperCase() };
    const { rpc, requests } = await fixture(() => ({ data: recordWire }));
    const result = rpc.recordDecision(scope, args, signal);
    scope.userId = otherActorId;
    args.p_document_id = nextDocumentId;
    args.p_decision_id = otherDecisionId;
    expect(await result).toEqual({ ok: true, data: recordWire });
    expect(requests[0].body).toMatchObject({
      p_actor_id: actorId,
      p_document_id: documentId,
      p_decision_id: decisionId,
    });
  });

  it.each([
    { company_id: otherActorId },
    { items: [nextCandidate, candidate] },
    { items: [nextCandidate, nextCandidate] },
    {
      items: [candidate, { ...nextCandidate, document_version_id: versionId }],
    },
    { items: [{ ...candidate, title: "Fictional charter" }, nextCandidate] },
    {
      items: [
        candidate,
        { ...nextCandidate, document_version_id: "not-a-uuid" },
      ],
    },
    { items: [nextCandidate] },
    { items: [] },
    { next_after_document_id: documentId },
    { next_after_document_id: otherVersionId },
  ])("rejects mismatched search page receipts", async (fields) => {
    const { rpc } = await fixture(() => ({
      data: { ...candidatesWire, ...fields },
    }));
    expect(await rpc.listSearchCandidates(identity, page, signal)).toEqual(
      unavailable,
    );
  });

  it("binds candidate count and first document to the requested page even on the final page", async () => {
    const { rpc } = await fixture(() => ({
      data: { ...candidatesWire, next_after_document_id: null },
    }));
    expect(
      await rpc.listSearchCandidates(
        identity,
        { p_limit: 1, p_after_document_id: null },
        signal,
      ),
    ).toEqual(unavailable);
    expect(
      await rpc.listSearchCandidates(
        identity,
        { ...page, p_after_document_id: documentId },
        signal,
      ),
    ).toEqual(unavailable);
  });

  it("denies unexpected argument fields and unauthorized derivative purposes before dispatch", async () => {
    const { client, rpc, requests } = await fixture(() => ({ data: {} }));
    const uncheckedReceipt = z.strictObject({});
    const rawInputs = [
      {
        procedure: "read_document_extraction_derivative",
        args: { ...source, p_purpose: "search", p_derivative: "suggestions" },
      },
      {
        procedure: "read_document_extraction_derivative",
        args: { ...source, p_purpose: "search", p_derivative: "pdf" },
      },
      {
        procedure: "read_document_extraction_derivative",
        args: { ...source, p_purpose: "download", p_derivative: "text" },
      },
      {
        procedure: "read_document_extraction_derivative",
        args: { ...source, p_purpose: "review", p_derivative: "original" },
      },
      {
        procedure: "get_document_extraction_status",
        args: { ...source, p_company_id: otherActorId },
      },
      {
        procedure: "read_document_term_decisions",
        args: { ...source, p_actor_id: otherActorId },
      },
      {
        procedure: "list_document_search_candidates",
        args: { ...page, p_limit: 0 },
      },
      {
        procedure: "list_document_search_candidates",
        args: { ...page, p_limit: 101 },
      },
      {
        procedure: "list_document_search_candidates",
        args: { ...page, p_after_document_id: "invalid" },
      },
      { procedure: "list_document_search_candidates", args: { p_limit: 1 } },
      {
        procedure: "record_document_term_decision",
        args: { ...decision, p_proposal_index: 128 },
      },
      {
        procedure: "record_document_term_decision",
        args: { ...decision, p_action: "pending" },
      },
      {
        procedure: "record_document_term_decision",
        args: { ...decision, p_actor_id: otherActorId },
      },
      {
        procedure: "record_document_term_decision",
        args: { ...decision, p_decision_id: "invalid" },
      },
    ];
    for (const input of rawInputs) {
      expect(
        await client(
          identity,
          input as VaultRpcInput,
          uncheckedReceipt,
          signal,
        ),
      ).toEqual(malformed);
    }
    expect(
      await rpc.getStatus(
        identity,
        { ...source, p_version_id: "invalid" },
        signal,
      ),
    ).toEqual(malformed);
    expect(
      await rpc.getStatus({ ...identity, userId: "invalid" }, source, signal),
    ).toEqual(malformed);
    expect(requests).toHaveLength(0);
  });

  it.each([
    [404, "P0002", "inaccessible"],
    [403, "42501", "denied"],
    [409, "23505", "conflict"],
    [400, "22023", "malformed"],
    [500, "40001", "unavailable"],
    [500, "P0001", "unavailable"],
  ])(
    "maps SQLSTATE %s %s to a fixed error and makes a single decision attempt",
    async (status, code, error) => {
      const { rpc, requests } = await fixture(() => ({
        status,
        data: {
          code,
          message: "synthetic upstream diagnostic",
          details: { wrapped_key: wrappedKey },
        },
      }));
      expect(await rpc.recordDecision(identity, decision, signal)).toEqual({
        ok: false,
        error,
      });
      expect(requests).toHaveLength(1);
    },
  );

  it("treats a version with revoked workspace access as inaccessible", async () => {
    const { rpc, requests } = await fixture(() => ({
      status: 404,
      data: { code: "P0002" },
    }));
    expect(await rpc.getStatus(identity, source, signal)).toEqual(inaccessible);
    expect(await rpc.readDecisions(identity, source, signal)).toEqual(
      inaccessible,
    );
    expect(
      await rpc.readReviewDerivative(identity, source, "text", signal),
    ).toEqual(inaccessible);
    expect(await rpc.readSearchText(identity, source, signal)).toEqual(
      inaccessible,
    );
    expect(requests).toHaveLength(4);
  });

  it("cancels an in-flight decision without retry and skips an already cancelled decision", async () => {
    let requests = 0;
    const controller = new AbortController();
    const rpc = createReviewRpc(
      await listen(() => {
        requests++;
        controller.abort();
      }),
    );
    expect(
      await rpc.recordDecision(identity, decision, controller.signal),
    ).toEqual(unavailable);
    expect(
      await rpc.recordDecision(identity, decision, controller.signal),
    ).toEqual(unavailable);
    expect(requests).toBe(1);
  });

  it("preserves the T31 deadline on an ambiguous decision response", async () => {
    let requests = 0;
    const rpc = createReviewRpc(
      await listen(() => {
        requests++;
      }, 600),
    );
    expect(await rpc.recordDecision(identity, decision, signal)).toEqual(
      unavailable,
    );
    expect(requests).toBe(1);
  });
});
