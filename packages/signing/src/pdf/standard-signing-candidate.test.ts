// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { readPdfDocumentGeometry } from "./page-geometry.ts";
import { readPdfSealLocation } from "./seal-location.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";
import {
  expectedOtherDocument,
  expectedPageOne,
  expectedPageTwo,
  id,
  makeRaster,
  masks,
  writer,
} from "./signing-mark-preview.fixture.ts";
import { createStandardSigningCandidateJob } from "./standard-signing-candidate.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";
import { PdfValueReader, type PdfValue } from "./values.ts";

const budget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 4 * pdfProcessingLimits.bytesPerSet,
};
const denied = { success: false, code: "processing_limit" };
const unavailable = { success: false, code: "processing_unavailable" };
const mismatch = { success: false, code: "review_mismatch" };

const firstMarkEnd = expectedPageOne.indexOf("Q\n") + 2;
const combinedPageOne =
  expectedPageOne.slice(0, firstMarkEnd) +
  "q\n23.5009765625 284.5009765625 24.498046875 15.9990234375 re W n\n" +
  "0 g\n6 0 0 12 25.5 286.500001 cm\n/M1 Do\nQ\n" +
  expectedPageOne.slice(firstMarkEnd);

type Fixture = Awaited<ReturnType<typeof standardDrawingFixture>>;

function options(request: Fixture, slot = 1) {
  return {
    documentSlot: slot,
    documentId: id(slot - 1),
    documentVersionId: id(slot + 9),
    budget,
    clearance: request.clearance,
  };
}

async function take(request: Fixture, slot = 1, limits = budget) {
  const job = createStandardSigningCandidateJob(writer, request.input);
  assert(job.success, job.success ? undefined : job.code);
  const result = await job.write({
    ...options(request, slot),
    budget: limits,
  });
  assert(result.success, result.success ? undefined : result.code);
  expect(Object.keys(result)).toEqual(["success", "read"]);
  const artifact = result.read();
  assert(artifact);
  expect(result.read()).toBeUndefined();
  expect(await job.write(options(request, slot))).toEqual(unavailable);
  return artifact;
}

function value(dictionary: PdfValue, key: string) {
  assert(dictionary.kind === "dictionary");
  const entry = dictionary.entries.get(key);
  assert(entry, key);
  return entry.value;
}

function inspect(bytes: Buffer) {
  const reader = new PdfValueReader(bytes);
  const layout = readPdfLayout(reader);
  function stream(ref: PdfValue) {
    assert(ref.kind === "reference");
    const object = layout.objects.get(ref.objectNumber);
    assert(object?.stream);
    const { start, end } = object.stream;
    return {
      dictionary: object.value,
      bytes: bytes.subarray(start, end),
    };
  }
  return {
    reader,
    pages: readPdfDocumentGeometry(reader, layout, 3, 2_000_000).pages.map(
      (geometry) => {
        const page = layout.objects.get(geometry.objectNumber)?.value;
        assert(page);
        const contents = value(page, "Contents");
        const commands =
          contents.kind === "array" ? contents.items : [contents];
        const resources = value(value(page, "Resources"), "XObject");
        assert(resources.kind === "dictionary");
        return {
          boxes: geometry.boxesInMillionths,
          commands: commands.map((ref) => stream(ref).bytes),
          images: Object.fromEntries(
            [...resources.entries].map(([name, { value }]) => [
              name,
              stream(value),
            ]),
          ),
        };
      },
    ),
  };
}

function number(dictionary: PdfValue, key: string) {
  const field = value(dictionary, key);
  assert(field.kind === "integer");
  return field.value;
}

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes);
}

describe("private standard signing candidate", () => {
  it("freezes both slots with exact streams, marks and coverage", async () => {
    const openRaster = makeRaster((rgb) => {
      rgb[rgb.length - 1] = 17;
    });
    const expected = [
      [
        {
          commands: combinedPageOne,
          masks: {
            M0: [38, masks.sign],
            M1: [12, masks.other],
            M4: [38, masks.text],
            M6: [24, masks.true],
          },
        },
        {
          commands: expectedPageTwo,
          masks: { M3: [129, masks.date], M5: [25, masks.initials] },
        },
      ],
      [{ commands: expectedOtherDocument, masks: { M2: [24, masks.false] } }],
    ] as const;
    for (const [index, expectedPages] of expected.entries()) {
      const request = await standardDrawingFixture({
        routing: "serial",
        reverse: true,
        openRaster,
      });
      const artifact = await take(request, index + 1);
      expect(artifact).toMatchObject({
        documentSlot: index + 1,
        documentId: id(index),
        documentVersionId: id(index + 10),
        pageCount: expectedPages.length,
      });
      expect(Object.isFrozen(artifact.pdf)).toBe(true);
      expect(Object.isFrozen(artifact.coverage)).toBe(true);

      const original = Buffer.from(
        await request.fresh.documents[index].pdf.arrayBuffer(),
      );
      const storedBackground = Buffer.from(
        await artifact.originalBackground.arrayBuffer(),
      );
      expect(storedBackground).toEqual(original);
      const file = Buffer.from(await artifact.pdf.arrayBuffer());
      const { reader, pages } = inspect(file);
      const backgrounds = inspect(original).pages;
      expect(pages).toHaveLength(expectedPages.length);
      if (index === 0) {
        expect(pages[0].boxes.media).toEqual([0, 0, 249_999_999, 300_500_001]);
      }
      for (const [pageIndex, expected] of expectedPages.entries()) {
        const page = pages[pageIndex];
        const background = backgrounds[pageIndex];
        expect(page.boxes).toEqual(background.boxes);
        expect(page.images.Bg.bytes).toEqual(background.images.Bg.bytes);
        expect(page.commands).toEqual([
          background.commands[0],
          Buffer.from(expected.commands),
        ]);
        expect(Object.keys(page.images)).toEqual([
          "Bg",
          ...Object.keys(expected.masks),
        ]);
        for (const [name, [width, mask]] of Object.entries(expected.masks)) {
          const { bytes, dictionary } = page.images[name];
          expect(number(dictionary, "Width")).toBe(width);
          expect(number(dictionary, "Height")).toBe(24);
          expect(number(dictionary, "BitsPerComponent")).toBe(1);
          expect(value(dictionary, "ImageMask")).toMatchObject({
            kind: "boolean",
            value: true,
          });
          expect(bytes).toEqual(Buffer.from(mask, "base64"));
        }
      }

      const location = readPdfSealLocation(reader);
      const { start, end } = location.reservation;
      const token = file.subarray(start, end);
      expect(token.toString("ascii")).toBe("<" + "0".repeat(65_536) + ">");
      expect(artifact.coverage).toEqual({
        ...location,
        coveredSha256: digest(file.subarray(0, start))
          .update(file.subarray(end))
          .digest("hex"),
        tokenSha256: digest(token).digest("hex"),
        fileSha256: digest(file).digest("hex"),
      });
      expect(location.byteRange).toEqual([0, start, end, file.length - end]);
    }
  });

  it("does not add any mark resources or stream to a blank page", async () => {
    const request = await standardDrawingFixture({ blankSecondPage: true });
    const { pdf, originalBackground } = await take(request);
    const marked = inspect(Buffer.from(await pdf.arrayBuffer())).pages[1];
    const original = inspect(
      Buffer.from(await originalBackground.arrayBuffer()),
    ).pages[1];
    expect(marked.boxes).toEqual(original.boxes);
    expect(marked.commands).toEqual(original.commands);
    expect(Object.keys(marked.images)).toEqual(["Bg"]);
    expect(marked.images.Bg.bytes).toEqual(original.images.Bg.bytes);
  });

  it("rejects missing, stale and crossed inputs", async () => {
    const request = await standardDrawingFixture();
    const missing = Object.freeze({
      ...request.input,
      submissions: Object.freeze(request.input.submissions.slice(0, 1)),
    });
    expect(createStandardSigningCandidateJob(writer, missing)).toEqual({
      success: false,
      code: "invalid_submission",
    });
    const crossed = await standardDrawingFixture({ differentFrame: true });
    expect(createStandardSigningCandidateJob(writer, crossed.input)).toEqual(
      mismatch,
    );

    const job = createStandardSigningCandidateJob(writer, request.input);
    assert(job.success);
    expect(createStandardSigningCandidateJob(writer, request.input)).toEqual(
      mismatch,
    );
    const selected = options(request);
    expect(await job.write({ ...selected, documentSlot: 2 })).toEqual(mismatch);
    expect(await job.write(selected)).toEqual(unavailable);
    expect(createStandardSigningCandidateJob(writer, request.input)).toEqual(
      unavailable,
    );
  });

  it("charges reservation and framing before authoring", async () => {
    const fixture = await standardDrawingFixture();
    const exact = (await take(fixture)).pdf.size;
    const fit = await standardDrawingFixture();
    expect(
      (await take(fit, 1, { ...budget, remainingSetBytes: exact })).pdf.size,
    ).toBe(exact);
    for (const limits of [
      { remainingSetBytes: exact - 1 },
      { remainingSetObjects: 18 },
      { remainingSetPages: 1 },
    ]) {
      const request = await standardDrawingFixture();
      const create = vi.spyOn(writer.PDFDocument, "create");
      try {
        const job = createStandardSigningCandidateJob(writer, request.input);
        assert(job.success);
        expect(
          await job.write({
            ...options(request),
            budget: { ...budget, ...limits },
          }),
        ).toEqual(denied);
        expect(create).not.toHaveBeenCalled();
      } finally {
        create.mockRestore();
      }
    }
  });

  it("budgets both digest inputs and the Blob before authoring", async () => {
    const openRaster = makeRaster((rgb, page, width) => {
      if (page !== 1 || width < 100) return;
      // Make the right half resist compression and keep the signing fields
      // white. Reset the seed so every job produces the same PDF size.
      const rowBytes = width * 3;
      const start = Math.floor(width / 2) * 3;
      let state = 1;
      for (let row = 0; row < rgb.length; row += rowBytes) {
        for (let offset = row + start; offset < row + rowBytes; offset++) {
          state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
          rgb[offset] = state >>> 24;
        }
      }
    });
    const largeFixture = () => standardDrawingFixture({ openRaster });
    const [selected, other] = await Promise.all(
      [1, 2].map(async (slot) => {
        const artifact = await take(await largeFixture(), slot);
        const { pages } = inspect(
          Buffer.from(await artifact.pdf.arrayBuffer()),
        );
        let backgroundBytes = 0;
        let operationBytes = 0;
        let maskBytes = 0;
        for (const { commands, images } of pages) {
          const { Bg, ...marks } = images;
          backgroundBytes += Bg.bytes.length + commands[0].length;
          operationBytes += commands[1]?.length ?? 0;
          for (const { bytes } of Object.values(marks)) {
            maskBytes += bytes.length;
          }
        }
        return {
          pdfBytes: artifact.pdf.size,
          originalBytes: artifact.originalBackground.size,
          backgroundBytes,
          operationBytes,
          stagedBytes: maskBytes + 2 * operationBytes,
        };
      }),
    );
    expect(selected.pdfBytes).toBeGreaterThan(5 * PDF_SEAL_TOKEN_LENGTH);
    const remainingWorkingBytes =
      selected.originalBytes +
      other.originalBytes +
      selected.backgroundBytes +
      selected.operationBytes +
      selected.stagedBytes +
      other.stagedBytes +
      5 * PDF_SEAL_TOKEN_LENGTH +
      7 * selected.pdfBytes;

    const fit = await largeFixture();
    expect(
      (await take(fit, 1, { ...budget, remainingWorkingBytes })).pdf.size,
    ).toBe(selected.pdfBytes);

    const short = await largeFixture();
    const create = vi.spyOn(writer.PDFDocument, "create");
    try {
      const job = createStandardSigningCandidateJob(writer, short.input);
      assert(job.success);
      expect(
        await job.write({
          ...options(short),
          budget: {
            ...budget,
            remainingWorkingBytes: remainingWorkingBytes - 1,
          },
        }),
      ).toEqual(denied);
      expect(create).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
    }
  });

  it("retires an unread candidate on revocation", async () => {
    const request = await standardDrawingFixture();
    const job = createStandardSigningCandidateJob(writer, request.input);
    assert(job.success);
    const result = await job.write(options(request));
    assert(result.success);
    expect(request.input.signal.aborted).toBe(false);
    job.invalidate();
    expect(result.read()).toBeUndefined();
  });

  it("clears buffers while the serializer is suspended", async () => {
    const request = await standardDrawingFixture();
    let release = () => {};
    let ready = () => {};
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    const captured = new Promise<void>((resolve) => {
      ready = resolve;
    });
    let streams: Uint8Array[] = [];
    class PausedWriter extends writer.PDFWriter {
      protected override async computeBufferSize(incremental: boolean) {
        const sizing = await super.computeBufferSize(incremental);
        streams = sizing.indirectObjects.flatMap(([, object]) =>
          object instanceof writer.PDFRawStream ? [object.getContents()] : [],
        );
        ready();
        await paused;
        return sizing;
      }
    }
    const job = createStandardSigningCandidateJob(
      { ...writer, PDFWriter: PausedWriter },
      request.input,
    );
    assert(job.success);
    const pending = job.write(options(request));
    try {
      await Promise.race([captured, pending]);
      expect(streams).toHaveLength(12);
      expect(streams.every((bytes) => bytes.some(Boolean))).toBe(true);
      request.cancellation.revoke();
      expect(streams.every((bytes) => !bytes.some(Boolean))).toBe(true);
    } finally {
      release();
      await pending;
    }
    await expect(pending).resolves.toEqual(unavailable);
  });
});
