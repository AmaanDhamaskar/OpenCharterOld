// SPDX-License-Identifier: AGPL-3.0-or-later

import { deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { checkDocumentGrants } from "../document-grants.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { assertPdfRendererGeometry } from "./page-geometry.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader } from "./values.ts";

const staticDrawing =
  "q 2 0 0 2 12 12 cm /Im0 Do Q BT /F1 12 Tf (Synthetic) Tj ET\n";
const invalid = { success: false, code: "invalid_document" };
const mismatch = { success: false, code: "review_mismatch" };
const limit = { success: false, code: "processing_limit" };
const unavailable = { success: false, code: "processing_unavailable" };

function stream(payload: string, extra = "") {
  return `<< /Length ${payload.length} ${extra} >>\nstream\n${payload}\nendstream`;
}

function pdf({
  pages = 1,
  box = "[0 0 400 300]",
  pageEntries = "",
  catalogEntries = "",
  wrongPageCount = false,
  content = staticDrawing,
  compressed = false,
  invalidFrame = false,
  image = "\xff\x00\x00",
  streams = 1,
  imageNames = 1,
} = {}) {
  const declaredPages = pages + Number(wrongPageCount);
  const contentStream = compressed
    ? stream(
        deflateSync(Buffer.from(content)).toString("latin1") +
          (invalidFrame ? "suffix" : ""),
        "/Filter /FlateDecode",
      )
    : stream(content);
  const contentRefs = Array.from(
    { length: streams },
    (_, index) => `${5 + index} 0 R`,
  );
  const pageRefs = Array.from(
    { length: pages },
    (_, index) => `${5 + streams + index} 0 R`,
  );
  const images = Array.from(
    { length: imageNames },
    (_, index) => `/Im${index} 4 0 R`,
  ).join(" ");
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalogEntries} >>`,
    `<< /Type /Pages /Count ${declaredPages} /Kids [${pageRefs.join(" ")}] /MediaBox ${box} /Resources << /Font << /F1 3 0 R >> /XObject << ${images} >> >> >>`,
    "<< /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont /Helvetica >>",
    stream(
      image,
      "/Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1",
    ),
    ...contentRefs.map(() => contentStream),
    ...pageRefs.map(
      () =>
        `<< /Type /Page /Parent 2 0 R /Contents [${contentRefs.join(" ")}] ${pageEntries} >>`,
    ),
  ];
  let source = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(source.length).padStart(10, "0") + " 00000 n ");
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return {
    bytes: Buffer.from(
      source +
        [
          "xref",
          "0 " + offsets.length,
          ...offsets,
          "trailer",
          `<< /Size ${offsets.length} /Root 1 0 R >>`,
          "startxref",
          String(source.length),
          "%%EOF",
        ].join("\n"),
      "latin1",
    ),
    pages,
  };
}

function id(index: number) {
  return `ad610000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

function sourceSet(
  inputs: ReturnType<typeof pdf>[],
  mode: "standard" | "sealed" = "standard",
  purpose: "signing" | "secure-send" = "signing",
) {
  const sources = inputs.map(({ bytes }, index) => ({
    documentId: id(index),
    documentVersionId: id(index + 10),
    snapshot: new Blob([bytes]),
  }));
  const documents = sources.map(({ documentId, documentVersionId }, index) => ({
    documentId,
    documentVersionId,
    byteLength: inputs[index].bytes.length,
    pageCount: inputs[index].pages,
  }));
  const recipientId = id(20);
  const review = checkDocumentGrants({
    mode,
    plan: {
      purpose,
      routing: { kind: "parallel" },
      documents: documents.map(({ documentId, pageCount }) => ({
        id: documentId,
        pageCount,
      })),
      recipients: [
        { id: recipientId, role: purpose === "signing" ? "signer" : "viewer" },
      ],
      fields:
        purpose === "secure-send"
          ? []
          : [
              {
                id: id(21),
                kind: "signature",
                recipientId,
                documentId: documents[0].documentId,
                page: 1,
                rect: { x: 0, y: 0, width: 100, height: 100 },
              },
            ],
    },
    reviewedDocuments: sources
      .map(({ documentId, documentVersionId }) => ({
        documentId,
        documentVersionId,
        privileged: false,
      }))
      .reverse(),
    grants: sources.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      recipientId,
      access: "preview-and-download",
    })),
  });
  if (!review.success) {
    throw new Error("Invalid synthetic review fixture.");
  }

  const projection = { mode, stage: "input", documents };
  return { projection, review: review.review, sources };
}

function admit(
  inputs: ReturnType<typeof pdf>[],
  mode?: "standard" | "sealed",
  purpose?: "signing" | "secure-send",
) {
  const { projection, review, sources } = sourceSet(inputs, mode, purpose);
  return admitPdfSourceSet(projection, review, sources);
}

describe.each(["standard", "sealed"] as const)("%s admission", (mode) => {
  it("binds ordered bytes and clipped geometry", async () => {
    const first = pdf({
      pages: 2,
      pageEntries: "/CropBox [-5 10 300 260] /Rotate 90",
      compressed: true,
    });
    const second = pdf({ pageEntries: "/Rotate -90" });
    const result = await admit([first, second], mode);
    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }

    expect(result).toMatchObject({
      mode,
      totalBytes: first.bytes.length + second.bytes.length,
      totalPages: 3,
      totalPixels: 1_080_000,
      documents: [
        { documentId: id(0), documentVersionId: id(10), pageCount: 2 },
        { documentId: id(1), documentVersionId: id(11), pageCount: 1 },
      ],
    });
    const [firstSource, secondSource] = result.documents;
    const page = firstSource.geometry.pages[0];
    expect(page).toMatchObject({
      objectNumber: 6,
      viewBox: [0, 10, 300, 260],
      rotation: 90,
      pixelWidth: 500,
      pixelHeight: 600,
    });
    expect(secondSource.geometry.pages[0].rotation).toBe(270);
    expect(Object.isFrozen(result.documents)).toBe(true);
    expect(Object.isFrozen(firstSource)).toBe(true);
    expect(Object.isFrozen(firstSource.geometry.pages)).toBe(true);
    expect(Object.isFrozen(page.viewBox)).toBe(true);
    expect(Object.isFrozen(page.toUpright)).toBe(true);
    expect(() =>
      assertPdfRendererGeometry(page, { ...page, rotation: 270 }),
    ).toThrow("pdf_renderer_geometry_mismatch");
    expect(await firstSource.copyBytes()).toEqual(new Uint8Array(first.bytes));
    expect(await secondSource.copyBytes()).toEqual(
      new Uint8Array(second.bytes),
    );
  });
});

it("admits a standard secure-send review", async () => {
  const result = await admit([pdf()], "standard", "secure-send");
  expect(result).toMatchObject({ success: true });
});

it("matches the independently reviewed input slots", async () => {
  const first = pdf();
  const second = pdf({ pages: 2 });
  const { projection, review, sources } = sourceSet([first, second]);
  const [a, b] = sources;
  for (const rows of [
    [a],
    [b, a],
    [a, { ...b, documentId: id(3) }],
    [a, { ...b, documentVersionId: id(13) }],
    [a, { ...b, snapshot: new Blob([second.bytes, "x"]) }],
  ]) {
    await expect(admitPdfSourceSet(projection, review, rows)).resolves.toEqual(
      mismatch,
    );
  }
  await expect(
    admitPdfSourceSet({ ...projection, stage: "final" }, review, sources),
  ).resolves.toEqual({ success: false, code: "invalid_shape" });
  await expect(admit([first, { ...second, pages: 1 }])).resolves.toEqual(
    mismatch,
  );
});

it("pins both snapshots and returns independent copies", async () => {
  const first = pdf({ compressed: true });
  const second = pdf({ pages: 2, compressed: true });
  const expected = new Uint8Array(second.bytes);
  const { projection, review, sources } = sourceSet([first, second]);
  const result = admitPdfSourceSet(projection, review, sources);
  second.bytes.fill(0);
  sources[1].snapshot = new Blob([second.bytes]);
  projection.documents[1].byteLength = 1;
  review.plan.documents.reverse();
  const admitted = await result;
  expect(admitted.success).toBe(true);
  if (admitted.success) {
    const { copyBytes } = admitted.documents[1];
    const copy = await copyBytes();
    expect(copy).toEqual(expected);
    copy.fill(0);
    expect(await copyBytes()).toEqual(expected);
  }
});

it.each([
  ["layout", () => ({ ...pdf(), bytes: Buffer.from("%PDF-1.7\ninvalid") })],
  ["page tree", () => pdf({ wrongPageCount: true })],
  ["structure", () => pdf({ catalogEntries: "/OpenAction /Forbidden" })],
  ["geometry", () => pdf({ pageEntries: "/CropBox [401 1 403 2]" })],
  ["stream framing", () => pdf({ compressed: true, invalidFrame: true })],
  ["resource samples", () => pdf({ image: "\xff\x00" })],
  ["drawing", () => pdf({ content: "BT /F1 12 Tf [(synthetic)] TJ ET\n" })],
] as const)("fails the whole set at the %s gate", async (_gate, bad) => {
  await expect(admit([pdf(), bad()])).resolves.toEqual(invalid);
});

it("discards the set on cancellation in the second document", async () => {
  const controller = new AbortController();
  const { projection, review, sources } = sourceSet([
    pdf(),
    pdf({ content: "%" + "a".repeat(2_048) + "\n" }),
  ]);
  const copyBytes = PdfValueReader.prototype.copyBytes;
  const copy = vi
    .spyOn(PdfValueReader.prototype, "copyBytes")
    .mockImplementation(function (this: PdfValueReader, start, end) {
      if (end - start === 1_024) {
        controller.abort("synthetic private detail");
      }
      return copyBytes.call(this, start, end);
    });
  try {
    await expect(
      admitPdfSourceSet(projection, review, sources, controller.signal),
    ).resolves.toEqual(unavailable);
    expect(controller.signal.aborted).toBe(true);
  } finally {
    copy.mockRestore();
  }
});

it("checks actual byte ceilings even when projections fit", async () => {
  const small = pdf();
  const ceiling = pdfProcessingLimits.sourceBytesPerDocument;
  const oversized = sourceSet([small]);
  oversized.sources[0].snapshot = new Blob([new Uint8Array(ceiling + 1)]);
  await expect(
    admitPdfSourceSet(
      oversized.projection,
      oversized.review,
      oversized.sources,
    ),
  ).resolves.toEqual(limit);

  const aggregate = sourceSet(Array.from({ length: 5 }, () => small));
  const snapshot = new Blob([new Uint8Array(ceiling)]);
  for (const row of aggregate.sources) {
    row.snapshot = snapshot;
  }
  await expect(
    admitPdfSourceSet(
      aggregate.projection,
      aggregate.review,
      aggregate.sources,
    ),
  ).resolves.toEqual(limit);
});

it("enforces actual page and render limits", async () => {
  const full = { box: "[0 0 2000 2000]" };
  const eight = pdf({ ...full, pages: 8 });
  await expect(admit([eight, eight])).resolves.toMatchObject({
    totalPixels: 256_000_000,
  });
  await expect(admit([eight, eight, pdf(full)])).resolves.toEqual(limit);
  await expect(admit([pdf({ ...full, pages: 9 })])).resolves.toEqual(limit);
  await expect(admit([pdf({ box: "[0 0 2049 10]" })])).resolves.toEqual(limit);

  const tooMany = pdf({ pages: 129 });
  await expect(admit([{ ...tooMany, pages: 1 }])).resolves.toEqual(limit);
  const big = pdf({ pages: 128 });
  const larger = pdf({ pages: 73 });
  await expect(admit([big, { ...larger, pages: 72 }])).resolves.toEqual(limit);
});

it.each([
  ["decoded streams", () => pdf({ streams: 2_047, content: "" })],
  ["resource bindings", () => pdf({ pages: 64, imageNames: 400 })],
  ["drawing operators", () => pdf({ content: "q Q\n".repeat(50_000) })],
] as const)("enforces cumulative %s", async (_gate, heavy) => {
  const source = heavy();
  const pair = await admit([source, source]);
  expect(pair).toMatchObject({ success: true });
  await expect(admit([source, source, source])).resolves.toEqual(limit);
});
