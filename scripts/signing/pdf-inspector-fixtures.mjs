// SPDX-License-Identifier: AGPL-3.0-or-later

import { Blob, Buffer } from "node:buffer";
import process from "node:process";
import { inspectorControlSet } from "../../packages/signing/src/pdf/inspector-handoff-fixtures.ts";
import { createPdfInspectorHandoff } from "../../packages/signing/src/pdf/inspector-handoff.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";

function shadowedSource(
  mapCount,
  media = "[40000 0 0 20]",
  crop = "[0 0 20.0000001 20]",
) {
  // Every font map is replaced before the leaf. Together the maps consume
  // 32,000 units of T61's 32,768-unit resource budget from font aliases alone.
  let fontAliases = "";
  if (mapCount > 0) {
    const fontReferences = Array.from(
      { length: 4_000 },
      (_, index) => `/F${index} 5 0 R`,
    );
    fontAliases = `/Font << ${fontReferences.join(" ")} >>`;
  }
  const firstBranch = mapCount === 0 ? 3 : 6;
  const leafParent = mapCount === 0 ? 2 : 4 + mapCount;
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 1 /Kids [${firstBranch} 0 R] /MediaBox ${media} /CropBox ${crop} /Resources << ${fontAliases} /XObject << /Hidden 4 0 R >> >> >>`,
    `<< /Type /Page /Parent ${leafParent} 0 R /MediaBox [0 0 20 20] /CropBox [0 0 20 20] /Resources << >> >>`,
    "<< /Length 3 /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1 >>\nstream\n\xff\x00\x80\nendstream",
  ];
  if (mapCount > 0) {
    bodies.push(
      "<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont /Helvetica >>",
    );
    for (let id = firstBranch; id <= leafParent; id += 1) {
      const parent = id === firstBranch ? 2 : id - 1;
      const child = id === leafParent ? 3 : id + 1;
      bodies.push(
        `<< /Type /Pages /Parent ${parent} 0 R /Count 1 /Kids [${child} 0 R] /Resources << ${fontAliases} >> >>`,
      );
    }
  }

  let pdf = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, body] of bodies.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = [
    "xref",
    `0 ${offsets.length}`,
    ...offsets,
    "trailer",
    `<< /Size ${offsets.length} /Root 1 0 R >>`,
    "startxref",
    String(pdf.length),
    "%%EOF",
  ].join("\n");
  return Buffer.from(pdf + xref, "latin1");
}

try {
  const [index = "0", ...extra] = process.argv.slice(2);
  if (extra.length !== 0 || !["0", "1", "2"].includes(index)) {
    throw new Error("invalid_fixture_index");
  }
  const { projection, review, sources } = inspectorControlSet();
  const ordinal = index === "0" ? 0 : 1;

  function setSecondSource(bytes) {
    projection.documents[1].byteLength = bytes.length;
    sources[1].snapshot = new Blob([bytes]);
  }

  if (index === "1") {
    for (const malformed of [
      shadowedSource(0, "/Synthetic"),
      shadowedSource(0, undefined, "[0 0 (20) 20]"),
    ]) {
      setSecondSource(malformed);
      const denial = await admitPdfSourceSet(projection, review, sources);
      if (denial.success || denial.code !== "invalid_document") {
        throw new Error("invalid_shadowed_box_control");
      }
    }
  }
  if (ordinal === 1) {
    setSecondSource(shadowedSource(index === "2" ? 8 : 0));
  }
  const admission = await admitPdfSourceSet(projection, review, sources);
  const handoff = createPdfInspectorHandoff(admission, projection, review);
  if (ordinal === 1) {
    await handoff.nextFrame(0);
  }
  const frame = await handoff.nextFrame(ordinal);
  process.stdout.write(frame);
} catch {
  process.stderr.write("pdf_inspector_fixture_unavailable\n");
  process.exitCode = 1;
}
