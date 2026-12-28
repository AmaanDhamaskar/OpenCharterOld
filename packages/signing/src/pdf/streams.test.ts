// SPDX-License-Identifier: AGPL-3.0-or-later

import { Duplex } from "node:stream";
import {
  createInflate,
  deflateRawSync,
  deflateSync,
  gzipSync,
} from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPdfLayout } from "./layout.ts";
import {
  admitPdfStreams,
  checkPdfFlateLength,
  PDF_STREAM_CHUNK_BYTES,
} from "./streams.ts";
import { PdfValueReader } from "./values.ts";

const operatorBytes = Buffer.from("q Q");
const member = deflateSync(operatorBytes);
const plain = (bytes: Uint8Array, entries = "") => ({ bytes, entries });
const flate = (bytes: Uint8Array, entries = "/Filter /FlateDecode") =>
  plain(bytes, entries);

function fixture(...streams: ReturnType<typeof plain>[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10]" +
      (streams.length > 0 ? " /Contents 4 0 R >>" : " >>"),
    ...streams.map(
      ({ bytes, entries }) =>
        "<< /Length " +
        bytes.length +
        " " +
        entries +
        " >>\nstream\n" +
        Buffer.from(bytes).toString("latin1") +
        "\nendstream",
    ),
  ];
  let pdf = "%PDF-1.7\n";
  const rows = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    rows.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += index + 1 + " 0 obj\n" + object + "\nendobj\n";
  }
  const xrefStart = pdf.length;
  pdf += [
    "xref",
    "0 " + rows.length,
    ...rows,
    "trailer",
    "<< /Size " + rows.length + " /Root 1 0 R >>",
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");
  const source = Uint8Array.from(Buffer.from(pdf, "latin1"));
  const reader = new PdfValueReader(source);
  return { source, reader, layout: readPdfLayout(reader) };
}

function admit(
  streams: ReturnType<typeof plain>[],
  options?: Parameters<typeof admitPdfStreams>[2],
) {
  const { reader, layout } = fixture(...streams);
  return admitPdfStreams(reader, layout, options);
}

function fixedFailure(code: string) {
  return { name: "PdfStreamError", message: code, code };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PDF Flate length verification", () => {
  it.each([false, true])(
    "clears consumed input and counted output chunks (length mismatch: %s)",
    async (mismatch) => {
      const NativeDecoder = DecompressionStream;
      const decoded: Uint8Array[] = [];
      class ObservedDecoder {
        readonly #decoder = new NativeDecoder("deflate");
        readonly writable = this.#decoder.writable;
        readonly readable = this.#decoder.readable.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              decoded.push(chunk);
              controller.enqueue(chunk);
            },
          }),
        );
      }
      vi.stubGlobal("DecompressionStream", ObservedDecoder);

      const payload = new Uint8Array(2 * PDF_STREAM_CHUNK_BYTES).fill(37);
      const encoded = deflateSync(payload, { level: 0 });
      const { source, reader, layout } = fixture(flate(encoded));
      const span = layout.objects.get(4)!.stream!;
      const expectedSource = source.slice();

      // Qualify this decoder before measuring the test stream's chunks.
      await checkPdfFlateLength(reader, span, payload.length);
      decoded.length = 0;
      const copy = vi.spyOn(reader, "copyBytes");
      const pending = checkPdfFlateLength(
        reader,
        span,
        payload.length - Number(mismatch),
      );
      if (mismatch) {
        await expect(pending).rejects.toMatchObject(
          fixedFailure("invalid_pdf_stream"),
        );
      } else {
        await pending;
      }
      expect(copy).toHaveBeenCalledTimes(3);
      expect(decoded.length).toBeGreaterThan(0);
      for (const { value: chunk } of copy.mock.results) {
        expect(chunk).toEqual(new Uint8Array(chunk.length));
      }
      for (const chunk of decoded) {
        expect(chunk).toEqual(new Uint8Array(chunk.length));
      }
      expect(source).toEqual(expectedSource);
      expect(reader.copyBytes(span.start, span.end)).toEqual(
        Uint8Array.from(encoded),
      );
    },
  );

  it("clears a private input copy made as cancellation starts", async () => {
    const { source, reader, layout } = fixture(flate(member));
    const span = layout.objects.get(4)!.stream!;
    const controller = new AbortController();
    const copyBytes = reader.copyBytes.bind(reader);
    const copy = vi
      .spyOn(reader, "copyBytes")
      .mockImplementation((start, end) => {
        const chunk = copyBytes(start, end);
        controller.abort(new Error("synthetic abort reason"));
        return chunk;
      });
    await expect(
      checkPdfFlateLength(
        reader,
        span,
        operatorBytes.length,
        controller.signal,
      ),
    ).rejects.toMatchObject(fixedFailure("processing_unavailable"));
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy.mock.results[0].value).toEqual(new Uint8Array(member.length));
    expect(source.subarray(span.start, span.end)).toEqual(
      Uint8Array.from(member),
    );
  });
});

describe("PDF stream admission", () => {
  it("returns all decoded streams from the T39 snapshot, including unused and empty streams", async () => {
    const payload = Uint8Array.from({ length: 4096 }, (_, i) => i & 255);
    const encoded = deflateSync(payload, { level: 0 });
    const empty = new Uint8Array();
    const binary = Buffer.from("\x00\xff\nendstream\nendobj\nxref", "latin1");
    const { source, reader, layout } = fixture(
      plain(binary),
      flate(encoded, "/F#69lter [/Flate#44ecode]"),
      plain(empty),
      flate(deflateSync(empty)),
    );
    const pending = admitPdfStreams(reader, layout);
    source.fill(0);
    const { streams, usage } = await pending;
    expect(streams).toEqual(
      new Map([
        [4, Uint8Array.from(binary)],
        [5, payload],
        [6, empty],
        [7, empty],
      ]),
    );
    expect(usage).toMatchObject({
      streams: 4,
      rawBytes: binary.length + encoded.length + deflateSync(empty).length,
      decodedBytes: binary.length + payload.length,
    });
  });

  it("rejects a layout from another reader with the same bytes and length", async () => {
    const { source, layout } = fixture(plain(operatorBytes));
    await expect(
      admitPdfStreams(new PdfValueReader(source), layout),
    ).rejects.toMatchObject(fixedFailure("invalid_pdf_stream"));
  });

  it.each([
    "/Filter /ASCIIHexDecode",
    "/Filter /Fl",
    "/Filter []",
    "/Filter [/FlateDecode /FlateDecode]",
    "/Filter /FlateDecode /DecodeParms << /Predictor 12 >>",
    "/Filter /FlateDecode /DecodeParms << >>",
    "/Filter [/FlateDecode] /DecodeParms [null]",
    "/DecodeParms null",
    "/Filter /FlateDecode /DP << /Predictor 12 >>",
    "/Filter [/FlateDecode] /D#50 [null]",
    "/DP null",
  ])(
    "rejects an unsupported encoding on an unused stream (%s)",
    async (entries) => {
      await expect(
        admit([plain(operatorBytes), plain(member, entries)]),
      ).rejects.toMatchObject(fixedFailure("invalid_pdf_stream"));
    },
  );

  const exact = {
    streams: 2,
    rawBytesPerStream: 3,
    rawBytes: 6,
    decodedBytesPerStream: 3,
    decodedBytes: 6,
    workPerStream: 11,
    work: 27,
  };

  it("allows exact raw, decoded, count and work ceilings", async () => {
    const result = await admit([plain(operatorBytes), plain(operatorBytes)], {
      limits: exact,
    });
    expect(result.usage).toEqual({
      streams: 2,
      rawBytes: 6,
      decodedBytes: 6,
      work: 27,
    });
  });

  it.each(Object.entries(exact))(
    "rejects one unit above the %s ceiling",
    async (key, limit) => {
      await expect(
        admit([plain(operatorBytes), plain(operatorBytes)], {
          limits: { ...exact, [key]: limit - 1 },
        }),
      ).rejects.toMatchObject(fixedFailure("pdf_stream_limit"));
    },
  );

  it("applies decoded ceilings to bytes produced by the native decoder", async () => {
    const encoded = deflateSync(new Uint8Array(256 * 1024));
    expect(encoded.length).toBeLessThan(PDF_STREAM_CHUNK_BYTES);
    await expect(
      admit([flate(encoded)], { limits: { decodedBytesPerStream: 4096 } }),
    ).rejects.toMatchObject(fixedFailure("pdf_stream_limit"));
    await expect(
      admit([flate(member), flate(member)], { limits: { decodedBytes: 5 } }),
    ).rejects.toMatchObject(fixedFailure("pdf_stream_limit"));
  });

  it.each([16 * 1024, 64 * 1024])(
    "enforces exact Flate work ceilings with %i-byte decoder output chunks",
    async (chunkSize) => {
      const payload = new Uint8Array(128 * 1024);
      const encoded = deflateSync(payload);
      expect(encoded.length).toBeLessThan(PDF_STREAM_CHUNK_BYTES);

      const outputSizes: number[] = [];
      class SizedDecoder {
        readonly #stream = Duplex.toWeb(
          createInflate({ chunkSize, rejectGarbageAfterEnd: true }).on(
            "data",
            (chunk: Uint8Array) => {
              if (chunk.length > 2) {
                outputSizes.push(chunk.length);
              }
            },
          ),
        );
        readonly readable = this.#stream.readable;
        readonly writable = this.#stream.writable;
      }
      vi.stubGlobal("DecompressionStream", SizedDecoder);

      // Charge stream setup, one input chunk, raw bytes and two units per
      // decoded byte. The document also charges for its four objects.
      const workPerStream = 2 + encoded.length + 2 * payload.length;
      const work = 4 + workPerStream;
      const result = await admit([flate(encoded)], {
        limits: { workPerStream, work },
      });
      expect(result.streams.get(4)).toEqual(payload);
      expect(result.usage.work).toBe(work);
      expect(outputSizes).toEqual(
        Array.from({ length: payload.length / chunkSize }, () => chunkSize),
      );
      await expect(
        admit([flate(encoded)], {
          limits: { workPerStream: workPerStream - 1 },
        }),
      ).rejects.toMatchObject(fixedFailure("pdf_stream_limit"));
      await expect(
        admit([flate(encoded)], { limits: { work: work - 1 } }),
      ).rejects.toMatchObject(fixedFailure("pdf_stream_limit"));
    },
  );

  const badChecksum = Buffer.from(member);
  badChecksum[badChecksum.length - 1] ^= 1;
  const aligned = deflateSync(new Uint8Array(PDF_STREAM_CHUNK_BYTES - 11), {
    level: 0,
  });

  it.each([
    ["missing frame", Buffer.alloc(0)],
    ["truncated header", member.subarray(0, 1)],
    ["truncated checksum", member.subarray(0, -1)],
    ["bad checksum", badChecksum],
    ["raw DEFLATE", deflateRawSync(operatorBytes)],
    ["gzip", gzipSync(operatorBytes)],
    [
      "preset dictionary",
      deflateSync(operatorBytes, { dictionary: operatorBytes }),
    ],
    [
      "trailing zero in the same chunk",
      Buffer.concat([member, Buffer.from([0])]),
    ],
    ["extra member in the same chunk", Buffer.concat([member, member])],
    ["suffix in a new chunk", Buffer.concat([aligned, Buffer.from([0])])],
    ["extra member in a new chunk", Buffer.concat([aligned, member])],
  ] as const)("rejects %s without a partial result", async (_, encoded) => {
    expect(aligned.length).toBe(PDF_STREAM_CHUNK_BYTES);
    await expect(
      admit([plain(operatorBytes), flate(encoded)]),
    ).rejects.toMatchObject(fixedFailure("invalid_pdf_stream"));
  });

  it.each([9, 14])(
    "rejects a %i-bit zlib window before requiring the decoder",
    async (windowBits) => {
      const encoded = deflateSync(operatorBytes, { windowBits });
      expect(encoded[0] >> 4).toBe(windowBits - 8);
      vi.stubGlobal("DecompressionStream", undefined);
      await expect(
        admit([plain(operatorBytes), flate(encoded)]),
      ).rejects.toMatchObject(fixedFailure("invalid_pdf_stream"));
    },
  );

  it("requires the decoder only for Flate streams", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    await expect(admit([])).resolves.toMatchObject({ usage: { streams: 0 } });
    await expect(admit([plain(operatorBytes)])).resolves.toMatchObject({
      usage: { streams: 1 },
    });
    await expect(admit([flate(member)])).rejects.toMatchObject(
      fixedFailure("processing_unavailable"),
    );
  });

  it("fails the runtime probe with a decoder that accepts an ignored suffix", async () => {
    class PermissiveDecoder {
      readonly #stream = Duplex.toWeb(createInflate());
      readonly readable = this.#stream.readable;
      readonly writable = this.#stream.writable;
    }
    vi.stubGlobal("DecompressionStream", PermissiveDecoder);
    const { reader, layout } = fixture(flate(member));
    const copy = vi.spyOn(reader, "copyBytes");
    await expect(admitPdfStreams(reader, layout)).rejects.toMatchObject(
      fixedFailure("processing_unavailable"),
    );
    expect(copy).not.toHaveBeenCalled();
  });

  it("discards staged output on cancellation with a fixed failure", async () => {
    const { reader, layout } = fixture(plain(operatorBytes), flate(member));
    const controller = new AbortController();
    const copy = reader.copyBytes.bind(reader);
    const start = layout.objects.get(5)?.stream?.start;
    const copied = vi
      .spyOn(reader, "copyBytes")
      .mockImplementation((from, to) => {
        if (from === start) {
          controller.abort(new Error("synthetic abort reason"));
        }
        return copy(from, to);
      });
    const run = () =>
      admitPdfStreams(reader, layout, { signal: controller.signal });
    const failure = fixedFailure("processing_unavailable");
    await expect(run()).rejects.toMatchObject(failure);
    expect(copied).toHaveBeenCalledTimes(2);
    await expect(run()).rejects.toMatchObject(failure);
    expect(copied).toHaveBeenCalledTimes(2);
  });
});
