import { randomBytes } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runExtractionPolling } from "./extraction-polling.ts";
import {
  createExtractionRpc,
  type ExtractionCompletion,
  type ExtractionFailureCode,
} from "./extraction-rpc.ts";
import { createVaultServiceRpc, type VaultRpcInput } from "./service-rpc.ts";

const servers: Server[] = [];
const companyId = "10000000-0000-4000-8000-00000000000a";
const otherId = "20000000-0000-4000-8000-000000000002";
const actorId = "30000000-0000-4000-8000-000000000003";
const documentId = "40000000-0000-4000-8000-000000000004";
const versionId = "50000000-0000-4000-8000-000000000005";
const time = "2026-12-13T09:31:45.867123+00:00";
const serviceCredential = [
  Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
  Buffer.from('{"role":"service_role"}').toString("base64url"),
  randomBytes(32).toString("base64url"),
].join(".");
const claimWire = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: versionId,
  actor_id: actorId,
  attempt: 2,
  lease_expires_at: "2026-12-13T09:33:45.867123+00:00",
};
const leaseWire = {
  p_company_id: companyId,
  p_document_id: documentId,
  p_version_id: versionId,
  p_attempt: claimWire.attempt,
};

function envelope(bytes: number) {
  return {
    formatVersion: 1 as const,
    nonce: "A".repeat(16),
    ciphertext: Buffer.alloc(bytes).toString("base64url"),
    tag: "A".repeat(22),
  };
}

const originalWire = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: versionId,
  version_number: 1,
  media_type: "application/pdf",
  size_bytes: 12,
  created_at: time,
  created_by: actorId,
  content_sha256: "0".repeat(64),
  encrypted_payload: envelope(12),
  wrapped_key: { ...envelope(32), masterKeyVersion: 1 },
};
const completionInput = {
  p_text_status: "text",
  p_page_count: 2,
  p_proposal_count: 0,
  p_text_envelope: envelope(20),
  p_suggestions_envelope: envelope(2),
  p_pdf_envelope: null,
} satisfies ExtractionCompletion;
const completionWire = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: versionId,
  attempt: claimWire.attempt,
  status: "succeeded",
  finished_at: time,
  text_status: completionInput.p_text_status,
  page_count: completionInput.p_page_count,
  proposal_count: completionInput.p_proposal_count,
  has_pdf: false,
};
const retryWire = {
  status: "queued",
  available_at: "2026-12-13T09:32:45.867123+00:00",
  finished_at: null,
  last_error_code: "conversion_failed",
};
const terminalWire = {
  status: "failed",
  available_at: null,
  finished_at: time,
  last_error_code: "invalid_source",
};
const paths = {
  claim: "/rest/v1/rpc/claim_document_extraction_job",
  read: "/rest/v1/rpc/read_document_extraction_source",
  fail: "/rest/v1/rpc/fail_document_extraction_job",
  complete: "/rest/v1/rpc/complete_document_extraction_job",
};
const signal = new AbortController().signal;
const malformed = { ok: false, error: "malformed" };
const unavailable = { ok: false, error: "unavailable" };

function config(origin: string) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: origin,
    SUPABASE_SERVICE_ROLE_KEY: serviceCredential,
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

async function fixture(
  reply: (url: string | undefined) => { data: unknown; status?: number },
) {
  const requests: unknown[] = [];
  const origin = await listen(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    requests.push({
      path: request.url,
      body: JSON.parse(bytes.toString("utf8")),
      safeHeaders:
        request.method === "POST" &&
        request.headers.authorization === `Bearer ${serviceCredential}` &&
        request.headers.apikey === serviceCredential &&
        request.headers.cookie === undefined &&
        request.headers["accept-encoding"] === "identity" &&
        request.headers["cache-control"] === "no-store" &&
        request.headers["content-length"] === String(bytes.byteLength),
    });
    const { data, status = 200 } = reply(request.url);
    response
      .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify(data));
  });
  return {
    origin,
    requests,
    rpc: createExtractionRpc(companyId, config(origin))!,
  };
}

async function getClaim(
  rpc: NonNullable<ReturnType<typeof createExtractionRpc>>,
) {
  const claim = await rpc.claim(signal);
  if (!claim.ok || !claim.data) throw new Error("Expected a synthetic claim.");
  return claim.data;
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

describe("background extraction RPC", () => {
  it.each(["wall", "monotonic"] as const)(
    "does not dispatch a completion serialized at the %s lease cutoff",
    async (clock) => {
      const shutdown = new AbortController();
      let wall = Date.now();
      let elapsed = 0;
      const leaseExpiresAt = wall + (clock === "wall" ? 60_000 : 140_000);
      let claims = 0;
      const { rpc, requests } = await fixture((path) => {
        if (path === paths.claim) {
          if (++claims === 2) shutdown.abort();
          return {
            data: {
              ...claimWire,
              lease_expires_at: new Date(leaseExpiresAt).toISOString(),
            },
          };
        }
        if (path === paths.read) return { data: originalWire };
        return { data: completionWire };
      });

      let serializations = 0;
      const stringify = JSON.stringify;
      const wallClock = vi.spyOn(Date, "now").mockImplementation(() => wall);
      const monotonicClock = vi
        .spyOn(performance, "now")
        .mockImplementation(() => elapsed);
      const serialization = vi
        .spyOn(JSON, "stringify")
        .mockImplementation((...args: Parameters<typeof JSON.stringify>) => {
          const body = stringify(...args);
          const [value] = args;
          if (
            typeof value === "object" &&
            value !== null &&
            Object.hasOwn(value, "p_text_envelope")
          ) {
            serializations++;
            if (clock === "wall") wall += 1;
            else elapsed += 1;
          }
          return body;
        });
      try {
        await runExtractionPolling(
          rpc,
          async () => {
            if (clock === "wall") wall = leaseExpiresAt - 1_001;
            else elapsed = 118_999;
            return { ok: true, publication: completionInput };
          },
          shutdown.signal,
        );
        expect(serializations).toBe(1);
        expect(requests).toMatchObject([
          { path: paths.claim },
          { path: paths.read },
          { path: paths.claim },
        ]);
      } finally {
        shutdown.abort();
        serialization.mockRestore();
        monotonicClock.mockRestore();
        wallClock.mockRestore();
      }
    },
  );

  it("uses the configured company and exchanges the exact scalar JSONB RPC contracts", async () => {
    let polls = 0;
    const { rpc, requests } = await fixture((url) => {
      if (url === paths.claim) {
        polls++;
        return {
          data: [null, { ...claimWire, attempt: 1 }, claimWire][polls - 1],
        };
      }
      if (url === paths.read) return { data: originalWire };
      if (url === paths.fail) return { data: retryWire };
      return { data: completionWire };
    });

    expect(await rpc.claim(signal)).toEqual({ ok: true, data: null });
    const first = await getClaim(rpc);
    expect(first).toEqual({ ...claimWire, attempt: 1 });
    expect(Object.isFrozen(first)).toBe(true);
    expect(await rpc.readOriginal(first, signal)).toEqual({
      ok: true,
      data: originalWire,
    });
    expect(await rpc.fail(first, "conversion_failed", signal)).toEqual({
      ok: true,
      data: retryWire,
    });
    const second = await getClaim(rpc);
    expect(second).toEqual(claimWire);
    const expected = { ok: true, data: completionWire };
    expect(await rpc.complete(second, completionInput, signal)).toEqual(
      expected,
    );
    expect(await rpc.complete(second, completionInput, signal)).toEqual(
      expected,
    );
    expect(requests).toEqual(
      [
        [paths.claim, { p_company_id: companyId }],
        [paths.claim, { p_company_id: companyId }],
        [paths.read, { ...leaseWire, p_attempt: 1 }],
        [
          paths.fail,
          { ...leaseWire, p_attempt: 1, p_error_code: "conversion_failed" },
        ],
        [paths.claim, { p_company_id: companyId }],
        [paths.complete, { ...leaseWire, ...completionInput }],
        [paths.complete, { ...leaseWire, ...completionInput }],
      ].map(([path, body]) => ({ path, body, safeHeaders: true })),
    );
  });

  it("rejects invalid configuration, forged claims and synchronous job procedure calls", async () => {
    const { origin, requests, rpc } = await fixture(() => ({
      data: claimWire,
    }));
    expect(createExtractionRpc("invalid", config(origin))).toBeNull();
    expect(
      createExtractionRpc(companyId, config("http://localhost")),
    ).toBeNull();
    expect(
      createExtractionRpc(companyId, {
        ...config(origin),
        SUPABASE_SERVICE_ROLE_KEY: "invalid",
      }),
    ).toBeNull();
    expect(createExtractionRpc(companyId, config(origin), 10_001)).toBeNull();

    // The company ID is canonicalized once at client creation.
    const freshRpc = createExtractionRpc(
      companyId.toUpperCase(),
      config(origin),
    )!;
    const claim = await getClaim(freshRpc);
    for (const forged of [
      claim,
      { ...claim, company_id: otherId },
      { ...claim, attempt: 3 },
    ]) {
      expect(await rpc.readOriginal(forged, signal)).toEqual(malformed);
      expect(await rpc.fail(forged, "processing_failed", signal)).toEqual(
        malformed,
      );
      expect(await rpc.complete(forged, completionInput, signal)).toEqual(
        malformed,
      );
    }
    expect(await freshRpc.readOriginal({ ...claim }, signal)).toEqual(
      malformed,
    );
    expect(
      await freshRpc.fail(
        claim,
        "source_unavailable" as ExtractionFailureCode,
        signal,
      ),
    ).toEqual(malformed);

    const vault = createVaultServiceRpc(config(origin))!;
    for (const path of Object.values(paths)) {
      expect(
        await vault(
          { companyId, userId: actorId },
          { procedure: path.split("/").at(-1), args: {} } as VaultRpcInput,
          z.strictObject({}),
          signal,
        ),
      ).toEqual(malformed);
    }
    expect(requests).toEqual([
      {
        path: paths.claim,
        body: { p_company_id: companyId },
        safeHeaders: true,
      },
    ]);
  });

  it("rejects malformed claims and claims for other companies", async () => {
    const invalidClaims = [
      [claimWire],
      {},
      { ...claimWire, company_id: otherId },
      { ...claimWire, actor_id: undefined },
      { ...claimWire, document_version_id: "invalid" },
      { ...claimWire, attempt: "2" },
      { ...claimWire, attempt: 0 },
      { ...claimWire, attempt: 4 },
      { ...claimWire, lease_expires_at: "2026-12-13T09:33:45.867123+01:00" },
      { ...claimWire, lease_expires_at: "2026-12-13T09:33:45.8671234Z" },
      { ...claimWire, source: "extra field" },
    ];
    let index = 0;
    const { rpc } = await fixture(() => ({ data: invalidClaims[index++] }));
    for (let remaining = invalidClaims.length; remaining > 0; remaining--)
      expect(await rpc.claim(signal)).toEqual(unavailable);
  });

  it("checks the original receipt framing, content length and the exact claim identities", async () => {
    const invalidReceipts = [
      { ...originalWire, company_id: otherId },
      { ...originalWire, document_id: otherId },
      { ...originalWire, document_version_id: otherId },
      { ...originalWire, created_by: otherId },
      { ...originalWire, content_sha256: "not-a-digest" },
      { ...originalWire, size_bytes: originalWire.size_bytes + 1 },
      {
        ...originalWire,
        encrypted_payload: { ...originalWire.encrypted_payload, nonce: "X" },
      },
      {
        ...originalWire,
        wrapped_key: { ...originalWire.wrapped_key, extra: "invalid" },
      },
      { ...originalWire, attempt: claimWire.attempt },
    ];
    let index = 0;
    const { rpc } = await fixture((url) => ({
      data: url === paths.claim ? claimWire : invalidReceipts[index++],
    }));
    const claim = await getClaim(rpc);
    for (let remaining = invalidReceipts.length; remaining > 0; remaining--)
      expect(await rpc.readOriginal(claim, signal)).toEqual(unavailable);
  });

  it("checks failure status, timestamp pairing and matching error code", async () => {
    const receipts = [
      { ...retryWire, last_error_code: "processing_failed" },
      { ...retryWire, finished_at: time },
      { ...retryWire, available_at: null },
      { ...retryWire, details: "invalid" },
      { ...terminalWire, last_error_code: "conversion_failed" },
      terminalWire,
      { ...terminalWire, last_error_code: "processing_failed" },
    ];
    let index = 0;
    let attempt = 2;
    const { rpc } = await fixture((url) => ({
      data:
        url === paths.claim
          ? { ...claimWire, attempt: attempt++ }
          : receipts[index++],
    }));
    const second = await getClaim(rpc);
    for (let remaining = 5; remaining > 0; remaining--) {
      expect(await rpc.fail(second, "conversion_failed", signal)).toEqual(
        unavailable,
      );
    }
    expect(await rpc.fail(second, "invalid_source", signal)).toEqual({
      ok: true,
      data: terminalWire,
    });
    const third = await getClaim(rpc);
    expect(await rpc.fail(third, "processing_failed", signal)).toEqual({
      ok: true,
      data: receipts[6],
    });
  });

  it("rejects unexpected completion fields, invalid counts and malformed envelopes before dispatch", async () => {
    const { rpc, requests } = await fixture(() => ({ data: claimWire }));
    const claim = await getClaim(rpc);
    const maximum = 8 * 1024 * 1024;
    for (const invalid of [
      { p_company_id: otherId },
      { p_actor_id: otherId },
      { p_document_id: otherId },
      { p_version_id: otherId },
      { p_attempt: 3 },
      { p_page_count: 0 },
      { p_page_count: 257 },
      { p_page_count: 1.5 },
      { p_proposal_count: -1 },
      { p_proposal_count: 129 },
      {
        p_proposal_count: 1,
        p_text_status: "scanned",
        p_suggestions_envelope: envelope(20),
      },
      { p_text_status: "reading" },
      { p_text_envelope: envelope(2) },
      { p_text_envelope: envelope(maximum + 1) },
      { p_text_envelope: { ...envelope(8), extra: true } },
      { p_suggestions_envelope: { ...envelope(2), ciphertext: "AAB" } },
      { p_suggestions_envelope: { ...envelope(2), tag: "A".repeat(21) + "B" } },
      {
        p_suggestions_envelope: { ...envelope(2), nonce: "-".repeat(15) + "=" },
      },
      { p_suggestions_envelope: envelope(3) },
      { p_proposal_count: 1, p_suggestions_envelope: envelope(2) },
      { p_pdf_envelope: envelope(0) },
      { p_pdf_envelope: undefined },
    ]) {
      expect(
        await rpc.complete(
          claim,
          { ...completionInput, ...invalid } as ExtractionCompletion,
          signal,
        ),
      ).toEqual(malformed);
    }
    expect(requests).toHaveLength(1);
  });

  it("checks all scope and requested result metadata in a completion receipt", async () => {
    const receipts = [
      { ...completionWire, company_id: otherId },
      { ...completionWire, document_id: otherId },
      { ...completionWire, document_version_id: otherId },
      { ...completionWire, attempt: 1 },
      { ...completionWire, status: "running" },
      { ...completionWire, finished_at: null },
      { ...completionWire, text_status: "scanned" },
      { ...completionWire, page_count: 3 },
      { ...completionWire, proposal_count: 1 },
      { ...completionWire, has_pdf: true },
      { ...completionWire, p_text_envelope: envelope(20) },
    ];
    let index = 0;
    const { rpc } = await fixture((url) => ({
      data: url === paths.claim ? claimWire : receipts[index++],
    }));
    const claim = await getClaim(rpc);
    for (let remaining = receipts.length; remaining > 0; remaining--)
      expect(await rpc.complete(claim, completionInput, signal)).toEqual(
        unavailable,
      );
  });

  it("returns only safe categories for authority loss and known PostgREST failures", async () => {
    let postgrestError = { status: 500, code: "P0002" };
    const { rpc } = await fixture((url) => {
      if (url === paths.claim) return { data: claimWire };
      return {
        status: postgrestError.status,
        data: {
          code: postgrestError.code,
          message: "Fictional sensitive data",
          details: serviceCredential,
          hint: null,
        },
      };
    });
    const claim = await getClaim(rpc);
    const inaccessible = { ok: false, error: "inaccessible" };
    expect(await rpc.readOriginal(claim, signal)).toEqual(inaccessible);
    expect(await rpc.fail(claim, "processing_failed", signal)).toEqual(
      inaccessible,
    );
    expect(await rpc.complete(claim, completionInput, signal)).toEqual(
      inaccessible,
    );
    for (const [status, code, error] of [
      [403, "42501", "denied"],
      [400, "22023", "malformed"],
      [409, "23505", "conflict"],
      [500, "40001", "serialization"],
      [500, "XX000", "unavailable"],
    ] as const) {
      postgrestError = { status, code };
      expect(await rpc.complete(claim, completionInput, signal)).toEqual({
        ok: false,
        error,
      });
    }
  });

  it(
    "allows a near-maximum combined publication only on the worker completion path",
    { timeout: 15_000 },
    async () => {
      const maximum = envelope(8 * 1024 * 1024);
      const publication = {
        ...completionInput,
        p_page_count: 256,
        p_proposal_count: 128,
        p_text_envelope: maximum,
        p_suggestions_envelope: maximum,
        p_pdf_envelope: maximum,
      };
      const responseReceipt = {
        ...completionWire,
        page_count: 256,
        proposal_count: 128,
        has_pdf: true,
      };
      const completionBody = { ...publication, ...leaseWire };
      const bytes = Buffer.byteLength(JSON.stringify(completionBody));
      expect(bytes).toBeGreaterThan(12 * 1024 * 1024);
      expect(bytes).toBeLessThanOrEqual(33 * 1024 * 1024);
      let matchesPublication = false;
      let seen = 0;
      const origin = await listen(async (request, response) => {
        seen++;
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        if (request.url === paths.complete) {
          matchesPublication =
            body.byteLength === bytes &&
            request.headers["content-length"] === String(bytes) &&
            isDeepStrictEqual(
              JSON.parse(body.toString("utf8")),
              completionBody,
            );
        }
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify(
            request.url === paths.claim ? claimWire : responseReceipt,
          ),
        );
      });
      const rpc = createExtractionRpc(companyId, config(origin))!;
      expect(
        await rpc.complete(await getClaim(rpc), publication, signal),
      ).toEqual({
        ok: true,
        data: responseReceipt,
      });
      expect(matchesPublication).toBe(true);

      const vault = createVaultServiceRpc(config(origin))!;
      expect(
        await vault(
          { companyId, userId: actorId },
          {
            procedure: "ensure_vault_company_key",
            args: {
              p_workspace_scope: "record",
              p_privileged: false,
              p_wrapped_key: publication,
            },
          },
          z.strictObject({}),
          signal,
        ),
      ).toEqual(malformed);
      expect(seen).toBe(2);
    },
  );

  it.each([
    [200, 12 * 1024 * 1024],
    [500, 64 * 1024],
  ])(
    "bounds chunked completion responses with status %s",
    async (status, limit) => {
      const origin = await listen((request, response) => {
        if (request.url === paths.claim) {
          response
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(claimWire));
          return;
        }
        const data = status === 200 ? completionWire : { code: "P0002" };
        response.writeHead(status, { "Content-Type": "application/json" });
        response.write(JSON.stringify(data));
        response.end(" ".repeat(limit));
      });
      const rpc = createExtractionRpc(companyId, config(origin))!;
      expect(
        await rpc.complete(await getClaim(rpc), completionInput, signal),
      ).toEqual(unavailable);
    },
  );

  it("stops redirects and honors pre-cancellation without sending credentials", async () => {
    let called = 0;
    let redirectTarget = 0;
    const redirect = await listen((_request, response) => {
      redirectTarget++;
      response.end();
    });
    const origin = await listen((_request, response) => {
      called++;
      response.writeHead(307, { Location: redirect }).end();
    });
    const rpc = createExtractionRpc(companyId, config(origin))!;
    expect(await rpc.claim(AbortSignal.abort())).toEqual(unavailable);
    expect(called).toBe(0);
    expect(await rpc.claim(signal)).toEqual(unavailable);
    expect(called).toBe(1);
    expect(redirectTarget).toBe(0);
  });

  it.each([true, false])(
    "closes a stalled original response when cancelled by the caller %s",
    async (cancel) => {
      const waiting = deferred();
      const closed = deferred();
      const origin = await listen((request, response) => {
        response.writeHead(200, { "Content-Type": "application/json" });
        if (request.url === paths.claim) {
          response.end(JSON.stringify(claimWire));
        } else {
          response.once("close", closed.resolve);
          response.write('{"company_id":');
          waiting.resolve();
        }
      });
      const rpc = createExtractionRpc(companyId, config(origin), 700)!;
      const controller = new AbortController();
      const claim = await getClaim(rpc);
      const pending = rpc.readOriginal(claim, controller.signal);
      await waiting.promise;
      if (cancel) controller.abort(new Error(serviceCredential));
      expect(await pending).toEqual(unavailable);
      await closed.promise;
    },
  );
});
