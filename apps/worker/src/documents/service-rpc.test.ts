import { randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
} from "node:http";
import { afterEach, describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { createVaultServiceRpc, type VaultRpcInput } from "./service-rpc.ts";

const servers: Server[] = [];
const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000002";
const documentId = "30000000-0000-4000-8000-000000000003";
const versionId = "40000000-0000-4000-8000-000000000004";
const identity = { companyId, userId, accessToken: "synthetic-user-token" };
const encodedBodyLimit = 12 * 1024 * 1024;
const schema = z.strictObject({ receipt: z.string() });
const readInput = {
  procedure: "read_vault_document_version",
  args: {
    p_document_id: documentId,
    p_version_id: versionId,
    p_purpose: "download",
  },
} satisfies VaultRpcInput;
const editInput = {
  procedure: "edit_vault_document_metadata",
  args: {
    p_document_id: documentId,
    p_expected_version_id: versionId,
    p_expected_metadata_revision: 1,
    p_title: "Fictional charter",
    p_folder: "formation",
    p_tags: ["board approved", "charter"],
  },
} satisfies VaultRpcInput;

function syntheticJwt(role = "service_role", alg = "HS256") {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg, typ: "JWT" })}.${encode({ role })}.${randomBytes(32).toString("base64url")}`;
}

const credential = syntheticJwt();

function env(origin: string) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: origin,
    SUPABASE_SERVICE_ROLE_KEY: credential,
  };
}

async function listen(listener: RequestListener) {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  return `http://127.0.0.1:${address.port}`;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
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

describe("vault service RPC", () => {
  it("sends only the fixed procedure, validated parameters, verified scope, and environment credential", async () => {
    const requests: unknown[] = [];
    const origin = await listen(async (request, response) => {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part);
      const body = Buffer.concat(parts);
      requests.push({
        method: request.method,
        path: request.url,
        body: JSON.parse(body.toString("utf8")),
        credentialsMatch:
          request.headers.authorization === `Bearer ${credential}` &&
          request.headers.apikey === credential,
        lengthMatches:
          request.headers["content-length"] === String(body.length),
        encoding: request.headers["accept-encoding"],
        cacheControl: request.headers["cache-control"],
        cookie: request.headers.cookie,
      });
      response
        .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
        .end('{"receipt":"ok"}');
    });
    const version = {
      p_document_id: documentId,
      p_version_id: versionId,
      p_media_type: "application/pdf",
      p_size_bytes: 0,
      p_content_sha256: "0".repeat(64),
      p_encrypted_payload: { ciphertext: "" },
    };
    const access = { p_workspace_scope: "record", p_privileged: false };
    const inputs = [
      {
        procedure: "ensure_vault_company_key",
        args: { ...access, p_wrapped_key: { ciphertext: "fake" } },
      },
      {
        procedure: "create_vault_document",
        args: {
          ...access,
          ...version,
          p_title: "Fictional charter",
          p_folder: "formation",
        },
      },
      {
        procedure: "append_vault_document_version",
        args: {
          ...version,
          p_expected_version_id: "50000000-0000-4000-8000-000000000005",
        },
      },
      readInput,
      editInput,
    ] satisfies VaultRpcInput[];
    const rpc = createVaultServiceRpc(env(`${origin}/`))!;
    const signal = new AbortController().signal;
    for (const input of inputs) {
      const result = await rpc(identity, input, schema, signal);
      if (result.ok)
        expectTypeOf(result.data).toEqualTypeOf<{ receipt: string }>();
      expect(result).toEqual({ ok: true, data: { receipt: "ok" } });
    }
    expect(requests).toEqual(
      inputs.map(({ procedure, args }) => ({
        method: "POST",
        path: `/rest/v1/rpc/${procedure}`,
        body: { ...args, p_company_id: companyId, p_actor_id: userId },
        credentialsMatch: true,
        lengthMatches: true,
        encoding: "identity",
        cacheControl: "no-store",
        cookie: undefined,
      })),
    );
  });

  it("rejects invalid metadata RPC fields and override attempts without dispatch", async () => {
    let requests = 0;
    const origin = await listen((_request, response) => {
      requests++;
      response.end();
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const signal = new AbortController().signal;
    for (const args of [
      { ...editInput.args, p_company_id: documentId },
      { ...editInput.args, p_actor_id: versionId },
      { ...editInput.args, p_workspace_scope: "legal" },
      { ...editInput.args, p_privileged: true },
      { ...editInput.args, p_expected_version_id: undefined },
      { ...editInput.args, p_expected_metadata_revision: 2 ** 31 },
      { ...editInput.args, p_tags: ["Board approved"] },
      { ...editInput.args, p_tags: ["charter", "charter"] },
      { ...editInput.args, p_tags: ["", "charter"] },
      { ...editInput.args, p_folder: "legal" },
    ]) {
      expect(
        await rpc(
          identity,
          { ...editInput, args } as VaultRpcInput,
          schema,
          signal,
        ),
      ).toEqual({ ok: false, error: "malformed" });
    }
    expect(requests).toBe(0);
  });

  it("rejects unsafe or missing origins and unsupported credentials before dispatch", () => {
    for (const origin of [
      "",
      " http://127.0.0.1",
      "http://127.0.0.1\n",
      "http://localhost",
      "http://127.1",
      "http://127.000.0.1",
      "http://2130706433",
      "http://[::1]",
      "http://192.0.2.1",
      "https://127.0.0.1:0",
      "https://127.0.0.1:65536",
      "https://127.0.0.1:",
      "https://127.0.0.1/path",
      "https://127.0.0.1//",
      "https://127.0.0.1/.",
      "https://127.0.0.1?",
      "https://127.0.0.1#",
      "https://user@127.0.0.1",
      "https://127.0.0.1\\",
    ])
      expect(createVaultServiceRpc(env(origin))).toBeNull();

    const origin = "https://supabase.example.test:443";
    for (const key of [
      undefined,
      "",
      ` ${credential}`,
      `${credential}\n`,
      "sb_secret_synthetic",
      "not.a.jwt",
      syntheticJwt("anon"),
      syntheticJwt("service_role", "none"),
      credential.slice(0, -3),
    ]) {
      expect(
        createVaultServiceRpc({
          ...env(origin),
          SUPABASE_SERVICE_ROLE_KEY: key,
        }),
      ).toBeNull();
    }
    expect(createVaultServiceRpc(env(origin))).toBeTypeOf("function");
    for (const timeout of [0, -1, 0.5, Infinity, 10_001]) {
      expect(createVaultServiceRpc(env(origin), timeout)).toBeNull();
    }
  });

  it("refuses unknown procedures, scope overrides, invalid contexts and missing result schemas", async () => {
    let requests = 0;
    const origin = await listen((_request, response) => {
      requests++;
      response.end();
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const signal = new AbortController().signal;
    for (const invalid of [
      { ...readInput, procedure: "anything_else" },
      { ...readInput, procedure: "../memberships" },
      { ...readInput, procedure: "__proto__" },
      { ...readInput, url: "https://other.example.test" },
      { ...readInput, args: { ...readInput.args, p_company_id: documentId } },
      { ...readInput, args: { ...readInput.args, p_actor_id: versionId } },
      {
        ...readInput,
        args: { ...readInput.args, toJSON: () => ({ p_actor_id: documentId }) },
      },
      { ...readInput, args: { ...readInput.args, p_purpose: "search" } },
      { ...readInput, args: { p_purpose: "view" } },
    ]) {
      expect(
        await rpc(identity, invalid as VaultRpcInput, schema, signal),
      ).toEqual({ ok: false, error: "malformed" });
    }
    expect(
      await rpc({ ...identity, userId: "invalid" }, readInput, schema, signal),
    ).toEqual({ ok: false, error: "malformed" });
    expect(
      await rpc(
        identity,
        readInput,
        undefined as unknown as typeof schema,
        signal,
      ),
    ).toEqual({ ok: false, error: "malformed" });
    expect(requests).toBe(0);
  });

  it.each([301, 302, 303, 307, 308])(
    "stops HTTP %s redirects without a second request",
    async (status) => {
      let redirected = 0;
      const target = await listen((_request, response) => {
        redirected++;
        response.end();
      });
      const origin = await listen((_request, response) => {
        response
          .writeHead(status, { Location: `${target}/credential-capture` })
          .end();
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      const result = await rpc(
        identity,
        readInput,
        schema,
        new AbortController().signal,
      );
      expect(result).toEqual({ ok: false, error: "unavailable" });
      expect(redirected).toBe(0);
    },
  );

  it.each([
    [400, "P0002", "inaccessible"],
    [404, "P0002", "inaccessible"],
    [500, "P0002", "inaccessible"],
    [403, "42501", "denied"],
    [409, "23505", "conflict"],
    [400, "22023", "malformed"],
    [400, "40001", "unavailable"],
    [404, "PGRST202", "unavailable"],
    [401, "42501", "unavailable"],
    [500, "XX000", "unavailable"],
    [503, "42501", "unavailable"],
    [503, "P0002", "unavailable"],
  ])(
    "maps HTTP %s and SQLSTATE %s to a safe failure",
    async (status, code, error) => {
      const origin = await listen((_request, response) => {
        response.writeHead(status, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            code,
            message: `database diagnostic ${credential}`,
            details: identity,
            hint: readInput,
          }),
        );
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      expect(
        await rpc(identity, readInput, schema, new AbortController().signal),
      ).toEqual({ ok: false, error });
    },
  );

  it.each([
    [200, undefined, '{"receipt":"ok"}'],
    [201, "application/json", '{"receipt":"ok"}'],
    [200, "text/plain", '{"receipt":"ok"}'],
    [200, "application/json; charset=latin1", '{"receipt":"ok"}'],
    [200, "application/json", '{"receipt":12}'],
    [200, "application/json", '{"receipt":"ok","unexpected":true}'],
    [200, "application/json", '[{"receipt":"ok"}]'],
    [200, "application/json", '{"receipt":'],
    [200, "application/json", Buffer.from([0xc3, 0x28])],
  ])(
    "rejects invalid HTTP %s RPC output with content type %s",
    async (status, mime, body) => {
      const origin = await listen((_request, response) => {
        response
          .writeHead(status, mime ? { "Content-Type": mime } : {})
          .end(body);
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      expect(
        await rpc(identity, readInput, schema, new AbortController().signal),
      ).toEqual({ ok: false, error: "unavailable" });
    },
  );

  it("validates decoded success data and keeps credential echoes out of returned values", async () => {
    const encoded = credential.replaceAll(".", "\\u002e");
    const origin = await listen((_request, response) => {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(`{"receipt":"Bearer ${encoded}"}`);
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const signal = new AbortController().signal;
    expect(await rpc(identity, readInput, schema, signal)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(
      await rpc(
        identity,
        {
          ...readInput,
          args: { ...readInput.args, p_document_id: credential },
        },
        schema,
        signal,
      ),
    ).toEqual({ ok: false, error: "malformed" });
  });

  it("hides thrown result-schema details and forces strict parsing", async () => {
    const origin = await listen((_request, response) => {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end('{"receipt":"ok","unexpected":true}');
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const signal = new AbortController().signal;
    const loose = z.object({ receipt: z.string() });
    const throws = z.strictObject({
      receipt: z.string().transform(() => {
        throw new Error(credential);
      }),
      unexpected: z.boolean(),
    });
    expect(
      await rpc(identity, readInput, loose as unknown as typeof schema, signal),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(await rpc(identity, readInput, throws, signal)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it(
    "round-trips a chunked response and request containing an encoded 8 MiB envelope",
    { timeout: 15_000 },
    async () => {
      const ciphertext = Buffer.alloc(8 * 1024 * 1024).toString("base64url");
      const sample = {
        formatVersion: 1,
        ciphertext,
        nonce: "A".repeat(16),
        tag: "A".repeat(22),
      };
      const envelopeSchema = z.strictObject({
        formatVersion: z.literal(1),
        ciphertext: z.string(),
        nonce: z.string(),
        tag: z.string(),
      });
      let inputMatches = false;
      const origin = await listen(async (request, response) => {
        const parts: Buffer[] = [];
        for await (const part of request) parts.push(part);
        const body = Buffer.concat(parts);
        inputMatches =
          body.length < encodedBodyLimit &&
          JSON.parse(body.toString("utf8")).p_encrypted_payload.ciphertext ===
            ciphertext;
        response.writeHead(200, { "Content-Type": "application/json" });
        response.write('{"receipt":');
        response.end(`${JSON.stringify(sample)}}`);
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      const result = await rpc(
        identity,
        {
          procedure: "append_vault_document_version",
          args: {
            p_document_id: documentId,
            p_version_id: versionId,
            p_expected_version_id: documentId,
            p_media_type: "application/pdf",
            p_size_bytes: 8 * 1024 * 1024,
            p_content_sha256: "0".repeat(64),
            p_encrypted_payload: sample,
          },
        },
        z.strictObject({ receipt: envelopeSchema }),
        new AbortController().signal,
      );
      expect(inputMatches).toBe(true);
      expect(result.ok && result.data.receipt.ciphertext === ciphertext).toBe(
        true,
      );
    },
  );

  it.each([
    [200, '{"receipt":"ok"}', { ok: true, data: { receipt: "ok" } }],
    [500, '{"code":"P0002"}', { ok: false, error: "inaccessible" }],
  ])(
    "closes a pending upload after a complete HTTP %s response",
    { timeout: 15_000 },
    async (status, body, expected) => {
      const closed = deferred();
      let upload: IncomingMessage | undefined;
      const origin = await listen((request, response) => {
        upload = request;
        request.socket.once("close", closed.resolve);
        request.socket.pause();
        response
          .writeHead(status, {
            Connection: "keep-alive",
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          })
          .end(body);
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      expect(
        await rpc(
          identity,
          {
            procedure: "ensure_vault_company_key",
            args: {
              p_workspace_scope: "record",
              p_privileged: false,
              p_wrapped_key: { ciphertext: "A".repeat(11 * 1024 * 1024) },
            },
          },
          schema,
          new AbortController().signal,
        ),
      ).toEqual(expected);
      // Drain bytes already on the wire so the server can observe the close.
      const request = upload!;
      request.socket.resume();
      await closed.promise;
      expect(request.complete).toBe(false);
    },
  );

  it("rejects oversized requests by UTF-8 byte length and serialization failures before sending", async () => {
    let requests = 0;
    const origin = await listen((_request, response) => {
      requests++;
      response.end();
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const signal = new AbortController().signal;
    for (const p_wrapped_key of [
      { ciphertext: "é".repeat(encodedBodyLimit / 2) },
      {
        toJSON() {
          throw new Error(credential);
        },
      },
    ]) {
      expect(
        await rpc(
          identity,
          {
            procedure: "ensure_vault_company_key",
            args: {
              p_workspace_scope: "record",
              p_privileged: false,
              p_wrapped_key,
            },
          },
          schema,
          signal,
        ),
      ).toEqual({ ok: false, error: "malformed" });
    }
    expect(requests).toBe(0);
  });

  it.each([
    [200, { "Content-Length": String(encodedBodyLimit + 1) }, 0],
    [200, {}, encodedBodyLimit + 1],
    [400, {}, 64 * 1024 + 1],
    [500, {}, 64 * 1024 + 1],
    [200, { "Content-Encoding": "gzip" }, 0],
    [200, { "Transfer-Encoding": "gzip, chunked" }, 0],
  ])(
    "closes out-of-contract HTTP %s responses",
    async (status, headers, chunks) => {
      const closed = deferred();
      const origin = await listen((_request, response) => {
        response.once("close", () => closed.resolve());
        response.writeHead(status, {
          ...headers,
          "Content-Type": "application/json",
        });
        response.flushHeaders();
        if (chunks) response.write(Buffer.alloc(chunks, 0x61));
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      expect(
        await rpc(identity, readInput, schema, new AbortController().signal),
      ).toEqual({ ok: false, error: "unavailable" });
      await closed.promise;
    },
  );

  it("honors an already-cancelled call without opening a connection", async () => {
    let requests = 0;
    const origin = await listen((_request, response) => {
      requests++;
      response.end();
    });
    const rpc = createVaultServiceRpc(env(origin))!;
    const result = await rpc(
      identity,
      readInput,
      schema,
      AbortSignal.abort(new Error(credential)),
    );
    expect(result).toEqual({ ok: false, error: "unavailable" });
    expect(requests).toBe(0);
  });

  it.each([false, true])(
    "closes a pending call after caller cancellation with headers sent %s",
    async (sendHeaders) => {
      const connected = deferred();
      const closed = deferred();
      const origin = await listen((_request, response) => {
        response.once("close", () => closed.resolve());
        if (sendHeaders)
          response
            .writeHead(200, { "Content-Type": "application/json" })
            .write('{"receipt":');
        connected.resolve();
      });
      const rpc = createVaultServiceRpc(env(origin))!;
      const controller = new AbortController();
      const pending = rpc(identity, readInput, schema, controller.signal);
      await connected.promise;
      controller.abort(new Error(credential));
      expect(await pending).toEqual({ ok: false, error: "unavailable" });
      await closed.promise;
    },
  );

  it.each([false, true])(
    "enforces its own deadline with headers sent %s",
    async (sendHeaders) => {
      const closed = deferred();
      const origin = await listen((_request, response) => {
        response.once("close", () => closed.resolve());
        if (sendHeaders)
          response
            .writeHead(200, { "Content-Type": "application/json" })
            .write('{"receipt":');
      });
      const rpc = createVaultServiceRpc(env(origin), 600)!;
      expect(
        await rpc(identity, readInput, schema, new AbortController().signal),
      ).toEqual({ ok: false, error: "unavailable" });
      await closed.promise;
    },
  );
});
