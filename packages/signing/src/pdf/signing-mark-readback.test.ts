// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { freezeNormalizedPdfSet } from "./normalized-freeze.ts";
import { readPdfSealLocation } from "./seal-location.ts";
import { createBlankSealReservation } from "./seal-reservation.ts";
import { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import { createSigningMarkDrawingJob } from "./signing-mark-drawing.ts";
import {
  drawingDraft,
  drawingFixture,
  expectedPageOne,
  expectedPageTwo,
  id,
  makeRaster,
  masks,
  raster,
  whiteRender,
  writer,
} from "./signing-mark-preview.fixture.ts";
import { checkMarkedPdfProfile } from "./signing-mark-readback-profile.ts";
import {
  checkSigningMarkPreview,
  createSigningMarkPreviewWriter,
  readCheckedSigningMarkPreview,
} from "./signing-mark-writer.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader } from "./values.ts";

const budget = {
  remainingSetBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetPages: pdfProcessingLimits.pagesPerSet,
  remainingSetObjects: 500,
  remainingSetStreams: 500,
  remainingSetStreamBytes: pdfProcessingLimits.bytesPerSet,
  remainingSetOperators: 5_000,
  remainingWorkingBytes: 4 * pdfProcessingLimits.bytesPerSet,
};

type Fixture = Awaited<ReturnType<typeof drawingFixture>>;
type Binding = Parameters<typeof createSigningMarkPreviewWriter>[1];

function bind({ normalized, review, assignment, draft, signal }: Binding) {
  return Object.freeze({ normalized, review, assignment, draft, signal });
}

async function fresh(
  source: Fixture,
  openRaster = raster,
  owner = createPdfDrawingCancellation(),
) {
  const { signal } = owner;
  const { projection, sources } = inspectorControlSet({
    mode: source.normalized.mode,
  });
  const { review, reviewScope } = source;
  const sourceSet = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  assert(sourceSet.success);
  const normalized = await freezeNormalizedPdfSet(
    writer,
    { sourceSet, review, reviewScope, signal },
    openRaster,
  );
  return { binding: bind({ ...source, normalized, signal }), owner };
}

async function write(source: Fixture, module = writer) {
  const job = createSigningMarkPreviewWriter(module, bind(source));
  assert(job.success);
  const result = await job.write({
    documentSlot: 1,
    budget,
    clearance: source.clearance,
  });
  assert(result.success, result.success ? undefined : result.code);
  return result;
}

describe("private signed field preview readback", () => {
  it.each(["parallel", "serial"] as const)(
    "pairs real serialized bytes with the fresh measured slot for %s signers",
    async (routing) => {
      const source = await drawingFixture(routing);
      if (routing === "serial") {
        source.assignment = Object.freeze({
          ...source.assignment,
          recipientId: source.other,
        });
        source.draft = drawingDraft(source, source.assignment, {
          ...source.assignment,
          entries: [{ fieldId: id(31), kind: "signature", value: "B" }],
        });
      }
      const preview = await write(source);
      expect(preview).not.toHaveProperty("pdf");
      expect(source.signal.aborted).toBe(false);
      expect(
        await checkSigningMarkPreview({ ...preview }, bind(source), {
          budget,
          clearance: source.clearance,
        }),
      ).toEqual({ success: false, code: "verification_failed" });

      const { binding, owner } = await fresh(source);
      const render = vi.fn(source.clearance.render);
      const remainingSetObjects = routing === "serial" ? 10 : 15;
      const options = {
        budget: { ...budget, remainingSetObjects },
        clearance: { ...source.clearance, render },
      };
      const checked = await checkSigningMarkPreview(preview, binding, options);
      assert(checked.success, checked.success ? undefined : checked.code);
      expect(render).toHaveBeenCalledTimes(3);
      expect(checked).toEqual({ success: true });
      expect(await checkSigningMarkPreview(preview, binding, options)).toEqual({
        success: false,
        code: "verification_failed",
      });
      const pair = readCheckedSigningMarkPreview(checked);
      assert(pair);
      expect(pair.binding).toEqual(binding);
      expect(pair.documentSlot).toBe(1);
      expect(pair.pageCount).toBe(2);
      expect(pair.pdf.size).toBeGreaterThan(pair.background.size);
      expect(readCheckedSigningMarkPreview(checked)).toBeUndefined();
      source.cancellation.revoke();
      expect(owner.signal.aborted).toBe(true);
    },
  );

  it("rejects a genuine writer result with altered operations of the same length", async () => {
    class WrongDrawing extends writer.PDFWriter {
      override async serializeToBuffer() {
        const bytes = await super.serializeToBuffer();
        const operation = Buffer.from(bytes).indexOf("/M0 Do\nQ");
        assert(operation >= 0);
        bytes[operation + 2] = 0x34;
        return bytes;
      }
    }
    const source = await drawingFixture();
    const preview = await write(source, { ...writer, PDFWriter: WrongDrawing });
    const { binding, owner } = await fresh(source);
    expect(
      await checkSigningMarkPreview(preview, binding, {
        budget,
        clearance: source.clearance,
      }),
    ).toEqual({ success: false, code: "verification_failed" });
    expect(owner.signal.aborted).toBe(true);
  });

  it("rejects a comment added after a genuine writer's object header", async () => {
    class CommentedObject extends writer.PDFWriter {
      override async serializeToBuffer() {
        const bytes = await super.serializeToBuffer();
        const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
        const header = "1 0 obj\n<<\n";
        const start = view.indexOf(header);
        const end = view.indexOf("\n>>\nendobj", start);
        assert(start >= 0 && end > start);
        const value = view.toString("ascii", start + header.length, end);
        const amended = Buffer.from(`1 0 obj\n%\n<<${value}`);
        // Keep the object and xref offsets unchanged by moving two newlines.
        assert.equal(amended.length, end + 1 - start);
        view.set(amended, start);
        requireLayout(view.toString("latin1"));
        return bytes;
      }
    }
    const source = await drawingFixture();
    const preview = await write(source, {
      ...writer,
      PDFWriter: CommentedObject,
    });
    const { binding, owner } = await fresh(source);
    expect(
      await checkSigningMarkPreview(preview, binding, {
        budget,
        clearance: source.clearance,
      }),
    ).toEqual({ success: false, code: "verification_failed" });
    expect(owner.signal.aborted).toBe(true);
  });

  it.each(["draft", "signer", "review", "set", "retired owner"] as const)(
    "rejects a crossed %s",
    async (crossed) => {
      const source = await drawingFixture();
      const preview = await write(source);
      const { binding } = await fresh(source);
      const changes = {
        draft: { draft: Object.freeze({ ...source.draft }) },
        signer: {
          assignment: Object.freeze({
            ...binding.assignment,
            recipientId: source.other,
          }),
        },
        review: { review: Object.freeze({ ...source.review }) },
        set: { normalized: source.normalized },
        "retired owner": { signal: source.signal },
      };
      expect(
        await checkSigningMarkPreview(
          preview,
          bind({ ...binding, ...changes[crossed] }),
          { budget, clearance: source.clearance },
        ),
      ).toEqual({ success: false, code: "review_mismatch" });
    },
  );

  it("binds the remeasured slot to the exact original background", async () => {
    const source = await drawingFixture();
    const preview = await write(source);
    const { binding, owner } = await fresh(
      source,
      makeRaster((rgb, page) => {
        // A pixel well outside all fields changes the normalized artifact.
        if (page === 2) rgb[rgb.length - 1] = 64;
      }),
    );
    expect(
      await checkSigningMarkPreview(preview, binding, {
        budget,
        clearance: source.clearance,
      }),
    ).toEqual({ success: false, code: "review_mismatch" });
    expect(owner.signal.aborted).toBe(true);
  });

  it("charges the readback budget before asking a renderer for clearance", async () => {
    const source = await drawingFixture();
    const preview = await write(source);
    const { binding } = await fresh(source);
    const render = vi.fn(source.clearance.render);
    expect(
      await checkSigningMarkPreview(preview, binding, {
        budget: { ...budget, remainingWorkingBytes: 1 },
        clearance: { ...source.clearance, render },
      }),
    ).toEqual({ success: false, code: "processing_limit" });
    expect(render).not.toHaveBeenCalled();
  });

  it("revokes the new private renderer while clearance is pending", async () => {
    const source = await drawingFixture();
    const preview = await write(source);
    const { binding, owner } = await fresh(source);
    let announce!: (signal: AbortSignal) => void;
    const entered = new Promise<AbortSignal>((resolve) => {
      announce = resolve;
    });
    const aborted = vi.fn();
    const pending = checkSigningMarkPreview(preview, binding, {
      budget,
      clearance: {
        ...source.clearance,
        render(request, signal) {
          return new Promise((resolve) => {
            signal.addEventListener(
              "abort",
              () => {
                aborted();
                resolve(whiteRender(request));
              },
              { once: true },
            );
            announce(signal);
          });
        },
      },
    });
    const privateSignal = await entered;
    expect(privateSignal).not.toBe(owner.signal);
    source.cancellation.revoke();
    expect(await pending).toEqual({
      success: false,
      code: "processing_unavailable",
    });
    expect(aborted).toHaveBeenCalledOnce();
    expect(owner.signal.aborted).toBe(true);
  });

  it("withholds the checked pair after the independent owner is revoked", async () => {
    const source = await drawingFixture();
    const preview = await write(source);
    const { binding, owner } = await fresh(source);
    const checked = await checkSigningMarkPreview(preview, binding, {
      budget,
      clearance: source.clearance,
    });
    assert(checked.success);
    expect(readCheckedSigningMarkPreview({ ...checked })).toBeUndefined();
    owner.revoke();
    expect(readCheckedSigningMarkPreview(checked)).toBeUndefined();
  });
});

function classicPdf(objects: readonly string[]) {
  let pdf = "%PDF-1.7\n%\x81\x81\x81\x81\n\n";
  const rows = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    rows.push(String(pdf.length).padStart(10, "0") + " 00000 n \n");
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n\n`;
  }
  const xref = pdf.length;
  return (
    pdf +
    `xref\n0 ${rows.length}\n${rows.join("")}\ntrailer\n` +
    `<< /Size ${rows.length} /Root 2 0 R >>\n\nstartxref\n${xref}\n%%EOF`
  );
}

function requireLayout(pdf: string) {
  const reader = new PdfValueReader(Buffer.from(pdf, "latin1"));
  try {
    readPdfLayout(reader);
  } finally {
    reader.clearPdfBytes();
  }
}

function raw(payload: string, dictionary = "") {
  return `<< /Length ${payload.length} ${dictionary} >>\nstream\n${payload}\nendstream`;
}

function mask(width: number, encoded: string) {
  return raw(
    Buffer.from(encoded, "base64").toString("latin1"),
    `/Type /XObject /Subtype /Image /Width ${width} /Height 24 /ImageMask true ` +
      "/BitsPerComponent 1 /Decode [1 0] /Interpolate false",
  );
}

function page(box: string, contents: string, resources: string) {
  return (
    `<< /Type /Page /Parent 1 0 R /MediaBox ${box} /CropBox ${box} ` +
    `/Contents ${contents} /Resources << /XObject << ${resources} >> >> >>`
  );
}

function rgb(width: number, height: number, bytes: string) {
  return raw(
    bytes,
    `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
      "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter /FlateDecode",
  );
}

type Profile = Parameters<typeof checkMarkedPdfProfile>[1];

describe("independent closed PDF fixture", () => {
  let fixture: Profile;
  let objects: string[];
  let revoke: () => void;
  beforeAll(async () => {
    const source = await drawingFixture();
    revoke = source.cancellation.revoke;
    const job = createSigningMarkDrawingJob(bind(source));
    assert(job.success);
    const handoff = await job.build({ clearance: source.clearance });
    assert(handoff.success);
    const evidence = handoff.readForReadback();
    assert(evidence);
    const document = source.normalized.documents[0];
    const background = readSigningFieldBackgrounds(
      source.normalized,
      source.review,
      source.signal,
      "normalized-or-sealed",
    )?.[0];
    assert(background);
    fixture = {
      document,
      drawing: evidence.drawing.documents[0],
      stencils: evidence.stencils,
      background,
      remainingSetObjects: budget.remainingSetObjects,
    };
    const bytes = async (blob: Blob) =>
      Buffer.from(await blob.arrayBuffer()).toString("latin1");
    objects = [
      "<< /Type /Pages /Count 2 /Kids [3 0 R 10 0 R] >>",
      "<< /Type /Catalog /Pages 1 0 R >>",
      page(
        "[0 0 249.999999 300.500001]",
        "[5 0 R 9 0 R]",
        "/Bg 4 0 R /M0 6 0 R /M4 7 0 R /M6 8 0 R",
      ),
      rgb(500, 602, await bytes(background.images[0])),
      raw(await bytes(background.drawings[0])),
      mask(38, masks.sign),
      mask(38, masks.text),
      mask(24, masks.true),
      raw(expectedPageOne),
      page(
        "[0 0 400.000001 305]",
        "[12 0 R 15 0 R]",
        "/Bg 11 0 R /M3 13 0 R /M5 14 0 R",
      ),
      rgb(801, 610, await bytes(background.images[1])),
      raw(await bytes(background.drawings[1])),
      mask(129, masks.date),
      mask(25, masks.initials),
      raw(expectedPageTwo),
    ];
  });
  afterAll(() => revoke?.());

  async function check(pdf: string, blankSeal = false) {
    const reader = new PdfValueReader(Buffer.from(pdf, "latin1"));
    try {
      await checkMarkedPdfProfile(reader, { ...fixture, blankSeal }, () => {});
      return true;
    } finally {
      reader.clearPdfBytes();
    }
  }

  it("accepts independent objects and both fractional pages", async () => {
    expect(await check(classicPdf(objects))).toBe(true);
  });

  it("rejects an xref over the remaining object allowance before reading values", async () => {
    const pdf = classicPdf([...objects, "null"]);
    const reader = new PdfValueReader(Buffer.from(pdf, "latin1"));
    const read = vi.spyOn(reader, "read");
    try {
      await expect(
        checkMarkedPdfProfile(
          reader,
          { ...fixture, remainingSetObjects: objects.length },
          () => {},
        ),
      ).rejects.toThrow("pdf_layout_limit");
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      reader.clearPdfBytes();
    }
  });

  it("allows only the explicitly expected blank T54 reservation", async () => {
    const token = Buffer.from(createBlankSealReservation()).toString("ascii");
    const reserved = [...objects];
    reserved[1] = "<< /Type /Catalog /Pages 1 0 R /AcroForm 18 0 R >>";
    const range = Array.from({ length: 4 }, () => "0       ").join(" ");
    reserved.push(
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [ ${range} ] /Contents ${token} >>`,
      "<< /FT /Sig /T (OpenCharterSeal) /V 16 0 R >>",
      "<< /Fields [17 0 R] /SigFlags 3 >>",
    );
    const provisional = classicPdf(reserved);
    const start = provisional.indexOf(token);
    const end = start + token.length;
    const offsets = [0, start, end, provisional.length - end];
    const covered = offsets.map((value) => String(value).padEnd(8)).join(" ");
    const pdf = provisional.replace(range, covered);
    expect(await check(pdf, true)).toBe(true);
    await expect(check(pdf)).rejects.toThrow("verification_failed");
    await expect(
      check(pdf.replace("(OpenCharterSeal)", "(OpenCharterTest)"), true),
    ).rejects.toThrow("verification_failed");
    await expect(check(provisional, true)).rejects.toThrow(
      "verification_failed",
    );

    // Reallocate a space between operands or replace a space with a tab.
    // Neither changes the four offsets or the reservation's position.
    const alternateWidths = offsets
      .map((value, index) => String(value).padEnd([7, 9, 8, 8][index]))
      .join(" ");
    for (const alternate of [alternateWidths, covered.replace(" ", "\t")]) {
      const changed = provisional.replace(range, alternate);
      const reader = new PdfValueReader(Buffer.from(changed, "latin1"));
      try {
        expect(readPdfSealLocation(reader).byteRange).toEqual(offsets);
      } finally {
        reader.clearPdfBytes();
      }
      await expect(check(changed, true)).rejects.toThrow("verification_failed");
    }
  });

  it("rejects an extra comment between an object header and its value", async () => {
    const changed = [...objects];
    changed[2] = "% extra\n" + changed[2];
    const pdf = classicPdf(changed);
    requireLayout(pdf);
    await expect(check(pdf)).rejects.toThrow("verification_failed");
  });

  it.each([
    ["object separator", "endobj\n\n2 0 obj", "endobj \n2 0 obj"],
    ["stream start", ">>\nstream\n", ">>\rstream\n"],
    ["stream end", "endstream\nendobj", "endstream\rendobj"],
    ["xref row", "65535 f \n", "65535 f\r\n"],
    ["trailer start", "\ntrailer\n<<", "\ntrailer\r<<"],
    ["trailer end", ">>\n\nstartxref", ">>\r\nstartxref"],
    ["file end", "%%EOF", "%%EOF\n"],
  ] as const)("rejects alternate %s framing", async (_case, before, after) => {
    const pdf = classicPdf(objects);
    expect(pdf).toContain(before);
    const changed = pdf.replace(before, after);
    requireLayout(changed);
    await expect(check(changed)).rejects.toThrow("verification_failed");
  });

  it.each([
    ["page order", 1, "[3 0 R 10 0 R]", "[10 0 R 3 0 R]"],
    ["dimensions", 3, "249.999999", "249.999998"],
    ["page entries", 3, "/Parent", "/Rotate 0 /Parent"],
    ["hidden comments", 3, "/Parent", "% extra\n/Parent"],
    ["resource order", 3, "/M0 6 0 R /M4 7 0 R", "/M4 7 0 R /M0 6 0 R"],
    ["resource alias", 3, "/M0 6 0 R", "/M0 7 0 R"],
    ["RGB properties", 4, "/Interpolate false", "/Interpolate true"],
    ["RGB bytes", 4, "stream\n\x78", "stream\n\x79"],
    ["background placement", 5, "cm", "zz"],
    ["mask polarity", 6, "[1 0]", "[0 1]"],
    ["operation placement", 9, "2 286.500001 cm", "3 286.500001 cm"],
    ["missing clip", 9, "re W n", "re   n"],
    ["repeated operation", 9, "/M4 Do", "/M0 Do"],
    ["omitted operation", 9, "/M0 Do", "      "],
  ] as const)("rejects changed %s", async (_case, index, before, after) => {
    const changed = [...objects];
    expect(changed[index - 1]).toContain(before);
    changed[index - 1] = changed[index - 1].replace(before, after);
    await expect(check(classicPdf(changed))).rejects.toThrow();
  });

  it("rejects a flipped pad bit and an unreferenced object", async () => {
    const changed = [...objects];
    const packed = Buffer.from(masks.sign, "base64");
    packed[4] |= 1;
    changed[5] = mask(38, packed.toString("base64"));
    await expect(check(classicPdf(changed))).rejects.toThrow(
      "verification_failed",
    );
    await expect(
      check(classicPdf([...objects, "<< /Hidden true >>"])),
    ).rejects.toThrow("verification_failed");
  });
});
