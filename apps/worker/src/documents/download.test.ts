import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  generateCompanyKey,
  loadMasterKey,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  sealDocumentPayload,
  type DocumentEncryptionContext,
} from "@opencharter/signing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultVersionReceiptSchema } from "./download-receipts.ts";
import { createVaultDownloadHandler } from "./download.ts";
import { createVaultServiceRpc, type VaultServiceRpc } from "./service-rpc.ts";

const companyId = "10000000-1111-4aaa-8bbb-000000000001";
const userId = "20000000-1111-4aaa-8bbb-000000000002";
const documentId = "30000000-1111-4aaa-8bbb-000000000003";
const versionId = "40000000-1111-4aaa-8bbb-000000000004";
const creatorId = "50000000-1111-4aaa-8bbb-000000000005";
const foreignId = "60000000-1111-4aaa-8bbb-000000000006";
const identity = { companyId, userId, accessToken: "synthetic-user-token" };
const payload = { documentId, versionId };
const fixtureBytes = Buffer.from([0x00, 0x80, 0xff, 0x42]);

beforeEach(() => {
  vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function fixture({
  bytes = fixtureBytes,
  sealFor,
  wrapFor = companyId,
}: {
  bytes?: Buffer;
  sealFor?: Partial<DocumentEncryptionContext>;
  wrapFor?: string;
} = {}) {
  const wrapper = loadMasterKey();
  const key = generateCompanyKey();
  const version = {
    company_id: companyId,
    document_id: documentId,
    document_version_id: versionId,
    version_number: 1,
    media_type: "application/pdf",
    size_bytes: bytes.byteLength,
    created_at: "2026-12-12T12:00:00.012345+00:00",
    created_by: creatorId,
  };
  const receipt = {
    ...version,
    content_sha256: createHash("sha256").update(bytes).digest("hex"),
    encrypted_payload: sealDocumentPayload(
      key,
      { companyId, documentId, versionId, purpose: "original", ...sealFor },
      bytes,
    ),
    wrapped_key: wrapper.wrapCompanyKey(wrapFor, key),
  };
  key.fill(0);

  const unwrappedKeys: Buffer[] = [];
  const unwrapCompanyKey = vi.fn((tenant: string, envelope: unknown) => {
    const unwrapped = wrapper.unwrapCompanyKey(tenant, envelope);
    unwrappedKeys.push(unwrapped);
    return unwrapped;
  });

  return { receipt, version, unwrapCompanyKey, unwrappedKeys };
}

function rpcReturning(
  value: unknown,
  beforeReply?: () => void,
): VaultServiceRpc {
  return async (_identity, _input, schema) => {
    const parsed = schema.strict().safeParse(value);
    beforeReply?.();
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, error: "unavailable" };
  };
}

function changeFirstCharacter(value: string): string {
  return `${value.startsWith("A") ? "B" : "A"}${value.slice(1)}`;
}

function expectClearedKey(keys: Buffer[]) {
  const cleared = keys.map(
    (key) => key.length === 32 && key.every((byte) => byte === 0),
  );
  expect(cleared).toEqual([true]);
}

describe("vault download", () => {
  it("reads the exact historical version with the scoped RPC and rechecks a revoked reader on the next call", async () => {
    const { receipt, unwrapCompanyKey, unwrappedKeys } = fixture();
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const serviceRole = `${encode({ alg: "HS256" })}.${encode({ role: "service_role" })}.${randomBytes(32).toString("base64url")}`;
    const requests: unknown[] = [];
    let authorized = true;
    const server = createServer(async (request, response) => {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part);
      requests.push({
        path: request.url,
        input: JSON.parse(Buffer.concat(parts).toString("utf8")),
        serviceCredential:
          request.headers.authorization === `Bearer ${serviceRole}`,
      });
      response
        .writeHead(authorized ? 200 : 403, {
          "Content-Type": "application/json",
        })
        .end(JSON.stringify(authorized ? receipt : { code: "42501" }));
    });
    try {
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test port.");
      const rpc = createVaultServiceRpc({
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
        SUPABASE_SERVICE_ROLE_KEY: serviceRole,
      });
      if (!rpc) throw new Error("Missing test RPC client.");
      const download = createVaultDownloadHandler(rpc, { unwrapCompanyKey });
      const requested = {
        documentId: documentId.toUpperCase(),
        versionId: versionId.toUpperCase(),
      };
      const signal = new AbortController().signal;

      expect(await download(requested, identity, signal)).toEqual({
        status: 200,
        body: fixtureBytes,
      });
      authorized = false;
      expect(await download(requested, identity, signal)).toEqual({
        status: 403,
      });
      expect(unwrapCompanyKey).toHaveBeenCalledTimes(1);
      expectClearedKey(unwrappedKeys);
      const scopedRequest = {
        path: "/rest/v1/rpc/read_vault_document_version",
        input: {
          p_company_id: companyId,
          p_actor_id: userId,
          p_document_id: documentId,
          p_version_id: versionId,
          p_purpose: "download",
        },
        serviceCredential: true,
      };
      expect(requests).toEqual([scopedRequest, scopedRequest]);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  });

  it.each([0, MAX_DOCUMENT_PAYLOAD_BYTES])(
    "accepts a verified %i-byte original",
    async (size) => {
      const bytes = Buffer.alloc(size, 0xa5);
      const { receipt, unwrapCompanyKey } = fixture({ bytes });
      const download = createVaultDownloadHandler(rpcReturning(receipt), {
        unwrapCompanyKey,
      });
      const result = await download(
        payload,
        identity,
        new AbortController().signal,
      );
      expect(result.status).toBe(200);
      expect(
        result.status === 200 &&
          Buffer.isBuffer(result.body) &&
          result.body.equals(bytes),
      ).toBe(true);
    },
  );

  it.each([
    {},
    { ...payload, documentId: "unqualified-document" },
    { ...payload, versionId: null },
    { ...payload, companyId: foreignId },
    { ...payload, userId: foreignId },
    { ...payload, purpose: "view" },
    { ...payload, encrypted_payload: {} },
    { ...payload, wrapped_key: {} },
  ])("rejects malformed or forged payload %j before RPC", async (input) => {
    const called = vi.fn();
    const { receipt, unwrapCompanyKey } = fixture();
    const download = createVaultDownloadHandler(rpcReturning(receipt, called), {
      unwrapCompanyKey,
    });
    expect(
      await download(input, identity, new AbortController().signal),
    ).toEqual({ status: 400 });
    expect(called).not.toHaveBeenCalled();
    expect(unwrapCompanyKey).not.toHaveBeenCalled();
  });

  it.each([
    ["inaccessible", 404],
    ["denied", 403],
    ["conflict", 409],
    ["malformed", 400],
    ["unavailable", 503],
  ] as const)(
    "maps RPC failure %s to an empty %i response",
    async (error, status) => {
      const rpc: VaultServiceRpc = async () => ({ ok: false, error });
      const { unwrapCompanyKey } = fixture();
      const download = createVaultDownloadHandler(rpc, { unwrapCompanyKey });
      expect(
        await download(payload, identity, new AbortController().signal),
      ).toEqual({ status });
      expect(unwrapCompanyKey).not.toHaveBeenCalled();
    },
  );

  it.each(["company_id", "document_id", "document_version_id"])(
    "rejects a substituted %s before unwrapping",
    async (field) => {
      const { receipt, unwrapCompanyKey } = fixture();
      const download = createVaultDownloadHandler(
        rpcReturning({ ...receipt, [field]: foreignId }),
        { unwrapCompanyKey },
      );
      expect(
        await download(payload, identity, new AbortController().signal),
      ).toEqual({ status: 503 });
      expect(unwrapCompanyKey).not.toHaveBeenCalled();
    },
  );

  it("stops a cancelled read even if the RPC returns a receipt", async () => {
    const controller = new AbortController();
    const { receipt, unwrapCompanyKey } = fixture();
    const download = createVaultDownloadHandler(
      rpcReturning(receipt, () => controller.abort()),
      { unwrapCompanyKey },
    );
    expect(await download(payload, identity, controller.signal)).toEqual({
      status: 503,
    });
    expect(unwrapCompanyKey).not.toHaveBeenCalled();
  });

  it.each([
    { companyId: foreignId },
    { documentId: foreignId },
    { versionId: foreignId },
    { purpose: "pdf" },
  ] satisfies Partial<DocumentEncryptionContext>[])(
    "rejects an original sealed for %j and clears the company key",
    async (sealFor) => {
      const { receipt, unwrapCompanyKey, unwrappedKeys } = fixture({ sealFor });
      const download = createVaultDownloadHandler(rpcReturning(receipt), {
        unwrapCompanyKey,
      });
      expect(
        await download(payload, identity, new AbortController().signal),
      ).toEqual({ status: 503 });
      expectClearedKey(unwrappedKeys);
    },
  );

  it("rejects a company key wrapped for another tenant", async () => {
    const { receipt, unwrapCompanyKey, unwrappedKeys } = fixture({
      wrapFor: foreignId,
    });
    const download = createVaultDownloadHandler(rpcReturning(receipt), {
      unwrapCompanyKey,
    });
    expect(
      await download(payload, identity, new AbortController().signal),
    ).toEqual({ status: 503 });
    expect(unwrapCompanyKey).toHaveBeenCalledOnce();
    expect(unwrappedKeys).toHaveLength(0);
  });

  it.each(["tag", "ciphertext"] as const)(
    "rejects authenticated-envelope %s tampering",
    async (field) => {
      const { receipt, unwrapCompanyKey, unwrappedKeys } = fixture();
      const encrypted_payload = {
        ...receipt.encrypted_payload,
        [field]: changeFirstCharacter(receipt.encrypted_payload[field]),
      };
      const download = createVaultDownloadHandler(
        rpcReturning({ ...receipt, encrypted_payload }),
        { unwrapCompanyKey },
      );
      expect(
        await download(payload, identity, new AbortController().signal),
      ).toEqual({ status: 503 });
      expectClearedKey(unwrappedKeys);
    },
  );

  it("rejects an incorrect digest after authenticating the original and clears the key", async () => {
    const { receipt, unwrapCompanyKey, unwrappedKeys } = fixture();
    const download = createVaultDownloadHandler(
      rpcReturning({ ...receipt, content_sha256: "0".repeat(64) }),
      { unwrapCompanyKey },
    );
    expect(
      await download(payload, identity, new AbortController().signal),
    ).toEqual({ status: 503 });
    expectClearedKey(unwrappedKeys);
  });

  it("fails closed on invalid receipt fields and noncanonical nested envelopes", async () => {
    const { receipt, unwrapCompanyKey } = fixture();
    const original = receipt.encrypted_payload;
    const wrapped = receipt.wrapped_key;
    const invalidReceipts = [
      { ...receipt, extra: true },
      { ...receipt, version_number: 0 },
      { ...receipt, version_number: 2_147_483_648 },
      { ...receipt, created_at: "2026-02-31T12:00:00Z" },
      { ...receipt, created_at: "2026-12-12T12:00:00+01:00" },
      { ...receipt, created_by: null },
      { ...receipt, media_type: "application/pdf; charset=utf-8" },
      { ...receipt, size_bytes: MAX_DOCUMENT_PAYLOAD_BYTES + 1 },
      { ...receipt, size_bytes: receipt.size_bytes - 1 },
      { ...receipt, content_sha256: "A".repeat(64) },
      { ...receipt, encrypted_payload: { ...original, extra: true } },
      { ...receipt, encrypted_payload: { ...original, formatVersion: 2 } },
      { ...receipt, encrypted_payload: { ...original, nonce: "abc" } },
      {
        ...receipt,
        encrypted_payload: {
          ...original,
          tag: `${original.tag.slice(0, -1)}B`,
        },
      },
      {
        ...receipt,
        encrypted_payload: {
          ...original,
          ciphertext: `${original.ciphertext}==`,
        },
      },
      {
        ...receipt,
        encrypted_payload: {
          ...original,
          ciphertext: `${original.ciphertext.slice(0, -1)}B`,
        },
      },
      { ...receipt, wrapped_key: { ...wrapped, masterKeyVersion: 0 } },
      { ...receipt, wrapped_key: { ...wrapped, extra: true } },
      {
        ...receipt,
        wrapped_key: {
          ...wrapped,
          ciphertext: `${wrapped.ciphertext.slice(0, -1)}B`,
        },
      },
    ];
    for (const invalid of invalidReceipts) {
      const download = createVaultDownloadHandler(rpcReturning(invalid), {
        unwrapCompanyKey,
      });
      expect(
        await download(payload, identity, new AbortController().signal),
      ).toEqual({ status: 503 });
    }
    expect(unwrapCompanyKey).not.toHaveBeenCalled();
  });

  it("provides a strict metadata-only version receipt schema for write handlers", () => {
    const { receipt, version } = fixture();
    expect(vaultVersionReceiptSchema.safeParse(version)).toEqual({
      success: true,
      data: version,
    });
    expect(vaultVersionReceiptSchema.safeParse(receipt).success).toBe(false);
  });
});
