// SPDX-License-Identifier: AGPL-3.0-or-later

import { Blob, Buffer } from "node:buffer";
import process from "node:process";
import { checkDocumentGrants } from "../../packages/signing/src/document-grants.ts";
import { createPdfInspectorHandoff } from "../../packages/signing/src/pdf/inspector-handoff.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";

function stream(payload, entries = "") {
  return `<< /Length ${payload.length} ${entries} >>\nstream\n${payload}\nendstream`;
}

function controlPdf() {
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont /Helvetica >>",
    stream(
      "\xff\x00\x00\x00\xff\x00\x00\x00\xff\xff\xff\xff",
      "/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 2 /Height 2",
    ),
    stream(
      "\xff\x00\x80",
      "/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1",
    ),
    stream("BT /F 6 Tf 1 0 0 1 5 97 Tm (H) Tj ET\n"),
    stream("q 20 0 0 12 2 0 cm /I Do Q\n"),
    stream("q 8 0 0 4 4.25 3.125 cm /I Do Q\nq 1 0 0 2 1 4 cm /M Do Q\n"),
  ];
  const marks =
    "/Resources << /XObject << /I 4 0 R /M 5 0 R >> >> /Contents 8 0 R";
  const crop = "/MediaBox [-5 -3 30 25] /CropBox [3.25 2.125 15.625 9.5]";
  const pages = [
    "/MediaBox [0 0 28 144] /Resources << /Font << /F 3 0 R >> >> /Contents 6 0 R",
    "/MediaBox [0 0 22 12] /CropBox [2 0 22 12] /Rotate 90 /Resources << /XObject << /I 4 0 R >> >> /Contents 7 0 R",
    "/MediaBox [0 0 5 6] /Resources << >>",
    ...[0, 90, 180, 270].map(
      (rotation) => `${crop} /Rotate ${rotation} ${marks}`,
    ),
    // A Poppler crop expansion would keep the same rounded surface dimensions.
    "/MediaBox [0 0 20 20] /CropBox [-.5 2 19.75 18] /Resources << >>",
  ];
  const kids = [];
  for (const page of pages.toReversed()) {
    bodies.push(`<< /Type /Page /Parent 2 0 R ${page} >>`);
    kids.unshift(`${bodies.length} 0 R`);
  }
  bodies[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] >>`;

  let source = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, body] of bodies.entries()) {
    offsets.push(String(source.length).padStart(10, "0") + " 00000 n ");
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = [
    "xref",
    `0 ${offsets.length}`,
    ...offsets,
    "trailer",
    `<< /Size ${offsets.length} /Root 1 0 R >>`,
    "startxref",
    String(source.length),
    "%%EOF",
  ].join("\n");
  return {
    bytes: Buffer.from(source + xref, "latin1"),
    pageCount: pages.length,
  };
}

try {
  const { bytes, pageCount } = controlPdf();
  const documentId = "ad760000-0000-4000-8000-000000000001";
  const documentVersionId = "ad760000-0000-4000-8000-000000000002";
  const recipientId = "ad760000-0000-4000-8000-000000000003";
  const review = checkDocumentGrants({
    mode: "standard",
    plan: {
      purpose: "secure-send",
      routing: { kind: "parallel" },
      documents: [{ id: documentId, pageCount }],
      recipients: [{ id: recipientId, role: "viewer" }],
      fields: [],
    },
    reviewedDocuments: [{ documentId, documentVersionId, privileged: false }],
    grants: [
      {
        documentId,
        documentVersionId,
        recipientId,
        access: "preview-and-download",
      },
    ],
  });
  if (!review.success) {
    throw new Error("invalid_synthetic_review");
  }

  const projection = {
    mode: "standard",
    stage: "input",
    documents: [
      { documentId, documentVersionId, pageCount, byteLength: bytes.length },
    ],
  };
  const sources = [
    { documentId, documentVersionId, snapshot: new Blob([bytes]) },
  ];
  const admission = await admitPdfSourceSet(projection, review.review, sources);
  if (!admission.success) {
    throw new Error("invalid_synthetic_source");
  }
  const handoff = createPdfInspectorHandoff(
    admission,
    projection,
    review.review,
  );
  process.stdout.write(await handoff.nextFrame(0));
} catch {
  process.stderr.write("pdf_renderer_fixture_unavailable\n");
  process.exitCode = 1;
}
