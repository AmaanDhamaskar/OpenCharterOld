import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  generateCompanyKey,
  loadMasterKey,
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentEncryptionContext,
} from "@opencharter/signing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docxWithImage, png } from "./conversion-fixtures.ts";
import * as conversion from "./conversion.ts";
import { readExtractionPayloads } from "./extraction-payloads.ts";
import {
  createExtractionRpc,
  type ExtractionCompletion,
} from "./extraction-rpc.ts";
import {
  createExtractionProcessor,
  runDocumentExtraction,
} from "./extraction-worker.ts";
import {
  createLumenAgreementPdf,
  lumenAgreementExpectations,
} from "./lumen-agreement-fixture.ts";
import * as sandbox from "./sandbox.ts";

const context = {
  companyId: "10000000-0000-4000-8000-000000000001",
  documentId: "20000000-0000-4000-8000-000000000002",
  versionId: "30000000-0000-4000-8000-000000000003",
};
const actorId = "40000000-0000-4000-8000-000000000004";
const differentId = "50000000-0000-4000-8000-000000000005";
const pdfMediaType = "application/pdf";
const docxMediaType =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const protectedDiagnostic = "fictional private converter diagnostic";

beforeEach(() => {
  vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function fixture(
  bytes = createLumenAgreementPdf(1),
  {
    mediaType = pdfMediaType,
    purpose = "original",
  }: {
    mediaType?: string;
    purpose?: DocumentEncryptionContext["purpose"];
  } = {},
) {
  const wrapper = loadMasterKey();
  const key = generateCompanyKey();
  const createdAt = new Date().toISOString();
  const claim = Object.freeze({
    company_id: context.companyId,
    document_id: context.documentId,
    document_version_id: context.versionId,
    actor_id: actorId,
    attempt: 1,
    lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
  });
  const receipt = {
    company_id: claim.company_id,
    document_id: claim.document_id,
    document_version_id: claim.document_version_id,
    created_by: actorId,
    version_number: 1,
    media_type: mediaType,
    created_at: createdAt,
    size_bytes: bytes.length,
    content_sha256: createHash("sha256").update(bytes).digest("hex"),
    encrypted_payload: sealDocumentPayload(key, { ...context, purpose }, bytes),
    wrapped_key: wrapper.wrapCompanyKey(context.companyId, key),
  };
  key.fill(0);
  const unwrappedKeys: Buffer[] = [];
  const companyKeys = {
    unwrapCompanyKey: vi.fn((companyId: string, envelope: unknown) => {
      const unwrapped = wrapper.unwrapCompanyKey(companyId, envelope);
      unwrappedKeys.push(unwrapped);
      return unwrapped;
    }),
  };
  const input = { claim, receipt, signal: new AbortController().signal };
  return { input, companyKeys, unwrappedKeys, wrapper };
}

function allZero(bytes: Uint8Array) {
  return bytes.every((byte) => byte === 0);
}

describe("extraction processor", () => {
  it.each([
    "company_id",
    "document_id",
    "document_version_id",
    "created_by",
  ] as const)(
    "rejects a receipt with a different %s before unwrapping or converting",
    async (field) => {
      const { input, companyKeys } = fixture();
      const convert = vi.spyOn(conversion, "convertDocument");
      input.receipt[field] = differentId;

      await expect(
        createExtractionProcessor(companyKeys)(input),
      ).resolves.toEqual({
        ok: false,
        code: "invalid_source",
      });
      expect(companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
      expect(convert).not.toHaveBeenCalled();
    },
  );

  it.each(["purpose", "length", "digest"] as const)(
    "rejects an invalid original %s before conversion and clears its key",
    async (altered) => {
      const { input, companyKeys, unwrappedKeys } = fixture(undefined, {
        purpose: altered === "purpose" ? "pdf" : "original",
      });
      if (altered === "length") input.receipt.size_bytes++;
      if (altered === "digest") input.receipt.content_sha256 = "0".repeat(64);
      const convert = vi.spyOn(conversion, "convertDocument");

      await expect(
        createExtractionProcessor(companyKeys)(input),
      ).resolves.toEqual({
        ok: false,
        code: "invalid_source",
      });
      expect(convert).not.toHaveBeenCalled();
      expect(unwrappedKeys.map(allZero)).toEqual([true]);
    },
  );

  it("classifies unsupported receipt media without opening the original", async () => {
    const { input, companyKeys } = fixture(undefined, {
      mediaType: "image/png",
    });
    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({
      ok: false,
      code: "unsupported_format",
    });
    expect(companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
  });

  it("returns a fixed retry code on key service failure", async () => {
    const { input, companyKeys } = fixture();
    companyKeys.unwrapCompanyKey.mockImplementation(() => {
      throw new Error(protectedDiagnostic);
    });
    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({
      ok: false,
      code: "processing_failed",
    });
  });

  it.each([
    ["unsupported", "unsupported_format"],
    ["invalid", "invalid_source"],
    ["unsafe", "invalid_source"],
    ["limit_exceeded", "invalid_source"],
  ] as const)("classifies %s converter refusals", async (status, code) => {
    const { input, companyKeys, unwrappedKeys } = fixture();
    const convert = vi
      .spyOn(conversion, "convertDocument")
      .mockResolvedValue({ status });
    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({ ok: false, code });
    expect(convert.mock.calls[0][1]).toBe(input.signal);
    expect(allZero(convert.mock.calls[0][0])).toBe(true);
    expect(unwrappedKeys.map(allZero)).toEqual([true]);
  });

  it("rejects a converted format that disagrees with the authenticated receipt", async () => {
    const { input, companyKeys } = fixture(undefined, {
      mediaType: docxMediaType,
    });
    vi.spyOn(conversion, "convertDocument").mockResolvedValue({
      status: "text",
      format: "pdf",
      pages: [{ page: 1, text: "Party: Fictional" }],
      canonicalPdf: undefined,
    });
    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({ ok: false, code: "invalid_source" });
  });

  it("requires the canonical PDF for Office results", async () => {
    const { input, companyKeys } = fixture(undefined, {
      mediaType: docxMediaType,
    });
    vi.spyOn(conversion, "convertDocument").mockResolvedValue({
      status: "scanned",
      format: "docx",
      pages: [{ page: 1, text: "" }],
      canonicalPdf: undefined,
    });
    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({ ok: false, code: "conversion_failed" });
  });

  it("rejects out-of-order pages and clears the original, key and derivative", async () => {
    const { input, companyKeys, unwrappedKeys } = fixture(undefined, {
      mediaType: docxMediaType,
    });
    const canonicalPdf = Buffer.from(createLumenAgreementPdf(1));
    const convert = vi.spyOn(conversion, "convertDocument").mockResolvedValue({
      status: "text",
      format: "docx",
      pages: [{ page: 2, text: "Party: Fictional" }],
      canonicalPdf,
    });

    await expect(
      createExtractionProcessor(companyKeys)(input),
    ).resolves.toEqual({ ok: false, code: "processing_failed" });
    expect(allZero(convert.mock.calls[0][0])).toBe(true);
    expect(allZero(canonicalPdf)).toBe(true);
    expect(unwrappedKeys.map(allZero)).toEqual([true]);
  });
});

async function runThroughTransport(
  { input, companyKeys }: ReturnType<typeof fixture>,
  {
    denied = false,
    loseCompletion = false,
    shutdown = new AbortController(),
  } = {},
) {
  const requests: { procedure: string | undefined; body: string }[] = [];
  const publications: ExtractionCompletion[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const procedure = request.url?.split("/").at(-1);
    requests.push({ procedure, body });
    const reply = (data: unknown, status = 200) => {
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };
    const { claim, receipt } = input;
    switch (procedure) {
      case "claim_document_extraction_job":
        if (requests.length === 1) reply(claim);
        else {
          reply(null);
          shutdown.abort();
        }
        break;
      case "read_document_extraction_source":
        if (denied) reply({ code: "P0002", message: protectedDiagnostic }, 404);
        else reply(receipt);
        break;
      case "fail_document_extraction_job":
        reply({
          status: "queued",
          available_at: new Date(Date.now() + 30_000).toISOString(),
          finished_at: null,
          last_error_code: "conversion_failed",
        });
        break;
      case "complete_document_extraction_job": {
        const publication = JSON.parse(body) as ExtractionCompletion;
        publications.push(publication);
        if (loseCompletion && publications.length === 1) {
          response.destroy();
          break;
        }
        reply({
          company_id: claim.company_id,
          document_id: claim.document_id,
          document_version_id: claim.document_version_id,
          attempt: claim.attempt,
          status: "succeeded",
          finished_at: new Date().toISOString(),
          text_status: publication.p_text_status,
          page_count: publication.p_page_count,
          proposal_count: publication.p_proposal_count,
          has_pdf: publication.p_pdf_envelope !== null,
        });
        break;
      }
      default:
        reply({ code: "42501" }, 403);
    }
  });

  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test listener");
    const credential = `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from('{"role":"service_role"}').toString("base64url")}.${randomBytes(32).toString("base64url")}`;
    const rpc = createExtractionRpc(context.companyId, {
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SERVICE_ROLE_KEY: credential,
    });
    if (!rpc) throw new Error("Missing test RPC client");
    await runDocumentExtraction({ rpc, companyKeys, signal: shutdown.signal });
    return { requests, publications };
  } finally {
    shutdown.abort();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

const claim = "claim_document_extraction_job";
const read = "read_document_extraction_source";
const complete = "complete_document_extraction_job";
const fail = "fail_document_extraction_job";

describe("callable extraction loop", () => {
  it("publishes validated offline suggestions and no PDF derivative for readable PDFs", async () => {
    const source = fixture();
    const pages = [{ page: 1, text: "Party: Fictional" }];
    vi.spyOn(conversion, "convertDocument").mockResolvedValue({
      status: "text",
      format: "pdf",
      pages,
      canonicalPdf: undefined,
    });
    const { requests, publications } = await runThroughTransport(source);
    expect(requests.map(({ procedure }) => procedure)).toEqual([
      claim,
      read,
      complete,
      claim,
    ]);
    expect(openPublication(source, publications[0])).toEqual({
      pages,
      proposals: [
        {
          field: "party",
          value: "Fictional",
          source: { page: 1, start: 7, end: 16, quote: "Fictional" },
        },
      ],
      pdf: null,
    });
  });

  it("stops at a source denied by the nonprivileged authority check", async () => {
    const source = fixture();
    const convert = vi.spyOn(conversion, "convertDocument");
    const { requests } = await runThroughTransport(source, { denied: true });
    expect(requests.map(({ procedure }) => procedure)).toEqual([
      claim,
      read,
      claim,
    ]);
    expect(source.companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
    expect(convert).not.toHaveBeenCalled();
  });

  it("sends only scoped identifiers and a fixed retryable conversion code on failure", async () => {
    const source = fixture();
    vi.spyOn(conversion, "convertDocument").mockRejectedValue(
      new Error(protectedDiagnostic),
    );
    const { requests } = await runThroughTransport(source);
    expect(requests.map(({ procedure }) => procedure)).toEqual([
      claim,
      read,
      fail,
      claim,
    ]);
    expect(JSON.parse(requests[2].body)).toEqual({
      p_company_id: context.companyId,
      p_document_id: context.documentId,
      p_version_id: context.versionId,
      p_attempt: source.input.claim.attempt,
      p_error_code: "conversion_failed",
    });
    expect(source.unwrappedKeys.map(allZero)).toEqual([true]);
  });
});

function openPublication(
  { input, wrapper }: ReturnType<typeof fixture>,
  publication: ExtractionCompletion,
) {
  const key = wrapper.unwrapCompanyKey(
    context.companyId,
    input.receipt.wrapped_key,
  );
  try {
    const receive = (
      purpose: DocumentEncryptionContext["purpose"],
      envelope: ExtractionCompletion["p_text_envelope"],
    ) => openDocumentPayload(key, { ...context, purpose }, envelope);
    const result = readExtractionPayloads(
      receive("text", publication.p_text_envelope),
      receive("suggestions", publication.p_suggestions_envelope),
      {
        page_count: publication.p_page_count,
        proposal_count: publication.p_proposal_count,
        text_status: publication.p_text_status,
      },
    );
    return {
      ...result,
      pdf:
        publication.p_pdf_envelope &&
        receive("pdf", publication.p_pdf_envelope),
    };
  } finally {
    key.fill(0);
  }
}

describe.skipIf(process.env.OPENCHARTER_CONVERSION_INTEGRATION !== "1")(
  "isolated extraction and encrypted publication",
  () => {
    it.each([1, 2] as const)(
      "publishes exact Lumen v%i citations and replays the same encrypted completion",
      async (version) => {
        const source = fixture(createLumenAgreementPdf(version));
        const { requests, publications } = await runThroughTransport(source, {
          loseCompletion: true,
        });
        expect(requests.map(({ procedure }) => procedure)).toEqual([
          claim,
          read,
          complete,
          complete,
          claim,
        ]);
        expect(requests[2].body === requests[3].body).toBe(true);
        expect(requests[2].body).not.toContain("Lumen Labs");
        const { pages, proposals, pdf } = openPublication(
          source,
          publications[0],
        );
        expect(pages.map(({ page }) => page)).toEqual([1, 2]);
        expect(pdf).toBeNull();
        expect(proposals).toEqual(
          lumenAgreementExpectations[version].map(
            ({ field, value, quote, occurrence, page }) => {
              const text = pages[page - 1].text;
              const start = text
                .split(quote)
                .slice(0, occurrence)
                .join(quote).length;
              return {
                field,
                value,
                source: { page, start, end: start + quote.length, quote },
              };
            },
          ),
        );
        expect(source.unwrappedKeys.map(allZero)).toEqual([true]);
      },
      45_000,
    );

    it("publishes a real image-only Office conversion with a canonical PDF and empty suggestions", async () => {
      const source = fixture(docxWithImage("png", png(), { imageOnly: true }), {
        mediaType: docxMediaType,
      });
      const { requests, publications } = await runThroughTransport(source);
      expect(requests.map(({ procedure }) => procedure)).toEqual([
        claim,
        read,
        complete,
        claim,
      ]);
      expect(publications[0]).toMatchObject({
        p_text_status: "scanned",
        p_page_count: 1,
        p_proposal_count: 0,
      });
      const { pages, proposals, pdf } = openPublication(
        source,
        publications[0],
      );
      expect(pages).toEqual([{ page: 1, text: "" }]);
      expect(proposals).toEqual([]);
      if (!pdf) throw new Error("Missing Office PDF derivative");
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(/\/Subtype\s*\/Image\b/u.test(pdf.toString("latin1"))).toBe(true);
      await expect(conversion.convertDocument(pdf)).resolves.toMatchObject({
        status: "scanned",
        format: "pdf",
        pages,
      });
    }, 65_000);

    it("drains a real conversion cancelled during active work and sends no settlement", async () => {
      const shutdown = new AbortController();
      const source = fixture();
      const run = sandbox.runDocumentSandbox;
      let cancelled = false;
      const probe = vi
        .spyOn(sandbox, "runDocumentSandbox")
        .mockImplementation((mode, bytes, signal) => {
          const running = run(mode, bytes, signal);
          const abort = setImmediate(() =>
            shutdown.abort(new Error(protectedDiagnostic)),
          );
          return running
            .catch((error: unknown) => {
              cancelled = signal?.aborted === true;
              throw error;
            })
            .finally(() => clearImmediate(abort));
        });
      const { requests } = await runThroughTransport(source, { shutdown });
      expect(probe).toHaveBeenCalledTimes(1);
      expect(cancelled).toBe(true);
      expect(requests.map(({ procedure }) => procedure)).toEqual([claim, read]);
      expect(source.unwrappedKeys.map(allZero)).toEqual([true]);
    }, 25_000);
  },
);
