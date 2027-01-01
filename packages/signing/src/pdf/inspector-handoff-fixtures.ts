// SPDX-License-Identifier: AGPL-3.0-or-later

import { deflateSync } from "node:zlib";
import { checkDocumentGrants } from "../document-grants.ts";

function stream(payload: Buffer, entries = "") {
  return (
    `<< /Length ${payload.length} ${entries} >>\nstream\n` +
    payload.toString("latin1") +
    "\nendstream"
  );
}

function syntheticPdf(bodies: string[], info = "") {
  let pdf = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  // Serialized order differs from object number order and page-tree order.
  for (let index = bodies.length - 1; index >= 0; index -= 1) {
    const id = index + 1;
    offsets[id] = String(pdf.length).padStart(10, "0") + " 00000 n ";
    pdf += `${id} 0 obj\n${bodies[index]}\nendobj\n`;
  }
  const xrefStart = pdf.length;
  pdf += [
    "xref",
    "0 " + offsets.length,
    ...offsets,
    "trailer",
    `<< /Size ${offsets.length} /Root 1 0 R ${info} >>`,
    "startxref",
    String(xrefStart),
    "%%EOF",
  ].join("\n");
  return Buffer.from(pdf, "latin1");
}

function fixtureId(index: number) {
  return `ad940000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

const imageEntries =
  "/Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1";
const fontEntries = "/Subtype /Type1 /Encoding /WinAnsiEncoding";

export function inspectorControlSet({
  mode = "standard",
  text = "Synthetic",
  lastInvalid = false,
  documentIdentity = fixtureId,
}: {
  mode?: "standard" | "sealed";
  text?: string;
  lastInvalid?: boolean;
  documentIdentity?: (index: number) => string;
} = {}) {
  const textContent = Buffer.from(`BT /F1 12 Tf (${text}) Tj ET\n`);
  const sharedImage = Buffer.from([0xff, 0x00, 0x80]);
  const drawing = Buffer.from("q 1 0 0 1 0 0 cm /Im Do Q\n");
  const compressed = deflateSync(textContent);

  const bytes = [
    syntheticPdf(
      [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 2 /Kids [8 0 R 3 0 R] /MediaBox [-.000001 -5 400 300] /Resources 9 0 R >>",
        "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
        `<< ${fontEntries} /BaseFont /Helvetica >>`,
        stream(sharedImage, imageEntries),
        stream(compressed, "/Filter /FlateDecode"),
        stream(drawing),
        "<< /Type /Page /Parent 2 0 R /CropBox [-1 10.000001 300.5 260] /Rotate -270 /Contents [7 0 R 6 0 R 7 0 R] >>",
        `<< /Font << /F1 4 0 R /#FF << ${fontEntries} /BaseFont /Courier >> >> /XObject << /Im 5 0 R /Alias 5 0 R >> >>`,
        "<< /Producer (Synthetic) >>",
      ],
      "/Info 10 0 R",
    ),
    syntheticPdf([
      `<< /Type /Catalog /Pages 2 0 R ${lastInvalid ? "/OpenAction 3 0 R" : ""} >>`,
      "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 20 20] /Resources << /XObject << /Hidden 4 0 R >> >> >>",
      "<< /Type /Page /Parent 2 0 R /Resources << >> >>",
      stream(sharedImage, imageEntries),
    ]),
  ];
  const documents = bytes.map((source, index) => ({
    documentId: documentIdentity(index),
    documentVersionId: documentIdentity(index + 10),
    byteLength: source.length,
    pageCount: index === 0 ? 2 : 1,
  }));
  const recipientId = fixtureId(20);
  const review = checkDocumentGrants({
    mode,
    plan: {
      purpose: mode === "sealed" ? "signing" : "secure-send",
      routing: { kind: "parallel" },
      documents: documents.map(({ documentId, pageCount }) => ({
        id: documentId,
        pageCount,
      })),
      recipients: [
        { id: recipientId, role: mode === "sealed" ? "signer" : "viewer" },
      ],
      fields:
        mode === "sealed"
          ? [
              {
                id: fixtureId(21),
                kind: "signature",
                recipientId,
                documentId: documents[0].documentId,
                page: 1,
                rect: { x: 0, y: 0, width: 20, height: 20 },
              },
            ]
          : [],
    },
    reviewedDocuments: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      privileged: false,
    })),
    grants: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      recipientId,
      access: "preview-and-download",
    })),
  });
  if (!review.success) {
    throw new Error("invalid_synthetic_review");
  }
  const projection = { mode, stage: "input", documents };
  const sources = documents.map(({ documentId, documentVersionId }, index) => ({
    documentId,
    documentVersionId,
    snapshot: new Blob([bytes[index]]),
  }));
  return {
    bytes,
    projection,
    review: review.review,
    sources,
    decoded: { textContent, sharedImage, drawing },
    compressedLength: compressed.length,
  };
}
