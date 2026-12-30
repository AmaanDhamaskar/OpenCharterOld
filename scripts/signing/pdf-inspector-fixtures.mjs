// SPDX-License-Identifier: AGPL-3.0-or-later

import { Blob, Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import process from "node:process";
import { inspectorControlSet } from "../../packages/signing/src/pdf/inspector-handoff-fixtures.ts";
import { createPdfInspectorHandoff } from "../../packages/signing/src/pdf/inspector-handoff.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";

const detachedArray = "[null [null (1 0 R) <6e756c6c> /null] << >> false 0]";

function shadowedSource(
  resources,
  shared = [],
  media = "[40000 0 0 20]",
  crop = "[0 0 20.0000001 20]",
) {
  const firstBranch = 5 + shared.length;
  const firstChild = resources.length === 1 ? 3 : firstBranch;
  const leafParent =
    resources.length === 1 ? 2 : firstBranch + resources.length - 2;
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 1 /Kids [${firstChild} 0 R] /MediaBox ${media} /CropBox ${crop} /Resources << ${resources[0]} /XObject << /Hidden 4 0 R >> >> >>`,
    `<< /Type /Page /Parent ${leafParent} 0 R /MediaBox [0 0 20 20] /CropBox [0 0 20 20] /Resources << >> >>`,
    "<< /Length 3 /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1 /Height 1 >>\nstream\n\xff\x00\x80\nendstream",
    ...shared,
  ];
  for (const [offset, entries] of resources.slice(1).entries()) {
    const id = firstBranch + offset;
    const parent = offset === 0 ? 2 : id - 1;
    const child = id === leafParent ? 3 : id + 1;
    bodies.push(
      `<< /Type /Pages /Parent ${parent} 0 R /Count 1 /Kids [${child} 0 R] /Resources << ${entries} >> >>`,
    );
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

function resourceControl(index) {
  const font =
    "<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont /Helvetica >>";
  if (index === "3") {
    // The leaf overrides 26 references to one maximum-size, 4,096-entry array.
    const procSet = `[${"/PDF ".repeat(4_096)}]`;
    return shadowedSource(Array(26).fill("/ProcSet 5 0 R"), [procSet]);
  }
  if (index === "2" || index === "4") {
    // Eight declarations charge T61 for 32,000 aliases. Test both shared font
    // definitions and a shared name dictionary containing direct definitions.
    const definition = index === "2" ? "5 0 R" : font;
    const aliases = Array.from(
      { length: 4_000 },
      (_, name) => `/F${name} ${definition}`,
    );
    const fontMap = `<< ${aliases.join(" ")} >>`;
    return index === "2"
      ? shadowedSource(Array(8).fill(`/Font ${fontMap}`), [font])
      : shadowedSource(Array(8).fill("/Font 5 0 R"), [fontMap]);
  }
  if (index === "5") {
    const box = "[0 0 20 20]";
    return shadowedSource([""], ["null", detachedArray], box, box);
  }
  return shadowedSource([""]);
}

try {
  const [index = "0", ...extra] = process.argv.slice(2);
  if (
    extra.length !== 0 ||
    !["0", "1", "2", "3", "4", "5", "native-set"].includes(index)
  ) {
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
      shadowedSource([""], [], "/Synthetic"),
      shadowedSource([""], [], undefined, "[0 0 (20) 20]"),
    ]) {
      setSecondSource(malformed);
      const denial = await admitPdfSourceSet(projection, review, sources);
      if (denial.success || denial.code !== "invalid_document") {
        throw new Error("invalid_shadowed_box_control");
      }
    }
  }
  if (index === "5") {
    for (const detached of [
      ["6 0 R", detachedArray],
      ["null", "[null [5 0 R]]"],
      ["null", "[null [99 0 R]]"],
    ]) {
      setSecondSource(shadowedSource([""], detached));
      const denial = await admitPdfSourceSet(projection, review, sources);
      if (denial.success || denial.code !== "invalid_document") {
        throw new Error("invalid_detached_reference_control");
      }
    }
  }
  if (ordinal === 1) {
    setSecondSource(resourceControl(index === "native-set" ? "5" : index));
  }
  const admission = await admitPdfSourceSet(projection, review, sources);
  if (!admission.success) {
    throw new Error("invalid_positive_control");
  }
  const handoff = createPdfInspectorHandoff(admission, projection, review);
  if (index === "native-set") {
    for (const [slot, { snapshot }] of sources.entries()) {
      // Record the trusted source expectation independently of the T94 frame.
      const digest = createHash("sha256")
        .update(Buffer.from(await snapshot.arrayBuffer()))
        .digest();
      const frame = await handoff.nextFrame(slot);
      const header = Buffer.alloc(40);
      header.writeUInt32BE(frame.byteLength);
      header.writeUInt32BE(snapshot.size, 4);
      digest.copy(header, 8);
      process.stdout.write(header);
      await new Promise((resolve, reject) => {
        process.stdout.write(frame, (error) =>
          error ? reject(error) : resolve(),
        );
      });
    }
  } else {
    if (ordinal === 1) {
      await handoff.nextFrame(0);
    }
    const frame = await handoff.nextFrame(ordinal);
    process.stdout.write(frame);
  }
} catch {
  process.stderr.write("pdf_inspector_fixture_unavailable\n");
  process.exitCode = 1;
}
