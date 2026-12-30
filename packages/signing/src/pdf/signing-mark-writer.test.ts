// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import {
  createPdfDrawingCancellation,
  isPdfJobAborted,
} from "./job-cancellation.ts";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { readPdfSealStructure } from "./seal-location.ts";
import {
  checkSigningFieldClearance,
  readSigningFieldBackgrounds,
} from "./signing-field-clearance.ts";
import { createSigningMarkDrawingJob } from "./signing-mark-drawing.ts";
import {
  drawingDraft,
  drawingFixture,
  expectedOtherDocument,
  expectedPageOne,
  expectedPageTwo,
  id,
  masks,
  writer,
} from "./signing-mark-preview.fixture.ts";
import { checkMarkedPdfProfile } from "./signing-mark-readback-profile.ts";
import {
  createSigningMarkPreviewWriter,
  createStandardReopenedSigningMarkPreviewWriter,
} from "./signing-mark-writer.ts";
import { PdfValueReader, type PdfValue } from "./values.ts";

const budget = Object.freeze({
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 4 * pdfProcessingLimits.bytesPerSet,
});

type Fixture = Awaited<ReturnType<typeof drawingFixture>>;
type Input = Parameters<typeof createSigningMarkPreviewWriter>[1];

function binding({ normalized, review, assignment, draft, signal }: Input) {
  return Object.freeze({ normalized, review, assignment, draft, signal });
}

function forOtherSigner(request: Fixture): Input {
  const assignment = Object.freeze({
    ...request.assignment,
    recipientId: request.other,
  });
  const draft = drawingDraft(request, assignment, {
    ...assignment,
    entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
  });
  return binding({ ...request, assignment, draft });
}

function entries(value: PdfValue) {
  assert(value.kind === "dictionary");
  return (key: string) => {
    const child = value.entries.get(key);
    assert(child, key);
    return child.value;
  };
}

function objectNumber(value: PdfValue) {
  assert(value.kind === "reference" && value.generation === 0);
  return value.objectNumber;
}

function direct(value: PdfValue): unknown {
  if (value.kind === "dictionary") {
    return Object.fromEntries(
      [...value.entries].map(([key, { value }]) => [key, direct(value)]),
    );
  }
  if (value.kind === "array") return value.items.map(direct);
  if (value.kind === "name") return "/" + value.name;
  assert(
    value.kind === "integer" ||
      value.kind === "real" ||
      value.kind === "boolean",
  );
  return value.value;
}

async function inspect(pdf: Blob) {
  const reader = new PdfValueReader(new Uint8Array(await pdf.arrayBuffer()));
  const layout = readPdfLayout(reader);
  const root = layout.objects.get(layout.root.objectNumber);
  assert(root);
  const tree = layout.objects.get(objectNumber(entries(root.value)("Pages")));
  assert(tree);
  const kids = entries(tree.value)("Kids");
  assert(kids.kind === "array");
  function stream(value: PdfValue) {
    const object = layout.objects.get(objectNumber(value));
    assert(object?.stream);
    const { start, end } = object.stream;
    return {
      dictionary: direct(object.value),
      payload: Buffer.from(reader.copyBytes(start, end)),
    };
  }
  return {
    layout,
    pages: kids.items.map((ref) => {
      const page = layout.objects.get(objectNumber(ref));
      assert(page);
      const get = entries(page.value);
      const contents = get("Contents");
      const streams = contents.kind === "array" ? contents.items : [contents];
      const resources = entries(get("Resources"))("XObject");
      assert(resources.kind === "dictionary");
      return {
        boxes: [direct(get("MediaBox")), direct(get("CropBox"))],
        commands: streams.map(stream),
        images: Object.fromEntries(
          [...resources.entries].map(([name, { value }]) => [
            name,
            stream(value),
          ]),
        ),
      };
    }),
  };
}

function exactMask(width: number, payload: string) {
  return {
    dictionary: {
      Type: "/XObject",
      Subtype: "/Image",
      Width: width,
      Height: 24,
      ImageMask: true,
      BitsPerComponent: 1,
      Decode: [1, 0],
      Interpolate: false,
      Length: 24 * Math.ceil(width / 8),
    },
    payload: Buffer.from(payload, "base64"),
  };
}

function exactOperations(text: string) {
  return {
    dictionary: { Length: text.length },
    payload: Buffer.from(text, "ascii"),
  };
}

function captureWriter(capture: (pdf: Blob) => void) {
  class TestWriter extends writer.PDFWriter {
    override async serializeToBuffer() {
      const bytes = await super.serializeToBuffer();
      capture(new Blob([bytes]));
      return bytes;
    }
  }
  return { ...writer, PDFWriter: TestWriter };
}

async function writeFixture(
  request: Fixture,
  documentSlot = 1,
  remaining = budget,
) {
  let pdf: Blob | undefined;
  const job = createSigningMarkPreviewWriter(
    captureWriter((output) => {
      pdf = output;
    }),
    binding(request),
  );
  assert(job.success);
  const result = await job.write({
    documentSlot,
    budget: remaining,
    clearance: request.clearance,
  });
  assert(result.success, result.success ? undefined : result.code);
  expect(await job.write({ documentSlot, budget })).toEqual({
    success: false,
    code: "processing_unavailable",
  });
  expect(isPdfJobAborted(request.signal)).toBe(true);
  expect(request.signal.aborted).toBe(false);
  assert(pdf);
  return { ...result, pdf };
}

describe("exact private marked PDF writer", () => {
  it("writes exact fractional pages, backgrounds and masks", async () => {
    const request = await drawingFixture();
    const original = await inspect(request.normalized.documents[0].pdf);
    const result = await writeFixture(request);
    const marked = await inspect(result.pdf);
    expect(result).toMatchObject({
      mode: "sealed",
      documentSlot: 1,
      documentId: id(0),
      documentVersionId: id(10),
      pageCount: 2,
    });
    expect(marked.layout.objects.size).toBe(15);
    expect(marked.pages.map(({ boxes }) => boxes)).toEqual([
      [
        [0, 0, 249.999999, 300.500001],
        [0, 0, 249.999999, 300.500001],
      ],
      [
        [0, 0, 400.000001, 305],
        [0, 0, 400.000001, 305],
      ],
    ]);

    const [one, two] = marked.pages;
    expect(one.images).toEqual({
      Bg: original.pages[0].images.Bg,
      M0: exactMask(38, masks.sign),
      M4: exactMask(38, masks.text),
      M6: exactMask(24, masks.true),
    });
    expect(two.images).toEqual({
      Bg: original.pages[1].images.Bg,
      M3: exactMask(129, masks.date),
      M5: exactMask(25, masks.initials),
    });
    expect(one.commands).toEqual([
      original.pages[0].commands[0],
      exactOperations(expectedPageOne),
    ]);
    expect(two.commands).toEqual([
      original.pages[1].commands[0],
      exactOperations(expectedPageTwo),
    ]);

    const secondDocument = await drawingFixture();
    const secondOriginal = await inspect(
      secondDocument.normalized.documents[1].pdf,
    );
    const { pdf } = await writeFixture(secondDocument, 2);
    const secondMarked = await inspect(pdf);
    expect(secondMarked.pages).toEqual([
      {
        boxes: secondOriginal.pages[0].boxes,
        images: {
          Bg: secondOriginal.pages[0].images.Bg,
          M2: exactMask(24, masks.false),
        },
        commands: [
          secondOriginal.pages[0].commands[0],
          exactOperations(expectedOtherDocument),
        ],
      },
    ]);
    const repeat = await writeFixture(await drawingFixture());
    const repeatedBytes = await repeat.pdf.arrayBuffer();
    expect(repeatedBytes).toEqual(await result.pdf.arrayBuffer());
  });

  it("hands off without dispatching an authority change", async () => {
    const request = await drawingFixture();
    let currentSigner = request.assignment.recipientId;
    request.signal.addEventListener("abort", () => {
      currentSigner = request.other;
      request.cancellation.revoke();
    });

    await writeFixture(request);

    expect(currentSigner).toBe(request.assignment.recipientId);
    expect(createSigningMarkPreviewWriter(writer, binding(request))).toEqual({
      success: false,
      code: "processing_unavailable",
    });
  });

  it("keeps other fields and pages blank", async () => {
    const request = await drawingFixture("serial");
    const original = await inspect(request.normalized.documents[0].pdf);
    let pdf: Blob | undefined;
    const job = createSigningMarkPreviewWriter(
      captureWriter((output) => {
        pdf = output;
      }),
      forOtherSigner(request),
    );
    assert(job.success);
    const result = await job.write({
      documentSlot: 1,
      budget,
      clearance: request.clearance,
    });
    assert(result.success, result.success ? undefined : result.code);
    assert(pdf);
    const { pages } = await inspect(pdf);
    expect(result.mode).toBe("standard");
    expect(pages[0].images).toEqual({
      Bg: original.pages[0].images.Bg,
      M1: exactMask(12, masks.other),
    });
    expect(pages[1]).toEqual(original.pages[1]);

    const fresh = await drawingFixture("serial");
    const other = createSigningMarkPreviewWriter(writer, forOtherSigner(fresh));
    assert(other.success);
    expect(
      await other.write({
        documentSlot: 2,
        budget,
        clearance: fresh.clearance,
      }),
    ).toEqual({
      success: false,
      code: "ungranted_slot",
    });
  });

  it("requires the live binding, clearance and a reviewed slot", async () => {
    const request = await drawingFixture();
    for (const change of [
      { normalized: { ...request.normalized } },
      { review: structuredClone(request.review) },
      { signal: createPdfDrawingCancellation().signal },
    ]) {
      const detached = binding({ ...request, ...change });
      expect(createSigningMarkPreviewWriter(writer, detached)).toEqual({
        success: false,
        code: "review_mismatch",
      });
    }
    expect(
      createStandardReopenedSigningMarkPreviewWriter(writer, binding(request)),
    ).toEqual({ success: false, code: "review_mismatch" });
    const noClearance = createSigningMarkPreviewWriter(
      writer,
      binding(request),
    );
    assert(noClearance.success);
    expect(await noClearance.write({ documentSlot: 1, budget })).toEqual({
      success: false,
      code: "clearance_required",
    });

    const another = await drawingFixture();
    const invalid = createSigningMarkPreviewWriter(writer, binding(another));
    assert(invalid.success);
    expect(
      await invalid.write({
        documentSlot: 3,
        budget,
        clearance: another.clearance,
      }),
    ).toEqual({ success: false, code: "ungranted_slot" });
  });

  it.each([
    ["remainingSetPages", 1],
    ["remainingSetObjects", 14],
    ["remainingSetStreams", 10],
    ["remainingSetStreamBytes", 1],
    ["remainingSetOperators", 53],
    ["remainingSetBytes", 1],
    ["remainingWorkingBytes", 1],
  ] as const)(
    "charges previously consumed %s before creating the writer",
    async (key, value) => {
      const request = await drawingFixture();
      const create = vi.spyOn(writer.PDFDocument, "create");
      try {
        const job = createSigningMarkPreviewWriter(writer, binding(request));
        assert(job.success);
        expect(
          await job.write({
            documentSlot: 1,
            budget: { ...budget, [key]: value },
            clearance: request.clearance,
          }),
        ).toEqual({ success: false, code: "processing_limit" });
        expect(create).not.toHaveBeenCalled();
        expect(request.signal.aborted).toBe(true);
      } finally {
        create.mockRestore();
      }
    },
  );

  it.each([
    "remainingSetStreamBytes",
    "remainingSetBytes",
    "remainingWorkingBytes",
  ] as const)(
    "enforces the exact %s boundary before allocating payloads",
    async (limit) => {
      const reference = await writeFixture(await drawingFixture());
      const exact = reference.pdf.size;
      const request = await drawingFixture();
      const original = await inspect(request.normalized.documents[0].pdf);
      const background = original.pages.reduce((size, page) => {
        const imageBytes = page.images.Bg.payload.length;
        return size + imageBytes + page.commands[0].payload.length;
      }, 0);
      const maskLengths = [120, 120, 72, 408, 96, 72];
      const selected = maskLengths.slice(0, -1).reduce((a, b) => a + b, 0);
      const commands = expectedPageOne.length + expectedPageTwo.length;
      const streams = background + selected + commands;
      const staged =
        selected +
        2 * commands +
        maskLengths[5] +
        2 * expectedOtherDocument.length;
      // The allowance includes object framing, xref and trailer, and working
      // memory holds both the serialized output and its immutable copy.
      expect(exact - 1).toBeGreaterThan(streams);
      const minimum = {
        remainingSetStreamBytes: streams,
        remainingSetBytes: exact,
        remainingWorkingBytes: staged + background + commands + 2 * exact,
      }[limit];

      const clearance = await checkSigningFieldClearance(
        { ...binding(request), budget: request.clearance.budget },
        request.clearance.render,
      );
      assert(clearance.success);
      const job = createSigningMarkPreviewWriter(writer, binding(request));
      assert(job.success);
      const packedAllocations: number[] = [];
      const copyBackground = vi.spyOn(Blob.prototype, "arrayBuffer");
      const create = vi.spyOn(writer.PDFDocument, "create");
      vi.stubGlobal(
        "Uint8Array",
        new Proxy(Uint8Array, {
          construct(target, args, newTarget) {
            const length: unknown = args[0];
            if (typeof length === "number" && maskLengths.includes(length)) {
              packedAllocations.push(length);
            }
            return Reflect.construct(target, args, newTarget) as Uint8Array;
          },
        }),
      );
      try {
        const result = await job.write({
          documentSlot: 1,
          budget: { ...budget, [limit]: minimum - 1 },
        });
        expect(result).toEqual({ success: false, code: "processing_limit" });
        expect(packedAllocations).toEqual([]);
        expect(copyBackground).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
        expect(request.signal.aborted).toBe(true);
      } finally {
        vi.unstubAllGlobals();
        copyBackground.mockRestore();
        create.mockRestore();
      }

      const admitted = await writeFixture(await drawingFixture(), 1, {
        ...budget,
        [limit]: minimum,
      });
      expect(await admitted.pdf.arrayBuffer()).toEqual(
        await reference.pdf.arrayBuffer(),
      );
    },
  );

  it("clears owned streams when cancelled during serialization", async () => {
    const request = await drawingFixture();
    let streamCopies: Uint8Array[] = [];
    const create = vi.spyOn(writer.PDFDocument, "create");
    const publicAbort = vi.fn((event: Event) => {
      expect(streamCopies.length).toBeGreaterThan(0);
      expect(streamCopies.every((bytes) => !bytes.some(Boolean))).toBe(true);
      event.stopImmediatePropagation();
    });
    request.signal.addEventListener("abort", publicAbort);
    class RevokedWriter extends writer.PDFWriter {
      protected override async computeBufferSize(incremental: boolean) {
        const sizing = await super.computeBufferSize(incremental);
        streamCopies = sizing.indirectObjects.flatMap(([, object]) =>
          object instanceof writer.PDFRawStream ? [object.getContents()] : [],
        );
        expect(streamCopies.some((bytes) => bytes.some(Boolean))).toBe(true);
        request.cancellation.revoke();
        return sizing;
      }
    }
    try {
      const job = createSigningMarkPreviewWriter(
        { ...writer, PDFWriter: RevokedWriter },
        binding(request),
      );
      assert(job.success);
      expect(
        await job.write({
          documentSlot: 1,
          budget,
          clearance: request.clearance,
        }),
      ).toEqual({ success: false, code: "processing_unavailable" });
      expect(create).toHaveBeenCalledOnce();
      expect(publicAbort).toHaveBeenCalledOnce();
      expect(streamCopies.every((bytes) => !bytes.some(Boolean))).toBe(true);
    } finally {
      create.mockRestore();
    }
  });

  it("freezes and independently checks the exact T54 profile", async () => {
    const request = await drawingFixture("serial");
    const independent = await drawingFixture("serial");
    const drawingJob = createSigningMarkDrawingJob(binding(independent));
    assert(drawingJob.success);
    const handoff = await drawingJob.build({
      clearance: independent.clearance,
    });
    assert(handoff.success);
    const evidence = handoff.readForReadback();
    assert(evidence);
    const background = readSigningFieldBackgrounds(
      independent.normalized,
      independent.review,
      independent.signal,
      "normalized-or-sealed",
    )?.[0];
    assert(background);
    const profile = {
      document: independent.normalized.documents[0],
      drawing: evidence.drawing.documents[0],
      stencils: evidence.stencils,
      background,
      remainingSetObjects: 18,
      blankSeal: true,
    };
    let document: CantooPdfLib.PDFDocument | undefined;
    let frozen: Awaited<ReturnType<typeof freezePdfBlankCandidate>> | undefined;
    let originalPdf: Blob | undefined;
    const create = writer.PDFDocument.create;
    const capture = vi
      .spyOn(writer.PDFDocument, "create")
      .mockImplementation(async (options) => {
        document = await create(options);
        return document;
      });
    class QualificationWriter extends writer.PDFWriter {
      override async serializeToBuffer() {
        const bytes = await super.serializeToBuffer();
        assert(document);
        originalPdf = new Blob([bytes]);
        frozen = await freezePdfBlankCandidate(writer, document, {
          mode: "standard",
          documentId: id(0),
          documentVersionId: id(10),
          reviewedPageCount: 2,
          remainingSetBytes: budget.remainingSetBytes,
          remainingSetPages: budget.remainingSetPages,
        });
        return bytes;
      }
    }
    try {
      const job = createSigningMarkPreviewWriter(
        { ...writer, PDFWriter: QualificationWriter },
        binding(request),
      );
      assert(job.success);
      const result = await job.write({
        documentSlot: 1,
        budget,
        clearance: request.clearance,
      });
      assert(result.success, result.success ? undefined : result.code);
      assert(frozen);
      expect(frozen.pageCount).toBe(2);
      const { start, end } = frozen.coverage.reservation;
      expect(end - start).toBe(pdfProcessingLimits.signatureReservationBytes);
      assert(originalPdf);
      expect((await inspect(frozen.pdf)).pages).toEqual(
        (await inspect(originalPdf)).pages,
      );

      const bytes = new Uint8Array(await frozen.pdf.arrayBuffer());
      const canonical = new PdfValueReader(bytes);
      let padding: number;
      try {
        const { range } = readPdfSealStructure(readPdfLayout(canonical));
        padding = range.items[0].end;
        await checkMarkedPdfProfile(canonical, profile, () => {});
      } finally {
        canonical.clearPdfBytes();
      }

      expect(bytes[padding]).toBe(0x20);
      bytes[padding] = 0x09;
      const alternate = new PdfValueReader(bytes);
      try {
        await expect(
          checkMarkedPdfProfile(alternate, profile, () => {}),
        ).rejects.toThrow("verification_failed");
      } finally {
        alternate.clearPdfBytes();
      }
    } finally {
      capture.mockRestore();
      independent.cancellation.revoke();
    }
  });
});
