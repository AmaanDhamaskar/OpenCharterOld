import { randomBytes } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHealthServer } from "../health.ts";
import { createSupabaseVaultAuthorizer } from "../vault-auth.ts";
import { createEditMetadataHandler } from "./catalog.ts";
import { createVaultServiceRpc } from "./service-rpc.ts";

const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const userId = "bbbbbbbb-0000-4000-8000-000000000002";
const documentId = "cccccccc-0000-4000-8000-000000000003";
const versionId = "dddddddd-0000-4000-8000-000000000004";
const otherId = "eeeeeeee-0000-4000-8000-000000000005";
const accessToken = "fictional-catalog-caller";
const publicKey = "fictional-public-key";
const rpcPath = "/rest/v1/rpc/edit_vault_document_metadata";
const payload = {
  documentId,
  expectedVersionId: versionId,
  expectedMetadataRevision: 4,
  title: "Fictional board minutes",
  folder: "governance",
  tags: ["signed", "2026 board"],
};
const receipt = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: versionId,
  metadata_revision: 5,
  title: payload.title,
  folder: payload.folder,
  tags: [...payload.tags].sort(),
  workspace_scope: "legal",
  privileged: true,
  updated_at: "2026-12-13T10:29:31.123456+00:00",
};

function syntheticJwt() {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256" })}.${encode({ role: "service_role" })}.${randomBytes(32).toString("base64url")}`;
}

function json(response: ServerResponse, status: number, data: unknown) {
  response
    .writeHead(status, { "Content-Type": "application/json" })
    .end(JSON.stringify(data));
}

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Expected a loopback listener");
  return `http://127.0.0.1:${address.port}`;
}

function close(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

async function expectFailure(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.text()).resolves.toBe("");
}

describe("vault metadata edit", () => {
  const credential = syntheticJwt();
  let rpcReply: (response: ServerResponse) => void;
  let worker: Server;
  let endpoint: string;
  const requests: unknown[] = [];
  const upstream = createServer(async (request, response) => {
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    const callerAuth =
      request.headers.authorization === `Bearer ${accessToken}` &&
      request.headers.apikey === publicKey;
    if (url.pathname === "/auth/v1/user" && callerAuth) {
      return json(response, 200, { id: userId });
    }
    if (url.pathname === "/rest/v1/memberships" && callerAuth) {
      const authorized =
        url.searchParams.get("company_id") === `eq.${companyId}` &&
        url.searchParams.get("user_id") === `eq.${userId}`;
      return json(
        response,
        200,
        authorized ? [{ company_id: companyId, user_id: userId }] : [],
      );
    }
    if (url.pathname !== rpcPath) return json(response, 401, {});

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      path: request.url,
      method: request.method,
      serviceAuth:
        request.headers.authorization === `Bearer ${credential}` &&
        request.headers.apikey === credential,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    });
    rpcReply(response);
  });

  beforeAll(async () => {
    const env = {
      NEXT_PUBLIC_SUPABASE_URL: await listen(upstream),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
      SUPABASE_SERVICE_ROLE_KEY: credential,
    };
    const rpc = createVaultServiceRpc(env);
    if (!rpc) throw new Error("Expected the configured loopback client");
    worker = createHealthServer({
      authorize: createSupabaseVaultAuthorizer(env),
      handlers: { editMetadata: createEditMetadataHandler(rpc) },
    });
    endpoint = `${await listen(worker)}/vault`;
  });

  beforeEach(() => {
    requests.length = 0;
    rpcReply = (response) => json(response, 200, receipt);
  });

  afterAll(async () => {
    await Promise.all([close(worker), close(upstream)]);
  });

  function post({
    edit = payload,
    company = companyId.toUpperCase(),
    actor = userId.toUpperCase(),
    signal,
  }: {
    edit?: unknown;
    company?: string;
    actor?: string;
    signal?: AbortSignal;
  } = {}) {
    return fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        companyId: company,
        userId: actor,
        operation: "editMetadata",
        payload: edit,
      }),
      signal,
    });
  }

  it("uses verified scope and submits only normalized metadata with the exact head and revision", async () => {
    const response = await post({
      edit: {
        ...payload,
        documentId: documentId.toUpperCase(),
        expectedVersionId: versionId.toUpperCase(),
        tags: ["   SIGNED ", "2026   BOARD"],
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual(receipt);
    expect(requests).toEqual([
      {
        path: rpcPath,
        method: "POST",
        serviceAuth: true,
        body: {
          p_company_id: companyId,
          p_actor_id: userId,
          p_document_id: documentId,
          p_expected_version_id: versionId,
          p_expected_metadata_revision: 4,
          p_title: payload.title,
          p_folder: "governance",
          p_tags: ["2026 board", "signed"],
        },
      },
    ]);
  });

  it("accepts an unchanged receipt at the exact revision even at the integer limit", async () => {
    const revision = 2_147_483_647;
    const unchanged = { ...receipt, metadata_revision: revision };
    rpcReply = (response) => json(response, 200, unchanged);
    const response = await post({
      edit: { ...payload, expectedMetadataRevision: revision },
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(unchanged);
    expect(requests).toHaveLength(1);
  });

  it("preserves title whitespace and accepts clearing tags", async () => {
    const title = ` ${"📑".repeat(253)} `;
    const changed = {
      ...receipt,
      title,
      tags: [],
      updated_at: "2026-12-13T10:29:31Z",
    };
    rpcReply = (response) => json(response, 200, changed);
    const response = await post({ edit: { ...payload, title, tags: [] } });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(changed);
    expect(requests).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ p_title: title, p_tags: [] }),
      }),
    ]);
  });

  it("preserves a title of one nonbreaking space when moving folders", async () => {
    // PostgreSQL accepts this title under the C collation.
    const title = "\u00A0";
    const folder = "contracts";
    const moved = { ...receipt, title, folder };
    rpcReply = (response) => json(response, 200, moved);
    const response = await post({ edit: { ...payload, title, folder } });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(moved);
    expect(requests).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ p_title: title, p_folder: folder }),
      }),
    ]);
  });

  it("maps a whitespace-only title rejected by PostgreSQL to an empty 400", async () => {
    const title = " \t\n";
    rpcReply = (response) =>
      json(response, 400, {
        code: "22023",
        message: "Invalid document metadata",
      });
    await expectFailure(await post({ edit: { ...payload, title } }), 400);
    expect(requests).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ p_title: title }),
      }),
    ]);
  });

  it("rejects each missing field, malformed input and authority overrides before RPC", async () => {
    const malformed = [
      ...Object.keys(payload).map((key) => ({ [key]: undefined })),
      { documentId: "bad-document" },
      { expectedVersionId: "bad-head" },
      { expectedMetadataRevision: "4" },
      { expectedMetadataRevision: 0 },
      { expectedMetadataRevision: 4.5 },
      { expectedMetadataRevision: 2 ** 31 },
      { title: "" },
      { title: "NUL\0" },
      { title: "unpaired \uD800" },
      { folder: "legal" },
      { tags: null },
      { tags: [["nested"]] },
      { tags: ["café"] },
      { tags: ["leading\ttab"] },
      { tags: [" _private"] },
      { tags: ["   "] },
      { tags: [" Published   label ", "published label"] },
      { companyId: otherId },
      { userId: otherId },
      { workspaceScope: "legal" },
      { privileged: true },
    ];
    for (const edit of malformed) {
      await expectFailure(await post({ edit: { ...payload, ...edit } }), 400);
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects fields beyond the SQL limits before RPC", async () => {
    for (const edit of [
      { title: "a".repeat(256) },
      { title: "📑".repeat(256) },
      { tags: [" ".repeat(128) + "a"] },
      { tags: ["a".repeat(49)] },
      { tags: Array.from({ length: 21 }, (_, index) => `tag-${index}`) },
    ]) {
      await expectFailure(await post({ edit: { ...payload, ...edit } }), 400);
    }
    expect(requests).toHaveLength(0);
  });

  it("blocks an unverified actor and cross-company membership before calling the service RPC", async () => {
    await expectFailure(await post({ actor: otherId }), 403);
    await expectFailure(await post({ company: otherId }), 403);
    expect(requests).toHaveLength(0);
  });

  it.each([
    [403, "42501", "revoked membership", 403],
    [500, "P0002", "inaccessible document scope", 404],
    [500, "P0002", "other company's document", 404],
    [409, "23505", "stale document head", 409],
    [409, "23505", "stale metadata revision", 409],
    [400, "22023", "invalid metadata", 400],
    [500, "40001", "serialization failure", 503],
    [500, "XX000", "unexpected upstream failure", 503],
  ])(
    "maps database HTTP %i SQLSTATE %s (%s) to empty %i",
    async (http, code, message, status) => {
      rpcReply = (response) =>
        json(response, http, {
          code,
          message,
          details: "synthetic private details",
        });
      const edit =
        message === "other company's document"
          ? { ...payload, documentId: otherId }
          : payload;
      await expectFailure(await post({ edit }), status);
      expect(requests).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            p_company_id: companyId,
            p_document_id: edit.documentId,
          }),
        }),
      ]);
    },
  );

  it.each([
    ["extra field", { access_token: "fictional" }],
    ["missing field", { updated_at: undefined }],
    ["malformed company", { company_id: "invalid" }],
    ["malformed document", { document_id: "invalid" }],
    ["malformed head", { document_version_id: "invalid" }],
    ["foreign company", { company_id: otherId }],
    ["wrong document", { document_id: otherId }],
    ["wrong head", { document_version_id: otherId }],
    ["stale revision", { metadata_revision: 3 }],
    ["skipped revision", { metadata_revision: 6 }],
    ["invalid revision", { metadata_revision: "5" }],
    ["unknown scope", { workspace_scope: "private" }],
    ["privilege outside legal", { workspace_scope: "record" }],
    ["invalid privilege", { privileged: "true" }],
    ["invalid timestamp", { updated_at: "2026-11-31T10:29:31Z" }],
    ["non-UTC timestamp", { updated_at: "2026-12-13T10:29:31+01:00" }],
    ["timestamp without seconds", { updated_at: "2026-12-13T10:29Z" }],
    ["wrong title", { title: "Wrong title" }],
    ["wrong folder", { folder: "equity" }],
    ["wrong tags", { tags: ["signed"] }],
    ["unnormalized tags", { tags: ["2026  board", "SIGNED"] }],
    ["unsorted tags", { tags: ["signed", "2026 board"] }],
    ["duplicate tags", { tags: ["signed", "signed"] }],
  ])(
    "rejects a successful upstream response with %s",
    async (_name, change) => {
      rpcReply = (response) => json(response, 200, { ...receipt, ...change });
      await expectFailure(await post(), 503);
    },
  );

  it("cancels an in-flight service RPC when the caller disconnects", async () => {
    let rpcClosed: Promise<void> | undefined;
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    rpcReply = (response) => {
      rpcClosed = new Promise<void>((resolve) =>
        response.once("close", resolve),
      );
      notifyStarted();
    };
    const controller = new AbortController();
    const response = post({ signal: controller.signal });
    const rejected = expect(response).rejects.toMatchObject({
      name: "AbortError",
    });
    await started;
    controller.abort();
    await rejected;
    await rpcClosed;
    expect(requests).toHaveLength(1);
  });
});
