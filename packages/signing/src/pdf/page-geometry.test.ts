// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  assertPdfRendererGeometry,
  type PdfPageGeometry,
  type PdfPageGeometryError,
  readPdfGeometrySet,
} from "./page-geometry.ts";
import { PdfValueReader } from "./values.ts";

function syntheticPdf(objects: readonly string[]): PdfValueReader {
  let text = "%PDF-1.7\n";
  const xrefRows = ["0000000000 65535 f "];
  for (const [index, body] of objects.entries()) {
    xrefRows.push(String(text.length).padStart(10, "0") + " 00000 n ");
    text += (index + 1) + " 0 obj\n" + body + "\nendobj\n";
  }
  text += [
    "xref",
    "0 " + xrefRows.length,
    ...xrefRows,
    "trailer",
    "<< /Size " + xrefRows.length + " /Root 1 0 R >>",
    "startxref",
    String(text.length),
    "%%EOF",
  ].join("\n");
  return new PdfValueReader(new TextEncoder().encode(text));
}

function flatPdf(
  attributes: string,
  pageCount = 1,
  lastPageAttributes = "",
): PdfValueReader {
  const leaves = Array.from({ length: pageCount }, (_, index) => {
    const override = index === pageCount - 1 ? lastPageAttributes : "";
    return "<< /Type /Page /Parent 2 0 R " + override + " >>";
  });
  const kids = leaves.map((_, index) => (index + 3) + " 0 R").join(" ");
  return syntheticPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" +
      kids +
      "] /Count " +
      pageCount +
      " " +
      attributes +
      " >>",
    ...leaves,
  ]);
}

function singlePage(attributes: string): PdfPageGeometry {
  return readPdfGeometrySet([flatPdf(attributes)]).documents[0].pages[0];
}

function expectFailure(
  check: () => unknown,
  code: PdfPageGeometryError["code"],
): void {
  expect(check).toThrow(
    expect.objectContaining({
      name: "PdfPageGeometryError",
      code,
      message: code,
    }),
  );
}

describe("PDF page geometry", () => {
  it.each([
    {
      rotate: 3600,
      rotation: 0,
      dimensions: [90, 45.5, 180, 91],
      corners: [
        [0, 45.5],
        [90, 45.5],
        [90, 0],
        [0, 0],
      ],
    },
    {
      rotate: 450,
      rotation: 90,
      dimensions: [45.5, 90, 91, 180],
      corners: [
        [0, 0],
        [0, 90],
        [45.5, 90],
        [45.5, 0],
      ],
    },
    {
      rotate: -180,
      rotation: 180,
      dimensions: [90, 45.5, 180, 91],
      corners: [
        [90, 0],
        [0, 0],
        [0, 45.5],
        [90, 45.5],
      ],
    },
    {
      rotate: -90,
      rotation: 270,
      dimensions: [45.5, 90, 91, 180],
      corners: [
        [45.5, 90],
        [45.5, 0],
        [0, 0],
        [0, 90],
      ],
    },
  ])("maps all visible corners at $rotation degrees", (test) => {
    const page = singlePage(
      "/MediaBox [-10 11 110 62.75] /CropBox [-20 17.25 80 80] /Rotate " +
        test.rotate,
    );
    expect(page.rotation).toBe(test.rotation);
    expect(page.viewBox).toEqual([-10, 17.25, 80, 62.75]);
    expect([
      page.widthPoints,
      page.heightPoints,
      page.pixelWidth,
      page.pixelHeight,
    ]).toEqual(test.dimensions);

    const [a, b, c, d, e, f] = page.toUpright;
    const originalCorners = [
      [-10, 17.25],
      [80, 17.25],
      [80, 62.75],
      [-10, 62.75],
    ];
    expect(
      originalCorners.map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]),
    ).toEqual(test.corners);
  });

  it("uses inherited values and overrides in Kids order", () => {
    const reader = syntheticPdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 3 /Kids [5 0 R 3 0 R] /MediaBox 7 0 R /CropBox [0 0 9 19] /Rotate 8 0 R >>",
      "<< /Type /Page /Parent 2 0 R >>",
      "<< /Type /Page /Parent 5 0 R /MediaBox [2 4 10 21] /Rotate 180 >>",
      "<< /Type /Pages /Parent 2 0 R /Count 2 /Kids [6 0 R 4 0 R] /CropBox [1 3 12 18] >>",
      "<< /Type /Page /Parent 5 0 R >>",
      "[-1 -2 9 0 R 20]",
      "-270",
      "10",
    ]);
    const { documents } = readPdfGeometrySet([reader]);
    expect(
      documents[0].pages.map(({ objectNumber, viewBox, rotation }) => ({
        objectNumber,
        viewBox,
        rotation,
      })),
    ).toEqual([
      { objectNumber: 6, viewBox: [1, 3, 10, 18], rotation: 90 },
      { objectNumber: 4, viewBox: [2, 4, 10, 18], rotation: 180 },
      { objectNumber: 3, viewBox: [0, 0, 9, 19], rotation: 90 },
    ]);
  });

  it("defaults to the MediaBox and zero rotation", () => {
    expect(singlePage("/MediaBox [-2 -3 4 5]")).toMatchObject({
      viewBox: [-2, -3, 4, 5],
      rotation: 0,
      widthPoints: 6,
      heightPoints: 8,
      toUpright: [1, 0, 0, -1, 2, 5],
    });
  });

  it("rounds the clipped extent from exact decimal edges", () => {
    expect(singlePage("/MediaBox [.57 0 1.07 0.5]")).toMatchObject({
      widthPoints: 0.5,
      pixelWidth: 1,
    });
    expect(
      singlePage("/MediaBox [32767.000001 -000.0 32767.500001 .0000010]"),
    ).toMatchObject({
      viewBox: [32767.000001, 0, 32767.500001, 0.000001],
      widthPoints: 0.5,
      heightPoints: 0.000001,
      pixelWidth: 1,
      pixelHeight: 1,
    });
    expect(
      singlePage("/MediaBox [-32768 -2.25 -32767.499999 -1.749999]"),
    ).toMatchObject({
      widthPoints: 0.500001,
      heightPoints: 0.500001,
      pixelWidth: 2,
      pixelHeight: 2,
    });
  });

  it.each([
    "/MediaBox [0 0 2]",
    "/MediaBox [0 0 1 2 3]",
    "/MediaBox [0 0 /Width 2]",
    "/MediaBox [0 2 1 0]",
    "/MediaBox [2 0 1 2]",
    "/MediaBox [0 0 0 2]",
    "/MediaBox [0 0 2 2] /CropBox [1 1 1 2]",
    "/MediaBox [0 0 2 2] /CropBox [2 0 3 2]",
    "/MediaBox [0 0 2 2] /CropBox [3 0 4 2]",
    "/MediaBox [0 0 2 2] /CropBox /Invalid",
    "/MediaBox [0 0 32768.000001 2]",
    "/MediaBox [-32768.000001 0 2 2]",
    "/MediaBox [0 0 9007199254740993.0 2]",
    "/MediaBox [0 0 1.00000000000000000000001 2]",
    "/MediaBox [-.0000001 0 2 2]",
    "/MediaBox [0 0 2 2] /Rotate 3600.0",
    "/MediaBox [0 0 2 2] /Rotate 45",
    "/MediaBox [0 0 2 2] /Rotate -3690",
    "/MediaBox [0 0 2 2] /Rotate 9007199254740990",
  ])("rejects invalid or unsupported geometry %s", (attributes) => {
    expectFailure(() => singlePage(attributes), "invalid_pdf_page_geometry");
  });

  it("rejects coordinate aliases and non-numeric indirect targets", () => {
    for (const target of ["5 0 R", "/Invalid"]) {
      const reader = syntheticPdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 4 0 R 4] >>",
        "<< /Type /Page /Parent 2 0 R >>",
        target,
        "10",
      ]);
      expectFailure(
        () => readPdfGeometrySet([reader]),
        "invalid_pdf_page_geometry",
      );
    }
  });

  it("applies inclusive side and pixel ceilings to rounded dimensions", () => {
    expect(singlePage("/MediaBox [0 0 1 2048] /Rotate 90")).toMatchObject({
      pixelWidth: 4096,
      pixelHeight: 2,
    });
    expect(singlePage("/MediaBox [0 0 2000 2000]").pixels).toBe(16_000_000);
    for (const attributes of [
      "/MediaBox [0 0 2048.000001 1]",
      "/MediaBox [0 0 1 2048.000001]",
      "/MediaBox [0 0 2000.000001 2000]",
      "/MediaBox [-32768 -32768 32768 32768]",
    ]) {
      expectFailure(() => singlePage(attributes), "pdf_page_geometry_limit");
    }
  });

  it("reports independently summed document pixels in input order", () => {
    const large = "/MediaBox [0 0 2000 2000]";
    const tiny = "/MediaBox [0 0 .5 .5]";
    const { documents, pixels } = readPdfGeometrySet([
      flatPdf(large, 8),
      flatPdf(large, 8, tiny),
      flatPdf(tiny),
    ]);
    expect(documents.map((document) => document.pixels)).toEqual([
      128_000_000, 112_000_001, 1,
    ]);
    expect(pixels).toBe(240_000_002);
  });

  it("accepts exact cumulative budgets and rejects one extra pixel", () => {
    const large = "/MediaBox [0 0 2000 2000]";
    const tiny = "/MediaBox [0 0 .5 .5]";
    expect(
      readPdfGeometrySet([flatPdf(large, 8), flatPdf(large, 8)]).pixels,
    ).toBe(256_000_000);
    expectFailure(
      () => readPdfGeometrySet([flatPdf(large, 9, tiny)]),
      "pdf_page_geometry_limit",
    );
    expectFailure(
      () =>
        readPdfGeometrySet([
          flatPdf(large, 8),
          flatPdf(large, 8),
          flatPdf(tiny),
        ]),
      "pdf_page_geometry_limit",
    );
  });

  it("applies the document and total page ceilings to the ordered set", () => {
    const tiny = "/MediaBox [0 0 .5 .5]";
    const document = (count = 1) => flatPdf(tiny, count);
    expect(
      readPdfGeometrySet([
        document(128),
        document(66),
        ...Array.from({ length: 6 }, () => document()),
      ]).pixels,
    ).toBe(200);
    expectFailure(
      () => readPdfGeometrySet([document(128), document(73)]),
      "pdf_page_geometry_limit",
    );
    expectFailure(
      () => readPdfGeometrySet(Array.from({ length: 9 }, () => document())),
      "pdf_page_geometry_limit",
    );
    expectFailure(() => readPdfGeometrySet([]), "invalid_pdf_page_geometry");
  });

  it("rejects independent renderer disagreements even on a square", () => {
    const expected = singlePage("/MediaBox [-2 1 1 4] /Rotate 270");
    const measured = {
      objectNumber: 3,
      generation: 0,
      viewBox: [-2, 1, 1, 4] as const,
      rotation: 270,
      pixelWidth: 6,
      pixelHeight: 6,
    };
    expect(() => assertPdfRendererGeometry(expected, measured)).not.toThrow();
    for (const mismatch of [
      { objectNumber: 4 },
      { generation: 1 },
      { viewBox: [-1, 1, 2, 4] as const },
      { viewBox: [-2, 1, 1, 4.000001] as const },
      { rotation: 90 },
      { rotation: -90 },
      { pixelWidth: 7 },
      { pixelHeight: 5 },
      { pixelWidth: Number.NaN },
    ]) {
      expectFailure(
        () => assertPdfRendererGeometry(expected, { ...measured, ...mismatch }),
        "pdf_renderer_geometry_mismatch",
      );
    }
  });
});
