import { vaultSearchResponseSchema } from "@opencharter/core";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import {
  loadMasterKey,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  openDocumentPayload,
  sealDocumentPayload,
  type WrappedCompanyKey,
} from "@opencharter/signing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docx, pdf } from "./documents/conversion-fixtures.ts";
import type { VaultRpcInput } from "./documents/service-rpc.ts";
import * as sandbox from "./documents/sandbox.ts";
import { createHealthServer } from "./health.ts";
import { createWorkerVaultOptions } from "./worker-vault.ts";

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000002";
const documentId = "30000000-0000-4000-8000-000000000003";
const versionId = "40000000-0000-4000-8000-000000000004";
const nextVersionId = "50000000-0000-4000-8000-000000000005";
const laterVersionId = "60000000-0000-4000-8000-000000000006";
const otherId = "70000000-0000-4000-8000-000000000007";
const accessToken = "synthetic-user-token";
const publicKey = "synthetic-public-key";
const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const serviceKey = `${encode({ alg: "HS256" })}.${encode({ role: "service_role" })}.${randomBytes(32).toString("base64url")}`;
const currentTime = "2026-01-01T00:00:00.123456+00:00";
const original = pdf(["Fictional charter"]);
const revision = docx();
const createPayload = {
  mode: "create",
  documentId,
  versionId,
  title: "Fictional charter",
  folder: "formation",
  workspaceScope: "legal",
  privileged: true,
  contentBase64: original.toString("base64"),
};
const appendPayload = {
  mode: "append",
  documentId,
  versionId: nextVersionId,
  expectedVersionId: versionId,
  contentBase64: revision.toString("base64"),
};
const metadataPayload = {
  documentId,
  expectedVersionId: versionId,
  expectedMetadataRevision: 1,
  title: "Fictional charter amended",
  folder: "governance",
  tags: [" Board  Approved "],
};

type Procedure = VaultRpcInput["procedure"];
type VersionArgs = Extract<
  VaultRpcInput,
  { procedure: "create_vault_document" | "append_vault_document_version" }
>["args"];
type Call = { procedure: string; args: Record<string, unknown> };
type Reply = { body: unknown; status?: number };
const servers: Server[] = [];
const realInspection = process.env.OPENCHARTER_CONVERSION_INTEGRATION === "1";

// Some cases perform several sequential inspections with real subprocesses.
if (realInspection) vi.setConfig({ testTimeout: 25_000 });

beforeEach(() => {
  if (realInspection) return;
  vi.spyOn(sandbox, "runDocumentSandbox").mockImplementation(
    async (mode, input) => {
      if (mode !== "inspect") throw new Error("Expected inspection");
      const bytes = Buffer.from(input);
      const result = bytes.equals(original)
        ? { status: "supported", format: "pdf" }
        : bytes.equals(revision)
          ? { status: "supported", format: "docx" }
          : {
              status:
                bytes.subarray(0, 5).toString() === "%PDF-"
                  ? "invalid"
                  : "unsupported",
            };
      const body = Buffer.from(JSON.stringify(result));
      const header = Buffer.alloc(4);
      header.writeUInt32BE(body.length);
      return Buffer.concat([header, body]);
    },
  );
});

async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  return new URL(`http://127.0.0.1:${address.port}`);
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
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

function writeReceipt(args: VersionArgs, ordinal: number) {
  return {
    company_id: companyId,
    document_id: args.p_document_id,
    document_version_id: args.p_version_id,
    version_number: ordinal,
    media_type: args.p_media_type,
    size_bytes: args.p_size_bytes,
    created_at: currentTime,
    created_by: userId,
  };
}

function appendTarget(predecessorId: string, ordinal = 1) {
  return {
    company_id: companyId,
    id: documentId,
    workspace_scope: "legal",
    privileged: true,
    predecessor: [
      {
        company_id: companyId,
        document_id: documentId,
        id: predecessorId,
        version_number: ordinal,
      },
    ],
  };
}

async function setup({
  actorId = userId,
  configuration = {},
  rlsRead,
  rpcReply,
}: {
  actorId?: string;
  configuration?: NodeJS.ProcessEnv;
  rlsRead?: RequestListener;
  rpcReply?: (call: Call, wrappedKey: WrappedCompanyKey) => Reply | undefined;
} = {}) {
  const calls: Call[] = [];
  const reads: URLSearchParams[] = [];
  const access = { member: true };
  const credentialsMatch: boolean[] = [];
  const masterKey = randomBytes(32).toString("base64");
  vi.stubEnv("APP_ENCRYPTION_KEY", masterKey);
  const keys = loadMasterKey();
  const persistedKey = randomBytes(32);
  const wrappedKey = keys.wrapCompanyKey(companyId, persistedKey);
  persistedKey.fill(0);

  const upstream = await listen(
    createServer(async (request, response) => {
      const url = new URL(request.url!, "http://127.0.0.1");
      const isRpc = url.pathname.startsWith("/rest/v1/rpc/");
      const [expectedToken, expectedKey] = isRpc
        ? [serviceKey, serviceKey]
        : [accessToken, publicKey];
      credentialsMatch.push(
        request.headers.authorization === `Bearer ${expectedToken}` &&
          request.headers.apikey === expectedKey,
      );
      const reply = (body: unknown, status = 200) =>
        response
          .writeHead(status, { "Content-Type": "application/json" })
          .end(JSON.stringify(body));
      switch (url.pathname) {
        case "/auth/v1/user":
          reply({ id: actorId });
          return;
        case "/rest/v1/memberships":
          reply(
            access.member ? [{ company_id: companyId, user_id: actorId }] : [],
          );
          return;
        case "/rest/v1/documents":
          reads.push(url.searchParams);
          if (rlsRead) rlsRead(request, response);
          else reply([appendTarget(versionId)]);
          return;
      }
      if (!isRpc) {
        reply({}, 404);
        return;
      }
      const buffers: Buffer[] = [];
      for await (const chunk of request) buffers.push(chunk);
      const call = {
        procedure: url.pathname.split("/").at(-1)!,
        args: JSON.parse(Buffer.concat(buffers).toString("utf8")),
      };
      calls.push(call);
      const override = rpcReply?.(call, wrappedKey);
      if (override) reply(override.body, override.status);
      else if (call.procedure === "ensure_vault_company_key") reply(wrappedKey);
      else if (
        call.procedure === "create_vault_document" ||
        call.procedure === "append_vault_document_version"
      ) {
        reply(
          writeReceipt(
            call.args as VersionArgs,
            call.procedure === "create_vault_document" ? 1 : 2,
          ),
        );
      } else reply({}, 500);
    }),
  );
  for (const [name, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: upstream.origin,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    APP_ENCRYPTION_KEY: masterKey,
    ...configuration,
  }))
    vi.stubEnv(name, value);

  const worker = await listen(createHealthServer(createWorkerVaultOptions()));
  const send = (operation: string, payload: object, signal?: AbortSignal) =>
    fetch(new URL("/vault", worker), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ companyId, userId: actorId, operation, payload }),
      signal,
    });
  return {
    access,
    calls,
    credentialsMatch,
    keys,
    reads,
    send,
    worker,
    wrappedKey,
  };
}

function expectProcedures(calls: Call[], names: Procedure[]) {
  expect(calls.map(({ procedure }) => procedure)).toEqual(names);
  expect(
    calls.every(
      ({ args }) =>
        args.p_company_id === companyId && args.p_actor_id === userId,
    ),
  ).toBe(true);
}

async function expectEmpty(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.text()).resolves.toBe("");
}

describe("worker vault startup and handlers", () => {
  it("inspects both upload modes and registers scoped metadata edits and audited downloads", async () => {
    let persisted: VersionArgs;
    let corruptDownload = false;
    const { calls, keys, reads, send, wrappedKey, credentialsMatch } =
      await setup({
        configuration: { OPENCHARTER_CONVERTER_LIBREOFFICE: "" },
        rpcReply({ procedure, args }, envelope) {
          if (procedure === "create_vault_document") {
            persisted = args as VersionArgs;
          } else if (procedure === "edit_vault_document_metadata") {
            return {
              body: {
                company_id: companyId,
                document_id: documentId,
                document_version_id: versionId,
                metadata_revision: 2,
                title: metadataPayload.title,
                folder: metadataPayload.folder,
                tags: ["board approved"],
                workspace_scope: "legal",
                privileged: true,
                updated_at: currentTime,
              },
            };
          } else if (procedure === "read_vault_document_version") {
            return {
              body: {
                ...writeReceipt(persisted, 1),
                encrypted_payload: persisted.p_encrypted_payload,
                content_sha256: corruptDownload
                  ? "0".repeat(64)
                  : persisted.p_content_sha256,
                wrapped_key: envelope,
              },
            };
          }
        },
      });

    const created = await send("upload", createPayload);
    expect(created.status).toBe(200);
    expect(created.headers.get("Cache-Control")).toBe("no-store");
    await expect(created.json()).resolves.toEqual(
      writeReceipt(calls[1].args as VersionArgs, 1),
    );
    const edited = await send("editMetadata", metadataPayload);
    expect(edited.status).toBe(200);
    await expect(edited.json()).resolves.toMatchObject({
      metadata_revision: 2,
      tags: ["board approved"],
    });
    const appended = await send("upload", appendPayload);
    expect(appended.status).toBe(200);
    await expect(appended.json()).resolves.toEqual(
      writeReceipt(calls[4].args as VersionArgs, 2),
    );
    const downloaded = await send("download", { documentId, versionId });
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("Content-Type")).toBe(
      "application/octet-stream",
    );
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(original);
    corruptDownload = true;
    await expectEmpty(await send("download", { documentId, versionId }), 503);
    await expectEmpty(await send("search", {}), 400);

    expectProcedures(calls, [
      "ensure_vault_company_key",
      "create_vault_document",
      "edit_vault_document_metadata",
      "ensure_vault_company_key",
      "append_vault_document_version",
      "read_vault_document_version",
      "read_vault_document_version",
    ]);
    expect(calls[0].args.p_wrapped_key).not.toEqual(wrappedKey);
    expect(calls[3].args).toMatchObject({
      p_workspace_scope: "legal",
      p_privileged: true,
    });
    expect(calls[1].args).toMatchObject({
      p_title: createPayload.title,
      p_folder: createPayload.folder,
      p_workspace_scope: "legal",
      p_privileged: true,
      p_media_type: "application/pdf",
      p_size_bytes: original.length,
      p_content_sha256: createHash("sha256").update(original).digest("hex"),
    });
    expect(calls[4].args).toMatchObject({
      p_expected_version_id: versionId,
      p_media_type:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      p_size_bytes: revision.length,
      p_content_sha256: createHash("sha256").update(revision).digest("hex"),
    });
    expect(calls[5].args).toMatchObject({
      p_document_id: documentId,
      p_version_id: versionId,
      p_purpose: "download",
    });
    expect(reads.map((params) => Object.fromEntries(params))).toEqual([
      {
        select:
          "company_id,id,workspace_scope,privileged,predecessor:document_versions!document_versions_company_id_document_id_fkey(company_id,document_id,id,version_number)",
        company_id: `eq.${companyId}`,
        id: `eq.${documentId}`,
        "predecessor.company_id": `eq.${companyId}`,
        "predecessor.document_id": `eq.${documentId}`,
        "predecessor.id": `eq.${versionId}`,
        "predecessor.limit": "2",
        limit: "2",
      },
    ]);
    expect(credentialsMatch.every(Boolean)).toBe(true);

    const winning = keys.unwrapCompanyKey(companyId, wrappedKey);
    try {
      const file = calls[4].args.p_encrypted_payload;
      expect(
        openDocumentPayload(
          winning,
          {
            companyId,
            documentId,
            versionId: nextVersionId,
            purpose: "original",
          },
          file,
        ),
      ).toEqual(revision);
      expect(() =>
        openDocumentPayload(
          winning,
          { companyId, documentId, versionId, purpose: "original" },
          file,
        ),
      ).toThrow();
    } finally {
      winning.fill(0);
    }
  });

  it("replays stable receipts with an older predecessor and maps stale or changed retries to conflict", async () => {
    const committed = new Map<string, { input: VersionArgs; reply: Reply }>();
    let head: string | undefined;
    const { calls, send } = await setup({
      rlsRead(request, response) {
        const id = new URL(request.url!, "http://127.0.0.1").searchParams
          .get("predecessor.id")
          ?.slice(3);
        const predecessor =
          id === versionId
            ? appendTarget(id)
            : id === nextVersionId
              ? appendTarget(id, 2)
              : undefined;
        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(predecessor ? [predecessor] : []));
      },
      rpcReply({ procedure, args }) {
        if (
          procedure !== "create_vault_document" &&
          procedure !== "append_vault_document_version"
        )
          return;
        const input = args as VersionArgs;
        const previous = committed.get(input.p_version_id);
        const conflict = { status: 409, body: { code: "23505" } };
        if (previous) {
          return previous.input.p_content_sha256 === input.p_content_sha256
            ? previous.reply
            : conflict;
        }
        if (
          procedure === "append_vault_document_version" &&
          args.p_expected_version_id !== head
        )
          return conflict;
        const reply = { body: writeReceipt(input, committed.size + 1) };
        committed.set(input.p_version_id, { input, reply });
        head = input.p_version_id;
        return reply;
      },
    });
    const create = await send("upload", createPayload);
    expect(create.status).toBe(200);
    const createReceipt = await create.json();
    const append = await send("upload", appendPayload);
    expect(append.status).toBe(200);
    const appendReceipt = await append.json();
    const later = await send("upload", {
      ...appendPayload,
      versionId: laterVersionId,
      expectedVersionId: nextVersionId,
    });
    expect(later.status).toBe(200);
    await expect(later.json()).resolves.toMatchObject({ version_number: 3 });
    for (const [payload, receipt] of [
      [createPayload, createReceipt],
      [appendPayload, appendReceipt],
    ]) {
      const replay = await send("upload", payload);
      expect(replay.status).toBe(200);
      await expect(replay.json()).resolves.toEqual(receipt);
    }
    await expectEmpty(
      await send("upload", { ...appendPayload, versionId: otherId }),
      409,
    );
    await expectEmpty(
      await send("upload", {
        ...appendPayload,
        contentBase64: createPayload.contentBase64,
      }),
      409,
    );
    expect(committed.size).toBe(3);
    expect(calls[3].args.p_encrypted_payload).not.toEqual(
      calls[9].args.p_encrypted_payload,
    );
  });

  it("keeps liveness with missing or invalid vault configuration", async () => {
    for (const configuration of [
      { NEXT_PUBLIC_SUPABASE_URL: undefined },
      { SUPABASE_SERVICE_ROLE_KEY: "invalid" },
      { SUPABASE_SERVICE_ROLE_KEY: undefined },
      { APP_ENCRYPTION_KEY: "invalid" },
      { APP_ENCRYPTION_KEY: undefined },
    ]) {
      const { calls, send, worker } = await setup({ configuration });
      const health = await fetch(new URL("/health", worker));
      expect(health.status).toBe(200);
      await expect(health.json()).resolves.toEqual({ status: "ok" });
      await expectEmpty(await send("upload", createPayload), 503);
      await expectEmpty(await send("download", { documentId, versionId }), 503);
      expect(calls).toEqual([]);
    }
  });

  it("denies uploads before storage on malformed metadata, encoding and file content", async () => {
    const { calls, reads, send } = await setup();
    for (const payload of [
      { ...createPayload, title: " \t\n" },
      { ...createPayload, workspaceScope: "record" },
      { ...createPayload, mediaType: "application/pdf" },
      { ...createPayload, filename: "charter.pdf" },
      { ...createPayload, userId: otherId },
      { ...createPayload, contentBase64: "" },
      { ...createPayload, contentBase64: "Zh==" },
      { ...createPayload, contentBase64: "Zg" },
      { ...createPayload, contentBase64: createPayload.contentBase64 + "\n" },
      { ...appendPayload, privileged: false },
      { ...appendPayload, expectedVersionId: nextVersionId },
    ])
      await expectEmpty(await send("upload", payload), 400);
    const input = (bytes: Buffer) => ({
      ...createPayload,
      contentBase64: bytes.toString("base64"),
    });
    await expectEmpty(
      await send("upload", input(Buffer.alloc(MAX_DOCUMENT_PAYLOAD_BYTES + 1))),
      413,
    );
    await expectEmpty(
      await send("upload", input(Buffer.from("synthetic text"))),
      415,
    );
    await expectEmpty(
      await send("upload", input(Buffer.from("%PDF-1.7\n%%EOF"))),
      400,
    );
    expect(calls).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("rechecks authorization at ingress and in the key and write RPCs", async () => {
    const denied = { status: 403, body: { code: "42501" } };
    let denyKey = true;
    const { access, calls, send } = await setup({
      rpcReply: ({ procedure }) => {
        if (procedure === "ensure_vault_company_key" && denyKey) return denied;
        if (procedure === "create_vault_document") return denied;
        if (procedure === "append_vault_document_version")
          return { status: 404, body: { code: "P0002" } };
      },
    });
    access.member = false;
    await expectEmpty(await send("upload", createPayload), 403);
    expect(calls).toEqual([]);
    access.member = true;
    await expectEmpty(await send("upload", createPayload), 403);
    await expectEmpty(await send("upload", appendPayload), 404);
    denyKey = false;
    await expectEmpty(await send("upload", createPayload), 403);
    await expectEmpty(await send("upload", appendPayload), 404);
    expectProcedures(calls, [
      "ensure_vault_company_key",
      "ensure_vault_company_key",
      "ensure_vault_company_key",
      "create_vault_document",
      "ensure_vault_company_key",
      "append_vault_document_version",
    ]);
  });

  it.each([
    { predecessor: "exact", ordinal: 1, writableStatus: 200 },
    { predecessor: "missing", ordinal: null, writableStatus: 409 },
    { predecessor: "exhausted", ordinal: 2_147_483_647, writableStatus: 409 },
  ])(
    "checks Equity write access before classifying a $predecessor predecessor",
    async ({ ordinal, writableStatus }) => {
      const target = appendTarget(versionId, ordinal ?? 1);
      const payload = {
        ...appendPayload,
        expectedVersionId: ordinal === null ? otherId : versionId,
      };
      let readOnlyFinance = true;
      const { calls, send } = await setup({
        rlsRead(_request, response) {
          response.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify([
              {
                ...target,
                workspace_scope: "equity",
                privileged: false,
                predecessor: ordinal === null ? [] : target.predecessor,
              },
            ]),
          );
        },
        rpcReply({ procedure, args }) {
          if (
            readOnlyFinance &&
            procedure === "ensure_vault_company_key" &&
            args.p_workspace_scope === "equity" &&
            args.p_privileged === false
          )
            return { status: 403, body: { code: "42501" } };
        },
      });

      await expectEmpty(await send("upload", payload), 404);
      expectProcedures(calls, ["ensure_vault_company_key"]);

      readOnlyFinance = false;
      const writable = await send("upload", payload);
      if (writableStatus === 200) {
        expect(writable.status).toBe(200);
        await expect(writable.json()).resolves.toMatchObject({
          version_number: 2,
        });
        expectProcedures(calls, [
          "ensure_vault_company_key",
          "ensure_vault_company_key",
          "append_vault_document_version",
        ]);
      } else {
        await expectEmpty(writable, 409);
        expectProcedures(calls, [
          "ensure_vault_company_key",
          "ensure_vault_company_key",
        ]);
      }
    },
  );

  it("rejects an invalid or cross-company wrapped key before a write", async () => {
    for (const issue of ["malformed", "substituted"]) {
      const { calls, send } = await setup({
        rpcReply({ procedure }, wrappedKey) {
          if (procedure !== "ensure_vault_company_key") return;
          if (issue === "malformed")
            return { body: { ...wrappedKey, extra: true } };
          const key = randomBytes(32);
          try {
            return { body: loadMasterKey().wrapCompanyKey(otherId, key) };
          } finally {
            key.fill(0);
          }
        },
      });
      await expectEmpty(await send("upload", createPayload), 503);
      expectProcedures(calls, ["ensure_vault_company_key"]);
    }
  });

  it("fails closed on a substituted upload receipt", async () => {
    let change: Record<string, unknown>;
    const { send } = await setup({
      rpcReply({ procedure, args }) {
        if (
          procedure === "create_vault_document" ||
          procedure === "append_vault_document_version"
        ) {
          return {
            body: {
              ...writeReceipt(
                args as VersionArgs,
                procedure === "create_vault_document" ? 1 : 2,
              ),
              ...change,
            },
          };
        }
      },
    });
    for (change of [
      { company_id: otherId },
      { created_by: otherId },
      { document_id: otherId },
      { document_version_id: otherId },
      { version_number: 1 },
      { media_type: "application/pdf" },
      { size_bytes: 0 },
      { created_at: "2026-01-01T00:00Z" },
      { unexpected: true },
    ])
      await expectEmpty(await send("upload", appendPayload), 503);
    change = { version_number: 2 };
    await expectEmpty(await send("upload", createPayload), 503);
  });

  it("fails closed on malformed, inaccessible and wrong-parent append targets", async () => {
    let reply: unknown;
    const { calls, send } = await setup({
      rlsRead(_request, response) {
        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(reply));
      },
    });
    for (const [row, status] of [
      [[], 404],
      [[{ ...appendTarget(versionId), company_id: otherId }], 503],
      [
        [
          {
            ...appendTarget(versionId),
            privileged: true,
            workspace_scope: "record",
          },
        ],
        503,
      ],
      [[appendTarget(otherId)], 503],
      [[appendTarget(versionId), appendTarget(versionId)], 503],
      [
        [
          {
            ...appendTarget(versionId),
            predecessor: [
              {
                ...appendTarget(versionId).predecessor[0],
                document_id: otherId,
              },
            ],
          },
        ],
        503,
      ],
    ] as const) {
      reply = row;
      await expectEmpty(await send("upload", appendPayload), status);
    }
    expect(calls).toEqual([]);
  });

  it("rejects append target redirects and oversized streaming responses", async () => {
    let redirect = true;
    const { calls, reads, send } = await setup({
      rlsRead(_request, response) {
        if (redirect) {
          response.writeHead(302, { Location: "/rest/v1/documents" }).end();
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json" });
        response.write(" ".repeat(64 * 1024));
        response.end("[]");
      },
    });
    await expectEmpty(await send("upload", appendPayload), 503);
    expect(reads).toHaveLength(1);
    redirect = false;
    await expectEmpty(await send("upload", appendPayload), 503);
    expect(reads).toHaveLength(2);
    expect(calls).toEqual([]);
  });

  it("cancels the append target read when the caller disconnects", async () => {
    let started!: () => void;
    let closed!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const requestClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const { calls, send } = await setup({
      rlsRead(_request, response) {
        response.once("close", closed);
        started();
      },
    });
    const controller = new AbortController();
    const failed = expect(
      send("upload", appendPayload, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    await requestStarted;
    controller.abort();
    await failed;
    await requestClosed;
    expect(calls).toEqual([]);
  });

  it.each([
    { mode: "create", payload: createPayload, source: original },
    { mode: "append", payload: appendPayload, source: revision },
  ])(
    "cancels $mode inspection and clears the decoded upload before persistence",
    async ({ payload, source }) => {
      const { calls, send } = await setup();
      let inspected: Uint8Array | undefined;
      vi.spyOn(sandbox, "runDocumentSandbox").mockImplementation(
        async (_mode, input, signal) => {
          if (!signal) throw new Error("Expected inspection signal");
          inspected = input;
          await once(signal, "abort");
          throw new sandbox.DocumentSandboxError();
        },
      );
      const controller = new AbortController();
      const result = send("upload", payload, controller.signal).catch(
        (error: unknown) => error,
      );
      try {
        await expect.poll(() => inspected).toEqual(source);
      } finally {
        controller.abort();
      }
      expect(await result).toMatchObject({ name: "AbortError" });
      await expect.poll(() => inspected).toEqual(Buffer.alloc(source.length));
      expect(calls).toEqual([]);
    },
  );
});

describe("worker vault search", () => {
  const listing = "list_document_search_candidates";
  const read = "read_document_extraction_derivative";
  const candidate = (document_id: string, document_version_id = versionId) => ({
    document_id,
    document_version_id,
  });
  const first = candidate(documentId);
  const second = candidate(nextVersionId, laterVersionId);
  const last = candidate(otherId, nextVersionId);
  const page = (
    items: (typeof first)[],
    next_after_document_id: string | null = null,
  ) => ({
    body: { company_id: companyId, items, next_after_document_id },
  });
  function textReceipt(
    wrapped: WrappedCompanyKey,
    { document_id, document_version_id }: typeof first,
    texts: string[],
  ) {
    const key = loadMasterKey().unwrapCompanyKey(companyId, wrapped);
    const bytes = Buffer.from(
      JSON.stringify(texts.map((text, index) => ({ page: index + 1, text }))),
    );
    try {
      return {
        company_id: companyId,
        document_id,
        document_version_id,
        title: "Fictional <vault> record",
        text_status: "text",
        derivative: "text",
        page_count: texts.length,
        wrapped_key: wrapped,
        encrypted_payload: sealDocumentPayload(
          key,
          {
            companyId,
            documentId: document_id,
            versionId: document_version_id,
            purpose: "text",
          },
          bytes,
        ),
      };
    } finally {
      key.fill(0);
      bytes.fill(0);
    }
  }

  async function result(response: Response) {
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    return vaultSearchResponseSchema.strict().parse(await response.json());
  }

  it("merges real passage batches, finds a semantic-only paraphrase and returns exact source text", async () => {
    const texts = [
      "🔒 <b>Board memo</b>",
      ...Array<string>(128).fill("Fictional distractor"),
      "Board approval",
      `${"x ".repeat(1020)}director written consent`,
      `${"m".repeat(4096)}board approval ${" ".repeat(117)}🔒`,
    ];
    const paraphrase = "Director written consent";
    const { calls, send } = await setup({
      rpcReply({ procedure, args }, key) {
        if (procedure === listing)
          return page([first, second], second.document_id);
        if (procedure === read)
          return args.p_document_id === first.document_id
            ? { body: textReceipt(key, first, texts) }
            : { body: textReceipt(key, second, [paraphrase]) };
      },
    });

    const payload = { query: "board approval" };
    const body = await result(await send("search", payload));
    expect(body.nextAfterDocumentId).toBe(second.document_id);
    expect(
      body.results.map(({ source, score }) => [
        source.documentId,
        source.page,
        score,
      ]),
    ).toEqual([
      [first.document_id, 130, 2],
      [first.document_id, 131, 1],
      [second.document_id, 1, 1],
      [first.document_id, 1, 0.5],
      [first.document_id, 132, 0.5],
    ]);
    for (const { source, snippet, snippetStart } of body.results) {
      const text =
        source.documentId === first.document_id
          ? texts[source.page - 1]
          : paraphrase;
      expect(source.versionId).toBe(
        source.documentId === first.document_id ? versionId : laterVersionId,
      );
      expect(snippet).toBe(
        text.slice(snippetStart, snippetStart + snippet.length),
      );
    }
    expect(body.results[3].snippet).toBe(texts[0]);
    expect(body.results[4].source.start).toBe(4101);
    expect(body.results[4].snippet).toHaveLength(127);
    expect(body.results[2].snippet).toBe(paraphrase);
    expectProcedures(calls, [listing, read, read]);
    expect(calls[0].args).toMatchObject({
      p_after_document_id: null,
      p_limit: 2,
    });
    expect(calls[2].args).toMatchObject({
      p_document_id: second.document_id,
      p_version_id: second.document_version_id,
      p_derivative: "text",
      p_purpose: "search",
    });
    expect(await result(await send("search", payload))).toEqual(body);
  });

  it.each([
    ["member", userId, false],
    ["counsel", "20000000-0000-4000-8000-000000000080", true],
  ] as const)(
    "uses %s scope across empty and matching windows",
    async (_role, actorId, canReadLegal) => {
      const { calls, send } = await setup({
        actorId,
        rpcReply({ procedure, args }, key) {
          if (procedure === listing)
            return args.p_after_document_id === null
              ? page([first, second], canReadLegal ? second.document_id : null)
              : page(canReadLegal ? [last] : []);
          if (procedure === read && args.p_document_id === last.document_id)
            return { body: textReceipt(key, last, ["Board approval"]) };
          if (procedure === read && args.p_document_id === first.document_id)
            return { status: 400, body: { code: "P0002" } };
          if (procedure === read)
            return { body: textReceipt(key, second, ["Fictional distractor"]) };
        },
      });
      const payload = { query: "board approval" };
      const empty = await result(await send("search", payload));
      expect(empty).toEqual({
        companyId,
        userId: actorId,
        afterDocumentId: null,
        nextAfterDocumentId: canReadLegal ? second.document_id : null,
        results: [],
      });
      if (empty.nextAfterDocumentId) {
        const next = await result(
          await send("search", {
            ...payload,
            afterDocumentId: empty.nextAfterDocumentId,
          }),
        );
        expect(next.nextAfterDocumentId).toBeNull();
        expect(next.results.map(({ source }) => source)).toEqual([
          {
            documentId: last.document_id,
            versionId: nextVersionId,
            page: 1,
            start: 0,
            end: 14,
          },
        ]);
        expect(calls[3].args.p_after_document_id).toBe(second.document_id);
      }
      expect(
        calls.every(
          ({ args }) =>
            args.p_actor_id === actorId && args.p_company_id === companyId,
        ),
      ).toBe(true);
    },
  );

  it("validates queries and cursor shape before listing", async () => {
    const { calls, send } = await setup();
    for (const payload of [
      {},
      { query: "?! 🔒" },
      { query: "\ud800" },
      { query: "x".repeat(513) },
      { query: "quorum", afterDocumentId: "missing" },
      { query: "quorum", companyId },
      { query: "quorum", privileged: true },
    ]) {
      await expectEmpty(await send("search", payload), 400);
    }
    expect(calls).toEqual([]);
  });

  it.each([
    ["revoked membership", 403],
    ["denied after an audited read", 403],
    ["cross-tenant list", 503],
    ["wrong read version", 503],
    ["audit failure", 503],
    ["malformed encrypted pages", 503],
  ] as const)("fails closed on %s", async (failure, status) => {
    const { access, calls, send } = await setup({
      rpcReply({ procedure, args }, key) {
        if (procedure === listing) {
          const response = page([first, second]);
          if (failure === "cross-tenant list")
            response.body.company_id = otherId;
          return response;
        }
        if (procedure !== read) return;
        if (args.p_document_id === first.document_id)
          return { body: textReceipt(key, first, ["Quorum"]) };
        if (failure === "denied after an audited read")
          return { status: 403, body: { code: "42501" } };
        if (failure === "audit failure")
          return { status: 400, body: { code: "P0001" } };
        const body = textReceipt(key, second, ["Quorum"]);
        if (failure === "wrong read version")
          body.document_version_id = versionId;
        if (failure === "malformed encrypted pages") body.page_count = 2;
        return { body };
      },
    });
    if (failure === "revoked membership") access.member = false;
    await expectEmpty(await send("search", { query: "quorum" }), status);
    const expected: Procedure[] =
      failure === "revoked membership"
        ? []
        : failure === "cross-tenant list"
          ? [listing]
          : [listing, read, read];
    expectProcedures(calls, expected);
  });
});
