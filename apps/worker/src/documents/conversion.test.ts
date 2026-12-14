import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  convertDocument,
  DocumentConversionError,
  inspectDocument,
} from "./conversion.ts";
import { MAX_SANDBOX_INPUT_BYTES, runDocumentSandbox } from "./sandbox.ts";

vi.mock("./sandbox.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sandbox.ts")>()),
  runDocumentSandbox: vi.fn(),
}));

const run = vi.mocked(runDocumentSandbox);
const input = Buffer.from("fictional bytes");
const derivative = Buffer.from("%PDF-fictional derivative");
const pages = [
  { page: 1, text: "First fictional page\n\n" },
  { page: 2, text: "Second fictional page\n\n" },
];

function frame(value: unknown, extra = Buffer.alloc(0)) {
  const header = Buffer.from(JSON.stringify(value));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(header.length);
  return Buffer.concat([prefix, header, extra]);
}

beforeEach(() => {
  run.mockReset();
});

describe("document conversion protocol", () => {
  it("inspects only the supplied bytes and derives the media type", async () => {
    const { signal } = new AbortController();
    run.mockResolvedValue(frame({ status: "supported", format: "docx" }));
    await expect(inspectDocument(input, signal)).resolves.toEqual({
      status: "supported",
      format: "docx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    expect(run).toHaveBeenCalledWith("inspect", input, signal);
  });

  it("returns source pages without modifying or emitting the original PDF", async () => {
    const { signal } = new AbortController();
    run.mockResolvedValue(frame({ status: "converted", format: "pdf", pages }));
    await expect(convertDocument(input, signal)).resolves.toEqual({
      status: "text",
      format: "pdf",
      pages,
      canonicalPdf: undefined,
    });
    expect(run).toHaveBeenCalledWith("convert", input, signal);
  });

  it.each([
    ["inspection", inspectDocument],
    ["conversion", convertDocument],
  ] as const)(
    "rejects cancelled %s before starting the sandbox",
    async (_, operation) => {
      const signal = AbortSignal.abort(new Error("fictional abort reason"));
      await expect(operation(input, signal)).rejects.toEqual(
        new DocumentConversionError(),
      );
      expect(run).not.toHaveBeenCalled();
    },
  );

  it("discards an inspection result when cancellation precedes receipt", async () => {
    const controller = new AbortController();
    run.mockImplementation(async () => {
      controller.abort(new Error("fictional abort reason"));
      return frame({ status: "supported", format: "pdf" });
    });
    await expect(inspectDocument(input, controller.signal)).rejects.toEqual(
      new DocumentConversionError(),
    );
  });

  it("returns a copy of the Office PDF derivative separately from blank source pages", async () => {
    const blank = [{ page: 1, text: " \n" }];
    const response = frame(
      { status: "converted", format: "pptx", pages: blank },
      derivative,
    );
    run.mockResolvedValue(response);
    const converted = await convertDocument(input);
    response.fill(0);
    expect(converted).toEqual({
      status: "scanned",
      format: "pptx",
      pages: blank,
      canonicalPdf: derivative,
    });
  });

  it("rejects non-bytes, empty and oversized native byte spans before launching", async () => {
    await expect(
      inspectDocument("data" as unknown as Uint8Array),
    ).resolves.toEqual({
      status: "invalid",
    });
    await expect(convertDocument(new Uint8Array())).resolves.toEqual({
      status: "invalid",
    });
    const bytes = new Uint8Array(MAX_SANDBOX_INPUT_BYTES + 1);
    Object.defineProperty(bytes, "byteLength", { value: 1 });
    await expect(inspectDocument(bytes)).resolves.toEqual({
      status: "limit_exceeded",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it.each(["unsupported", "invalid", "unsafe", "limit_exceeded"])(
    "passes through the fixed %s denial",
    async (status) => {
      run.mockResolvedValue(frame({ status }));
      await expect(inspectDocument(input)).resolves.toEqual({ status });
      await expect(convertDocument(input)).resolves.toEqual({ status });
    },
  );

  it.each([
    ["a missing header", Buffer.alloc(3)],
    ["a truncated header", Buffer.from([0, 0, 0, 2, 0x7b])],
    ["malformed UTF-8", Buffer.from([0, 0, 0, 1, 0xff])],
    [
      "an unexpected format",
      frame({ status: "converted", format: "rtf", pages }),
    ],
    ["unexpected metadata", frame({ status: "invalid", details: "fictional" })],
    [
      "inspect output in convert mode",
      frame({ status: "supported", format: "pdf" }),
    ],
    [
      "unexpected PDF bytes",
      frame({ status: "converted", format: "pdf", pages }, derivative),
    ],
    [
      "missing Office PDF bytes",
      frame({ status: "converted", format: "docx", pages }),
    ],
    [
      "oversized PDF bytes",
      frame(
        { status: "converted", format: "docx", pages },
        Buffer.alloc(MAX_SANDBOX_INPUT_BYTES + 1, "%PDF-"),
      ),
    ],
  ])("fails closed for %s", async (_, output) => {
    run.mockResolvedValue(output);
    await expect(convertDocument(input)).rejects.toEqual(
      new DocumentConversionError(),
    );
  });

  it.each([
    ["empty page list", []],
    ["duplicate page numbers", [pages[0], pages[0]]],
    ["skipped page number", [pages[1]]],
    [
      "too many pages",
      Array.from({ length: 257 }, (_, n) => ({ page: n + 1, text: "" })),
    ],
    [
      "too many UTF-16 units on a page",
      [{ page: 1, text: "🧪".repeat(32_769) }],
    ],
    [
      "too many UTF-16 units overall",
      Array.from({ length: 17 }, (_, n) => ({
        page: n + 1,
        text: "a".repeat(65_536),
      })),
    ],
  ])("rejects %s", async (_, value) => {
    run.mockResolvedValue(
      frame({ status: "converted", format: "pdf", pages: value }),
    );
    const failure = await convertDocument(input).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DocumentConversionError);
  });

  it("accepts the exact per-page UTF-16 budget", async () => {
    run.mockResolvedValue(
      frame({
        status: "converted",
        format: "pdf",
        pages: [{ page: 1, text: "🧪".repeat(32_768) }],
      }),
    );
    expect((await convertDocument(input)).status).toBe("text");
  });

  it("redacts sandbox failures", async () => {
    run.mockRejectedValue(new Error("fictional document and path"));
    const failed = inspectDocument(input);
    await expect(failed).rejects.toMatchObject({
      name: "DocumentConversionError",
      message: "Document inspection or conversion failed",
      stack:
        "DocumentConversionError: Document inspection or conversion failed",
    });
    await expect(failed).rejects.not.toHaveProperty("cause");
  });
});
