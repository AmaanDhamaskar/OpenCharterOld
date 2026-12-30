// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { isPdfLayoutForReader, type PdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PdfValueError, type PdfValue, type PdfValueReader } from "./values.ts";

const mebibyte = 1024 * 1024;
export const PDF_STREAM_CHUNK_BYTES = 1024;
// Default Node Inflate uses a 32 KiB window, a 16 KiB slab and native
// stream state. Reserve headroom for queued chunks and decoder setup.
export const PDF_FLATE_FIXED_WORKING_BYTES = 128 * 1024;
const outputChunksPerStream = 32_768;

export const pdfStreamLimits = Object.freeze({
  streams: 2048,
  rawBytesPerStream: pdfProcessingLimits.sourceBytesPerDocument,
  rawBytes: pdfProcessingLimits.sourceBytesPerDocument,
  decodedBytesPerStream: 16 * mebibyte,
  decodedBytes: 32 * mebibyte,
  workPerStream: 40 * mebibyte,
  work: 80 * mebibyte,
});

type Limits = Record<keyof typeof pdfStreamLimits, number>;
type Usage = Readonly<
  Pick<Limits, "streams" | "rawBytes" | "decodedBytes" | "work">
>;
type Stream = {
  objectNumber: number;
  start: number;
  end: number;
  flate: boolean;
};
type ReadChunk = () =>
  | Uint8Array<ArrayBuffer>
  | undefined
  | Promise<Uint8Array<ArrayBuffer> | undefined>;
type WriteChunk = (chunk: Uint8Array) => "retain" | void;
type Decoder = typeof DecompressionStream;

type PdfInputStreamFailure = "invalid_pdf_stream" | "pdf_stream_limit";

export class PdfStreamError extends Error {
  readonly code: PdfInputStreamFailure | "processing_unavailable";

  constructor(code: PdfStreamError["code"]) {
    super(code);
    this.name = "PdfStreamError";
    this.code = code;
  }
}

function requireActive(signal?: AbortSignal, requireCurrent?: () => void) {
  if (isPdfJobAborted(signal)) {
    throw new PdfStreamError("processing_unavailable");
  }
  requireCurrent?.();
}

function isFlate(value: PdfValue): boolean {
  if (
    value.kind !== "dictionary" ||
    value.entries.has("DecodeParms") ||
    value.entries.has("DP")
  ) {
    throw new PdfStreamError("invalid_pdf_stream");
  }
  const filter = value.entries.get("Filter")?.value;
  if (filter === undefined) {
    return false;
  }
  const name =
    filter.kind === "array" && filter.items.length === 1
      ? filter.items[0]
      : filter;
  if (name.kind !== "name" || name.name !== "FlateDecode") {
    throw new PdfStreamError("invalid_pdf_stream");
  }
  return true;
}

async function inflate(
  Decoder: Decoder,
  readChunk: ReadChunk,
  writeChunk: WriteChunk,
  signal?: AbortSignal,
  requireCurrent?: () => void,
) {
  requireActive(signal, requireCurrent);
  let decoder: DecompressionStream;
  try {
    decoder = new Decoder("deflate");
  } catch {
    throw new PdfStreamError("processing_unavailable");
  }

  const writer = decoder.writable.getWriter();
  const stop = new AbortController();
  const cancel = () => stop.abort(new PdfStreamError("processing_unavailable"));
  const workSignal = readPdfDrawingCancellation(signal)?.workSignal ?? signal;
  const ownedInput: Uint8Array[] = [];
  let aborting: Promise<void> | undefined;
  const abortInput = () => {
    aborting = writer.abort(stop.signal.reason).catch(() => {});
  };
  const checkpoint = () => {
    stop.signal.throwIfAborted();
    requireActive(signal, requireCurrent);
  };
  stop.signal.addEventListener("abort", abortInput, { once: true });
  workSignal?.addEventListener("abort", cancel, { once: true });

  async function feedInput() {
    checkpoint();
    for (;;) {
      const chunk = await readChunk();
      if (chunk !== undefined) ownedInput.push(chunk);
      checkpoint();
      if (chunk === undefined) break;
      await writer.write(chunk);
      checkpoint();
    }
    await writer.close();
    checkpoint();
  }

  try {
    const output = new WritableStream<Uint8Array>({
      write(chunk) {
        if (!(chunk instanceof Uint8Array)) {
          throw new PdfStreamError("processing_unavailable");
        }
        let retained = false;
        try {
          checkpoint();
          retained = writeChunk(chunk) === "retain";
        } finally {
          if (!retained) {
            chunk.fill(0);
          }
        }
      },
    });
    const options = { signal: stop.signal };
    const fail = (error: unknown) => stop.abort(error);
    // Wait for input, output and decoder flush before clearing owned chunks.
    await Promise.all([
      decoder.readable.pipeTo(output, options).catch(fail),
      feedInput().catch(fail),
    ]);
    checkpoint();
  } finally {
    workSignal?.removeEventListener("abort", cancel);
    stop.signal.removeEventListener("abort", abortInput);
    await aborting;
    writer.releaseLock();
    // A native writable can acknowledge a write before consuming its bytes.
    for (const chunk of ownedInput) {
      chunk.fill(0);
    }
  }
}

const qualifiedDecoders = new WeakSet<Decoder>();

async function exactDecoder(
  signal?: AbortSignal,
  requireCurrent?: () => void,
): Promise<Decoder> {
  requireActive(signal, requireCurrent);
  const Decoder = globalThis.DecompressionStream;
  if (typeof Decoder !== "function") {
    throw new PdfStreamError("processing_unavailable");
  }
  if (qualifiedDecoders.has(Decoder)) {
    return Decoder;
  }

  // RFC 1950 zlib stream containing the single byte 0x41.
  const sample = Uint8Array.of(0x78, 0x9c, 0x73, 0x04, 0, 0, 0x42, 0, 0x42);
  const corrupt = sample.slice();
  corrupt[corrupt.length - 1] ^= 1;
  const probe = async (
    input: Uint8Array<ArrayBuffer>[],
    write: (chunk: Uint8Array) => void,
  ) => {
    let pos = 0;
    await inflate(
      Decoder,
      () => input[pos++]?.slice(),
      write,
      signal,
      requireCurrent,
    );
  };

  try {
    let outputBytes = 0;
    await probe([sample], (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 1 || (chunk.length > 0 && chunk[0] !== 0x41)) {
        throw new PdfStreamError("processing_unavailable");
      }
    });
    requireActive(signal, requireCurrent);
    if (outputBytes !== 1) {
      throw new PdfStreamError("processing_unavailable");
    }
    for (const input of [
      [corrupt],
      [sample.slice(0, -1)],
      [Uint8Array.of(...sample, 0)],
      [sample, Uint8Array.of(0xff)],
      [Uint8Array.of(...sample, ...sample)],
      [sample, sample],
    ]) {
      requireActive(signal, requireCurrent);
      let rejected = false;
      let bytes = 0;
      try {
        await probe(input, (chunk) => {
          bytes += chunk.length;
          if (bytes > 2) {
            throw new PdfStreamError("processing_unavailable");
          }
        });
      } catch (error) {
        requireActive(signal, requireCurrent);
        if (error instanceof PdfStreamError) {
          throw error;
        }
        rejected = true;
      }
      if (!rejected) {
        throw new PdfStreamError("processing_unavailable");
      }
    }
    requireActive(signal, requireCurrent);
    qualifiedDecoders.add(Decoder);
    return Decoder;
  } catch {
    throw new PdfStreamError("processing_unavailable");
  }
}

function streamChunks(
  reader: PdfValueReader,
  signal?: AbortSignal,
  requireCurrent?: () => void,
) {
  let inputChunks = 0;

  return (start: number, end: number, spendChunk?: () => void) => {
    let offset = start;
    return async () => {
      requireActive(signal, requireCurrent);
      if (offset === end) {
        return undefined;
      }
      if (++inputChunks % 128 === 0 && signal) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        requireActive(signal, requireCurrent);
      }
      spendChunk?.();
      const next = Math.min(end, offset + PDF_STREAM_CHUNK_BYTES);
      const bytes = reader.copyBytes(offset, next);
      offset = next;
      return bytes;
    };
  };
}

async function inflatePdfFlate(
  firstByte: number,
  rawLength: number,
  readChunk: ReadChunk,
  writeChunk: WriteChunk,
  signal?: AbortSignal,
  requireCurrent?: () => void,
) {
  requireActive(signal, requireCurrent);
  // RFC 1950 CMF 0x78 selects DEFLATE with a 32 KiB history window.
  if (rawLength < 2 || firstByte !== 0x78) {
    throw new PdfStreamError("invalid_pdf_stream");
  }
  const decoder = await exactDecoder(signal, requireCurrent);
  requireActive(signal, requireCurrent);
  let outputChunks = 0;
  try {
    await inflate(
      decoder,
      readChunk,
      (chunk) => {
        // Bound native output handling independently of admission work.
        if (++outputChunks > outputChunksPerStream) {
          throw new PdfStreamError("pdf_stream_limit");
        }
        return writeChunk(chunk);
      },
      signal,
      requireCurrent,
    );
    requireActive(signal, requireCurrent);
  } catch (error) {
    requireActive(signal, requireCurrent);
    if (error instanceof PdfStreamError || error instanceof PdfValueError) {
      throw error;
    }
    throw new PdfStreamError("invalid_pdf_stream");
  }
}

/** Count output from one checked Flate span without retaining its pixels. */
export async function checkPdfFlateLength(
  reader: PdfValueReader,
  { start, end }: Readonly<{ start: number; end: number }>,
  expectedLength: number,
  signal?: AbortSignal,
  requireCurrent?: () => void,
) {
  requireActive(signal, requireCurrent);
  let decoded = 0;
  await inflatePdfFlate(
    reader.byteAt(start),
    end - start,
    streamChunks(reader, signal, requireCurrent)(start, end),
    (chunk) => {
      decoded += chunk.length;
      if (decoded > expectedLength) {
        throw new PdfStreamError("invalid_pdf_stream");
      }
    },
    signal,
    requireCurrent,
  );
  requireActive(signal, requireCurrent);
  if (decoded !== expectedLength) {
    throw new PdfStreamError("invalid_pdf_stream");
  }
}

/** Decode one exact image span from a checked normalized PDF. */
export async function decodeNormalizedRgb(
  image: Blob,
  pixels: number,
  signal: AbortSignal,
  requireCurrent?: () => void,
): Promise<Uint8Array<ArrayBuffer>> {
  requireActive(signal, requireCurrent);
  if (
    !Number.isSafeInteger(pixels) ||
    pixels < 1 ||
    pixels > pdfProcessingLimits.renderPixels ||
    image.size > pdfProcessingLimits.standardBytesPerArtifact
  ) {
    throw new PdfStreamError("pdf_stream_limit");
  }

  const encoded = new Uint8Array(await image.arrayBuffer());
  const expected = 3 * pixels;
  let rgb: Uint8Array<ArrayBuffer> | undefined;
  let decoded = 0;
  let offset = 0;
  try {
    requireActive(signal, requireCurrent);
    const output = new Uint8Array(expected);
    rgb = output;
    await inflatePdfFlate(
      encoded[0],
      encoded.length,
      () => {
        if (offset >= encoded.length) return undefined;
        const chunk = encoded.subarray(offset, offset + PDF_STREAM_CHUNK_BYTES);
        offset += chunk.length;
        return chunk;
      },
      (chunk) => {
        if (chunk.length > expected - decoded) {
          throw new PdfStreamError("invalid_pdf_stream");
        }
        output.set(chunk, decoded);
        decoded += chunk.length;
      },
      signal,
      requireCurrent,
    );
    requireActive(signal, requireCurrent);
    if (decoded !== expected) {
      throw new PdfStreamError("invalid_pdf_stream");
    }
    rgb = undefined;
    return output;
  } finally {
    encoded.fill(0);
    rgb?.fill(0);
  }
}

/** Return owned decoded bytes and usage only after every stream passes. */
export async function admitPdfStreams(
  reader: PdfValueReader,
  layout: PdfLayout,
  options: { signal?: AbortSignal; limits?: Partial<Limits> } = {},
): Promise<{
  streams: ReadonlyMap<number, Uint8Array<ArrayBuffer>>;
  usage: Usage;
}> {
  const { signal } = options;
  requireActive(signal);
  if (!isPdfLayoutForReader(layout, reader)) {
    throw new PdfStreamError("invalid_pdf_stream");
  }

  const limits = { ...pdfStreamLimits, ...options.limits };
  for (const key of Object.keys(pdfStreamLimits) as (keyof Limits)[]) {
    const limit = limits[key];
    if (
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      limit > pdfStreamLimits[key]
    ) {
      throw new PdfStreamError("pdf_stream_limit");
    }
  }

  const usage = { streams: 0, rawBytes: 0, decodedBytes: 0, work: 0 };
  const spend = (units: number) => {
    if (units > limits.work - usage.work) {
      throw new PdfStreamError("pdf_stream_limit");
    }
    usage.work += units;
  };
  if (reader.byteLength > pdfProcessingLimits.sourceBytesPerDocument) {
    throw new PdfStreamError("pdf_stream_limit");
  }

  // Capture all stream metadata before the first await and preflight raw bytes
  // before copying any payload. Layout order includes unreachable objects.
  const plan: Stream[] = [];
  for (const { objectNumber, stream, value } of layout.objects.values()) {
    spend(1);
    if (stream === undefined) {
      continue;
    }
    const { start, end } = stream;
    const rawBytes = end - start;
    if (
      usage.streams === limits.streams ||
      rawBytes > limits.rawBytesPerStream ||
      rawBytes > limits.rawBytes - usage.rawBytes ||
      1 + rawBytes > limits.workPerStream
    ) {
      throw new PdfStreamError("pdf_stream_limit");
    }
    spend(1 + rawBytes);
    usage.streams++;
    usage.rawBytes += rawBytes;
    plan.push({ objectNumber, start, end, flate: isFlate(value) });
  }

  const streams = new Map<number, Uint8Array<ArrayBuffer>>();
  const input = streamChunks(reader, signal);
  try {
    for (const { objectNumber, start, end, flate } of plan) {
      requireActive(signal);
      let work = 1 + end - start;
      const spendStream = (units: number) => {
        if (units > limits.workPerStream - work) {
          throw new PdfStreamError("pdf_stream_limit");
        }
        spend(units);
        work += units;
      };
      const readChunk = input(start, end, () => spendStream(1));

      let decodedBytes = 0;
      const account = (bytes: number) => {
        if (
          bytes > limits.decodedBytesPerStream - decodedBytes ||
          bytes > limits.decodedBytes - usage.decodedBytes
        ) {
          throw new PdfStreamError("pdf_stream_limit");
        }
        spendStream(2 * bytes);
        decodedBytes += bytes;
        usage.decodedBytes += bytes;
      };

      const parts: Uint8Array[] = [];
      if (flate) {
        await inflatePdfFlate(
          reader.byteAt(start),
          end - start,
          readChunk,
          (chunk) => {
            account(chunk.length);
            parts.push(chunk);
            return "retain";
          },
          signal,
        );
      } else {
        account(end - start);
        for (
          let chunk = await readChunk();
          chunk !== undefined;
          chunk = await readChunk()
        ) {
          parts.push(chunk);
        }
      }

      requireActive(signal);
      const bytes = new Uint8Array(decodedBytes);
      let position = 0;
      for (const part of parts) {
        bytes.set(part, position);
        position += part.length;
      }
      streams.set(objectNumber, bytes);
    }

    requireActive(signal);
    return { streams, usage: Object.freeze(usage) };
  } catch (error) {
    streams.clear();
    requireActive(signal);
    if (error instanceof PdfStreamError) {
      throw error;
    }
    if (error instanceof PdfValueError && error.code === "pdf_value_limit") {
      throw new PdfStreamError("pdf_stream_limit");
    }
    throw new PdfStreamError("invalid_pdf_stream");
  }
}
