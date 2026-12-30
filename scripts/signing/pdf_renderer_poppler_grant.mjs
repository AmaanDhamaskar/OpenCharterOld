// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import process from "node:process";

const specs = [
  [
    { box: [1.125, 2.125, 1.5, 2.5], rotate: 0, tiny: true, object: 3 },
    { box: [4.25, 0.25, 12, 7.125], rotate: 90, object: 4 },
    { box: [1.125, 2.125, 7.875, 8.375], rotate: 0, object: 5 },
  ],
  [
    { box: [1, -1, 5, 3], rotate: 270, object: 3 },
    { box: [-4.25, -2.125, 7.625, 3.25], rotate: 180, object: 4 },
  ],
];

function stream(page) {
  const [left, bottom, right, top] = page.box;
  const side = 1;
  const inset = 0.5;
  const commands = page.tiny
    ? [`0 0 0 rg ${left} ${bottom} 0.375 0.375 re f`]
    : [
        `1 0 0 rg ${left + inset} ${bottom + inset} ${side} ${side} re f`,
        `0 1 0 rg ${right - inset - side} ${bottom + inset} ${side} ${side} re f`,
        `0 0 1 rg ${left + inset} ${top - inset - side} ${side} ${side} re f`,
        `1 0 1 rg ${right - inset - side} ${top - inset - side} ${side} ${side} re f`,
        `0 0 0 rg ${right} ${bottom} 0.5 ${top - bottom} re f`,
        `0 0 0 rg ${left} ${top} ${right - left} 0.5 re f`,
        `0 0 0 rg ${left - inset} ${bottom} 0.5 ${top - bottom} re f`,
        `0 0 0 rg ${left} ${bottom - inset} ${right - left} 0.5 re f`,
      ];
  const operations = ["q", ...commands, "Q", ""].join("\n");
  return `<< /Length ${operations.length} >>\nstream\n${operations}\nendstream`;
}

function fixturePdf(pages, slot) {
  const media = slot === 0 ? "-.000001 0 14 10" : "-6 -3 18 22";
  const order = slot === 0 ? "4 0 R 5 0 R 3 0 R" : "4 0 R 3 0 R";
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${order}] /Count ${pages.length} /MediaBox [${media}] /Resources << >> >>`,
    ...pages.map(
      ({ box, rotate, object }) =>
        `<< /Type /Page /Parent 2 0 R /CropBox [${box.join(" ")}] /Rotate ${rotate} /Contents ${object + pages.length} 0 R >>`,
    ),
    ...pages.map(stream),
  ];
  let text = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, body] of bodies.entries()) {
    offsets.push(String(text.length).padStart(10, "0") + " 00000 n ");
    text += index + 1 + " 0 obj\n" + body + "\nendobj\n";
  }
  return (
    text +
    [
      "xref",
      "0 " + offsets.length,
      ...offsets,
      "trailer",
      "<< /Size " + offsets.length + " /Root 1 0 R >>",
      "startxref",
      String(text.length),
      "%%EOF",
    ].join("\n")
  );
}

export const grantFixtures = specs.map((pages, slot) =>
  Buffer.from(fixturePdf(pages, slot), "latin1"),
);
export const grantPageCounts = specs.map((pages) => pages.length);

const magic = Buffer.from("OCPDRAW\x01", "latin1");
const settings = Buffer.from("144;crop;top-down;rgb8;white;no-aa;no-annot");

export function readGrantContext(encoded) {
  const context = Buffer.from(encoded, "hex");
  assert.equal(context.toString("hex"), encoded);
  assert.equal(context.length, 80 + settings.length);
  assert(context.subarray(0, 8).equals(magic));
  assert(context.subarray(80).equals(settings));
  return {
    bytes: context,
    deadline: context.readBigUInt64BE(40),
    profile: context.subarray(48, 80).toString("hex"),
  };
}

export function active(context) {
  return process.hrtime.bigint() / 1_000_000n < context.deadline;
}

// Serialize the full T186 result, including original binary64 words. The
// caller independently requires exact equality with the input frame.
export function approvedFrame(accepted, length) {
  const frame = Buffer.alloc(length);
  frame.write("OCPFACT\0");
  frame.writeUInt16BE(1, 8);
  frame.write(accepted.profileSha256, 10, 32, "hex");
  frame.writeUInt8(accepted.documents.length, 42);
  let offset = 43;
  for (const doc of accepted.documents) {
    frame.writeUInt8(doc.slot, offset);
    frame.writeUInt32BE(doc.sourceByteLength, offset + 1);
    frame.write(doc.sourceSha256, offset + 5, 32, "hex");
    frame.writeUInt16BE(doc.pages.length, offset + 37);
    offset += 39;
    for (const page of doc.pages) {
      const { slice } = page;
      for (const number of [
        page.ordinal,
        page.objectNumber,
        page.generation,
        page.rotation,
      ]) {
        offset = frame.writeUInt16BE(number, offset);
      }
      for (const word of [
        ...page.mediaBits,
        ...page.cropBits,
        ...page.windowBits,
        ...page.clipBits,
        ...page.matrixBits,
        page.splashWidthBits,
        page.splashHeightBits,
      ]) {
        offset = frame.writeBigUInt64BE(word, offset);
      }
      for (const number of [slice.x, slice.y, slice.width, slice.height]) {
        offset = frame.writeUInt32BE(number, offset);
      }
      offset = frame.writeUInt16BE(page.pixelWidth, offset);
      offset = frame.writeUInt16BE(page.pixelHeight, offset);
      offset = frame.writeUInt8(page.flags, offset);
    }
  }
  assert.equal(offset, frame.length);
  return frame;
}
