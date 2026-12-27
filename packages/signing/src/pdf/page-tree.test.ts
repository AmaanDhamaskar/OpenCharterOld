// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PdfPageTreeError, readPdfPages } from "./page-tree.ts";
import { PdfValueReader } from "./values.ts";

const objects: Record<number, string> = {
  1: "<< /Type /Catalog /Pages 2 0 R >>",
  2: "<< /Type /Pages /Count 3 /Kids [5 0 R 4 0 R] /MediaBox 9 0 R /Resources << >> /Rotate 0 >>",
  3: "<< /Type /Page /Parent 4 0 R /MediaBox [1 2 21 32] /Resources 11 0 R /Rotate 180 /UserUnit 1 >>",
  4: "<< /Type /Pages /Parent 2 0 R /Count 2 /Kids [8 0 R 3 0 R] /CropBox 10 0 R /Rotate 90 >>",
  5: "<< /Type /Pages /Parent 2 0 R /Count 1 /Kids [6 0 R] /MediaBox [0 0 10 11] >>",
  6: "<< /Type /P#61ge /Parent 5 0 R >>",
  7: "<< /Probe (Synthetic page tree probe) >>",
  8: "<< /Type /Page /Parent 4 0 R >>",
  9: "[0 0 100 120]",
  10: "[5 10 80 100]",
  11: "<< /ProcSet [/PDF] >>",
};

function layout(
  bodies = objects,
  order = Object.keys(bodies).map(Number),
): ReturnType<typeof readPdfLayout> {
  let text = "%PDF-1.7\n";
  const offsets = [0];
  for (const number of order) {
    offsets[number] = text.length;
    text += number + " 0 obj\n" + bodies[number] + "\nendobj\n";
  }
  const xrefStart = text.length;
  text += [
    "xref",
    "0 " + offsets.length,
    "0000000000 65535 f ",
    ...offsets.slice(1).map((n) => String(n).padStart(10, "0") + " 00000 n "),
    "trailer",
    "<< /Size " + offsets.length + " /Root 1 0 R >>",
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");
  return readPdfLayout(new PdfValueReader(new TextEncoder().encode(text)));
}

function replaced(number: number, from: string, to: string) {
  return { ...objects, [number]: objects[number].replace(from, to) };
}

function expectFailure(
  bodies: Record<number, string>,
  code: PdfPageTreeError["code"] = "invalid_pdf_page_tree",
) {
  const validated = layout(bodies);
  expect(() => readPdfPages(validated)).toThrow(
    expect.objectContaining({ name: "PdfPageTreeError", code, message: code }),
  );
}

/** Make equally deep branches with one leaf each. */
function branches(branchCount: number, childDepth: number) {
  const result: Record<number, string> = {
    1: objects[1],
    2: "",
  };
  const kids: string[] = [];
  let objectNumber = 3;
  for (let branch = 0; branch < branchCount; branch += 1) {
    kids.push(objectNumber + " 0 R");
    let parent = 2;
    for (let depth = 1; depth < childDepth; depth += 1) {
      const next = objectNumber + 1;
      result[objectNumber] =
        "<< /Type /Pages /Count 1 /Parent " +
        parent +
        " 0 R /Kids [" +
        next +
        " 0 R] >>";
      parent = objectNumber;
      objectNumber = next;
    }
    result[objectNumber] = "<< /Type /Page /Parent " + parent + " 0 R >>";
    objectNumber += 1;
  }
  result[2] =
    "<< /Type /Pages /MediaBox [0 0 20 30] /Count " +
    branchCount +
    " /Kids [" +
    kids.join(" ") +
    "] >>";
  return result;
}

describe("validated PDF pages", () => {
  it("resolves Kids order and nearest values", () => {
    for (const order of [undefined, [8, 10, 7, 4, 9, 2, 6, 11, 1, 3, 5]]) {
      const validated = layout(objects, order);
      const get = (id: number, key: string) => {
        const dictionary = validated.objects.get(id)?.value;
        if (dictionary?.kind !== "dictionary") {
          throw new Error("Synthetic fixture expects a dictionary.");
        }
        return dictionary.entries.get(key)?.value;
      };
      expect(readPdfPages(validated)).toEqual([
        {
          objectNumber: 6,
          generation: 0,
          mediaBox: get(5, "MediaBox"),
          cropBox: undefined,
          rotate: get(2, "Rotate"),
          resources: get(2, "Resources"),
        },
        {
          objectNumber: 8,
          generation: 0,
          mediaBox: get(2, "MediaBox"),
          cropBox: get(4, "CropBox"),
          rotate: get(4, "Rotate"),
          resources: get(2, "Resources"),
        },
        {
          objectNumber: 3,
          generation: 0,
          mediaBox: get(3, "MediaBox"),
          cropBox: get(4, "CropBox"),
          rotate: get(3, "Rotate"),
          resources: get(3, "Resources"),
        },
      ]);
    }
    const reorderedKids = replaced(4, "[8 0 R 3 0 R]", "[3 0 R 8 0 R]");
    const reordered = readPdfPages(layout(reorderedKids));
    const pageIds = reordered.map(({ objectNumber }) => objectNumber);
    expect(pageIds).toEqual([6, 3, 8]);
  });

  it.each([
    ["missing catalog Pages", replaced(1, " /Pages 2 0 R", "")],
    ["direct catalog Pages", replaced(1, "2 0 R", "<< /Type /Pages >>")],
    ["aliased catalog Pages", { ...replaced(1, "2 0 R", "7 0 R"), 7: "2 0 R" }],
    ["leaf as root", replaced(1, "2 0 R", "6 0 R")],
    ["root Parent", replaced(2, "/Count", "/Parent 4 0 R /Count")],
    ["missing branch Parent", replaced(4, " /Parent 2 0 R", "")],
    ["wrong branch Parent", replaced(4, "/Parent 2 0 R", "/Parent 5 0 R")],
    ["wrong leaf Parent", replaced(6, "/Parent 5 0 R", "/Parent 4 0 R")],
    ["direct leaf Parent", replaced(6, "5 0 R", "<< /Type /Pages >>")],
    ["missing leaf type", replaced(6, " /Type /P#61ge", "")],
    ["missing Kids", replaced(5, " /Kids [6 0 R]", "")],
    ["empty Kids", replaced(5, "[6 0 R]", "[]")],
    ["indirect Kids", { ...replaced(5, "[6 0 R]", "7 0 R"), 7: "[6 0 R]" }],
    ["direct child", replaced(5, "6 0 R", "<< /Type /Page >>")],
    ["scalar child", replaced(5, "6 0 R", "6")],
    ["aliased child", { ...replaced(5, "6 0 R", "7 0 R"), 7: "6 0 R" }],
    ["repeated child", replaced(4, "[8 0 R 3 0 R]", "[8 0 R 8 0 R]")],
    ["shared child", replaced(4, "[8 0 R 3 0 R]", "[6 0 R 3 0 R]")],
    ["self cycle", replaced(5, "[6 0 R]", "[5 0 R]")],
    ["ancestor cycle", replaced(5, "[6 0 R]", "[2 0 R]")],
    ["leaf with Kids", replaced(6, "/Parent", "/Kids [] /Parent")],
    ["leaf with Count", replaced(6, "/Parent", "/Count 1 /Parent")],
    [
      "leaf stream",
      {
        ...objects,
        6: "<< /Type /Page /Parent 5 0 R /Length 0 >>\nstream\n\nendstream",
      },
    ],
    [
      "branch stream",
      {
        ...objects,
        5: "<< /Type /Pages /Parent 2 0 R /Count 1 /Kids [6 0 R] /Length 0 >>\nstream\n\nendstream",
      },
    ],
  ])("rejects %s", (_case, bodies) => {
    expectFailure(bodies);
  });

  it.each([
    ["orphan Page", { ...objects, 7: "<< /Type /Page /Parent 4 0 R >>" }],
    [
      "orphan Pages",
      {
        ...objects,
        7: "<< /Type /Pages /Parent 2 0 R /Count 1 /Kids [6 0 R] >>",
      },
    ],
    ["nested Page", { ...objects, 7: "[<< /Probe << /Type /P#61ge >> >>]" }],
    ["standalone page alias", { ...objects, 7: "6 0 R" }],
    ["missing Count", replaced(5, " /Count 1", "")],
    ["zero Count", replaced(5, "/Count 1", "/Count 0")],
    ["negative Count", replaced(5, "/Count 1", "/Count -1")],
    ["real Count", replaced(5, "/Count 1", "/Count 1.0")],
    ["indirect Count", { ...replaced(5, "/Count 1", "/Count 7 0 R"), 7: "1" }],
    ["root Count differs", replaced(2, "/Count 3", "/Count 2")],
    ["branch Count differs", replaced(4, "/Count 2", "/Count 3")],
  ])("rejects %s", (_case, bodies) => {
    expectFailure(bodies);
  });

  it("rejects missing and stale references through T39", () => {
    expect(() => layout(replaced(5, "6 0 R", "12 0 R"))).toThrow(
      "invalid_pdf_layout",
    );
    expect(() => layout(replaced(5, "6 0 R", "6 1 R"))).toThrow(
      "invalid_pdf_layout",
    );
  });

  it.each([
    ["missing MediaBox", replaced(2, " /MediaBox 9 0 R", "")],
    ["null MediaBox", replaced(2, "/MediaBox 9 0 R", "/MediaBox null")],
    ["referenced null MediaBox", { ...objects, 9: "null" }],
    ["aliased MediaBox", { ...objects, 9: "10 0 R" }],
    ["non-unit scale", replaced(3, "/UserUnit 1", "/UserUnit 2")],
    [
      "rounded real scale",
      replaced(3, "/UserUnit 1", "/UserUnit 1.00000000000000001"),
    ],
    [
      "indirect scale",
      { ...replaced(3, "/UserUnit 1", "/UserUnit 7 0 R"), 7: "1" },
    ],
    ["scale on Pages", replaced(2, "/MediaBox", "/UserUnit 1 /MediaBox")],
  ])("rejects %s", (_case, bodies) => {
    expectFailure(bodies);
  });

  it("bounds page count before expanding the tree", () => {
    const { pagesPerDocument } = pdfProcessingLimits;
    expect(readPdfPages(layout(branches(pagesPerDocument, 1)))).toHaveLength(
      pagesPerDocument,
    );
    expectFailure(branches(pagesPerDocument + 1, 1), "pdf_page_tree_limit");
    expectFailure(
      replaced(2, "/Count 3", "/Count 9007199254740991"),
      "pdf_page_tree_limit",
    );
  });

  it("bounds the actual leaves even if the root claims a smaller count", () => {
    const { pagesPerDocument } = pdfProcessingLimits;
    const pdf = branches(pagesPerDocument, 1);
    const subtree = pagesPerDocument + 3;
    const extra = subtree + 1;
    pdf[subtree] = pdf[2].replace("/MediaBox [0 0 20 30]", "/Parent 2 0 R");
    for (let leaf = 3; leaf < subtree; leaf += 1) {
      pdf[leaf] = "<< /Type /Page /Parent " + subtree + " 0 R >>";
    }
    pdf[extra] = "<< /Type /Page /Parent 2 0 R >>";
    pdf[2] =
      "<< /Type /Pages /MediaBox [0 0 20 30] /Count " +
      pagesPerDocument +
      " /Kids [" +
      subtree +
      " 0 R " +
      extra +
      " 0 R] >>";
    expectFailure(pdf, "pdf_page_tree_limit");
  });

  it("accepts depth 32 including the root and rejects depth 33", () => {
    expect(readPdfPages(layout(branches(1, 31)))).toHaveLength(1);
    expectFailure(branches(1, 32), "pdf_page_tree_limit");
  });

  it("bounds page tree node visits independently of leaf count", () => {
    expect(readPdfPages(layout(branches(33, 31)))).toHaveLength(33);
    const tooManyNodes: Record<number, string> = {
      ...branches(33, 31),
      1026: "<< /Type /Page /Parent 2 0 R >>",
    };
    tooManyNodes[2] = tooManyNodes[2]
      .replace("/Count 33", "/Count 34")
      .replace("] >>", " 1026 0 R] >>");
    expectFailure(tooManyNodes, "pdf_page_tree_limit");
  });
});
