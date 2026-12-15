import "server-only";

import { equityWireLimits } from "@opencharter/core";
import { decodeOcfPackage } from "@opencharter/equity/server";
import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  importBodyLimit,
  importHeaderLimit,
  validImportFiles,
  type ImportCode,
} from "./import-contract";

const headerSchema = z
  .custom<unknown[]>(
    (value) =>
      Array.isArray(value) && value.length <= equityWireLimits.importFiles,
  )
  .pipe(z.array(z.strictObject({ name: z.string(), size: z.number() })))
  .refine(validImportFiles);

export class ImportUploadError extends Error {
  constructor(readonly code: ImportCode) {
    super(code);
  }
}

async function readBytes(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = body.getReader();
  let bytes = Buffer.alloc(16 * 1024);
  let total = 0;
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return bytes.subarray(0, total);
      const end = total + value.byteLength;
      if (end > importBodyLimit) throw new ImportUploadError("invalid_files");
      if (end > bytes.byteLength) {
        const larger = Buffer.alloc(
          Math.min(importBodyLimit, Math.max(end, bytes.byteLength * 2)),
        );
        bytes.copy(larger, 0, 0, total);
        bytes = larger;
      }
      bytes.set(value, total);
      total = end;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function readImportUpload(request: Request, signal: AbortSignal) {
  if (!request.body) throw new ImportUploadError("invalid_request");
  const bytes = await readBytes(request.body, signal);
  const end = bytes.subarray(0, importHeaderLimit + 1).indexOf(10);
  if (end <= 0) throw new ImportUploadError("invalid_request");

  let header: unknown;
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    header = JSON.parse(utf8.decode(bytes.subarray(0, end)));
  } catch {
    throw new ImportUploadError("invalid_request");
  }
  const parsed = headerSchema.safeParse(header);
  if (!parsed.success) throw new ImportUploadError("invalid_files");

  let offset = end + 1;
  const files = parsed.data.map(({ name, size }) => {
    const start = offset;
    offset += size;
    return { name, bytes: bytes.subarray(start, offset) };
  });
  if (offset !== bytes.byteLength) {
    throw new ImportUploadError("invalid_request");
  }

  const decoded = decodeOcfPackage(files);
  if (!decoded.ok) throw new ImportUploadError("invalid_package");
  if (decoded.value.manifestName !== files[0].name)
    throw new ImportUploadError("invalid_manifest");
  return { files, decoded: decoded.value };
}
