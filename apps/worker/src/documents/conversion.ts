import { types } from "node:util";
import { z } from "zod";
import { MAX_SANDBOX_INPUT_BYTES, runDocumentSandbox } from "./sandbox.ts";

const mediaTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;
const format = z.enum(["pdf", "docx", "pptx"]);
const rejected = z.strictObject({
  status: z.enum(["unsupported", "invalid", "unsafe", "limit_exceeded"]),
});
const pages = z
  .array(
    z.strictObject({
      page: z.int().min(1).max(256),
      text: z.string().refine((text) => text.length <= 65_536),
    }),
  )
  .min(1)
  .max(256)
  .refine(
    (value) =>
      value.every((entry, index) => entry.page === index + 1) &&
      value.reduce((length, entry) => length + entry.text.length, 0) <=
        1_048_576,
  );
const reply = z.union([
  rejected,
  z.strictObject({ status: z.literal("supported"), format }),
  z.strictObject({ status: z.literal("converted"), format, pages }),
]);
const inputSchema = z.custom<Uint8Array>(types.isUint8Array);
const byteLength = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  "byteLength",
)!.get!;
const utf8 = new TextDecoder("utf-8", { fatal: true });

export class DocumentConversionError extends Error {
  constructor() {
    super("Document inspection or conversion failed");
    this.name = "DocumentConversionError";
    this.stack = `${this.name}: ${this.message}`;
  }
}

function validateInput(
  input: Uint8Array,
  signal?: AbortSignal,
): z.infer<typeof rejected> | undefined {
  if (signal?.aborted) throw new DocumentConversionError();
  if (!inputSchema.safeParse(input).success) return { status: "invalid" };
  const length = byteLength.call(input);
  if (length === 0) return { status: "invalid" };
  if (length > MAX_SANDBOX_INPUT_BYTES) return { status: "limit_exceeded" };
}

async function request(
  mode: "inspect" | "convert",
  input: Uint8Array,
  signal?: AbortSignal,
) {
  try {
    const output = await runDocumentSandbox(mode, input, signal);
    signal?.throwIfAborted();
    const headerSize = output.readUInt32BE(0);
    const headerEnd = 4 + headerSize;
    if (headerSize > 7 * 1024 * 1024 || headerEnd > output.length) {
      throw new DocumentConversionError();
    }
    const result = reply.parse(
      JSON.parse(utf8.decode(output.subarray(4, headerEnd))),
    );
    const pdf = output.subarray(headerEnd);
    if (result.status === "converted") {
      if (mode !== "convert") throw new DocumentConversionError();
      if (result.format !== "pdf") {
        if (
          pdf.length > MAX_SANDBOX_INPUT_BYTES ||
          !pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))
        ) {
          throw new DocumentConversionError();
        }
        return { result, pdf: Buffer.from(pdf) };
      }
    }
    if (pdf.length || (mode === "convert" && result.status === "supported")) {
      throw new DocumentConversionError();
    }
    return { result };
  } catch {
    throw new DocumentConversionError();
  }
}

export async function inspectDocument(input: Uint8Array, signal?: AbortSignal) {
  const rejection = validateInput(input, signal);
  if (rejection) return rejection;
  const { result } = await request("inspect", input, signal);
  if (result.status === "converted") throw new DocumentConversionError();
  if (result.status !== "supported") return result;
  return { ...result, mediaType: mediaTypes[result.format] };
}

export async function convertDocument(input: Uint8Array, signal?: AbortSignal) {
  const rejection = validateInput(input, signal);
  if (rejection) return rejection;
  const { result, pdf } = await request("convert", input, signal);
  if (result.status === "supported") throw new DocumentConversionError();
  if (result.status !== "converted") return result;
  return {
    status: result.pages.some(({ text }) => text.trim()) ? "text" : "scanned",
    format: result.format,
    pages: result.pages,
    canonicalPdf: pdf,
  } as const;
}
