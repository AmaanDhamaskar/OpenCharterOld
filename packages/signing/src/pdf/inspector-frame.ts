// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { PDF_LAYOUT_MAX_XREF_ENTRIES, type PdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { PdfPageGeometry } from "./page-geometry.ts";
import {
  pdfSourceOperatorLimits,
  type readPdfSourceOperators,
} from "./source-operators.ts";
import { pdfSourceResourceLimits } from "./source-resources.ts";
import { pdfStreamLimits } from "./streams.ts";

const magic = Buffer.from("OCPDFIN\0", "ascii");
const version = 1;
const headerBytes = 20;
const factsPrefixBytes = 48;
const identityBytes = 4;
const streamBytes = 49;
const pageBytes = 112;
const fontBindingBytes = 7;
const imageBindingBytes = 6;

const maxFactsOverhead =
  factsPrefixBytes +
  (PDF_LAYOUT_MAX_XREF_ENTRIES - 1) * identityBytes +
  pdfStreamLimits.streams * streamBytes +
  pdfProcessingLimits.pagesPerDocument * pageBytes +
  pdfSourceOperatorLimits.streams * identityBytes +
  pdfSourceResourceLimits.work * (2 + fontBindingBytes);

const fontCode = { Courier: 1, Helvetica: 2, "Times-Roman": 3 } as const;

type Source = Awaited<ReturnType<typeof readPdfSourceOperators>>;

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest();
}

function byNumber(
  [a]: readonly [number, unknown],
  [b]: readonly [number, unknown],
) {
  return a - b;
}

/** Encode only the privately owned results of a complete source replay. */
export function encodePdfInspectorFrame(
  bytes: Uint8Array,
  layout: PdfLayout,
  pages: readonly PdfPageGeometry[],
  source: Source,
  ordinal: number,
  documentCount: number,
): Buffer | undefined {
  const names = new Set<string>();
  let pageSectionBytes = 0;
  for (const { contentStreamIds, fonts, images } of source.pages) {
    for (const name of fonts.keys()) {
      names.add(name);
    }
    for (const name of images.keys()) {
      names.add(name);
    }
    pageSectionBytes +=
      pageBytes +
      contentStreamIds.length * identityBytes +
      fonts.size * fontBindingBytes +
      images.size * imageBindingBytes;
  }

  const sortedNames = [...names].sort();
  const nameIndices = new Map(sortedNames.map((name, index) => [name, index]));
  function nameIndex(name: string) {
    const index = nameIndices.get(name);
    if (index === undefined) {
      throw new Error("invalid_pdf_inspector_name");
    }
    return index;
  }
  let nameBytes = 0;
  for (const name of sortedNames) {
    nameBytes += name.length;
  }
  const factsLength =
    factsPrefixBytes +
    layout.objects.size * identityBytes +
    sortedNames.length * 2 +
    nameBytes +
    source.streams.size * streamBytes +
    pageSectionBytes;
  // Each distinct decoded name came from a disjoint serialized key. Everything
  // else is bounded by T39/T48/T59/T60 counts charged before frame allocation.
  if (
    bytes.length === 0 ||
    bytes.length > pdfProcessingLimits.sourceBytesPerDocument ||
    nameBytes > bytes.length ||
    factsLength > bytes.length + maxFactsOverhead
  ) {
    return undefined;
  }

  const frame = Buffer.alloc(headerBytes + factsLength + bytes.length);
  let offset = 0;
  function append(chunk: Uint8Array) {
    frame.set(chunk, offset);
    offset += chunk.length;
  }
  function u8(value: number) {
    offset = frame.writeUInt8(value, offset);
  }
  function u16(value: number) {
    offset = frame.writeUInt16BE(value, offset);
  }
  function u32(value: number) {
    offset = frame.writeUInt32BE(value, offset);
  }
  function identity(objectNumber: number) {
    u16(objectNumber);
    u16(0);
  }

  append(magic);
  u16(version);
  u16(0);
  u32(factsLength);
  u32(bytes.length);

  u16(ordinal);
  u16(documentCount);
  append(sha256(bytes));
  identity(layout.root.objectNumber);
  u16(layout.objects.size);
  u16(sortedNames.length);
  u16(source.streams.size);
  u16(pages.length);

  const objects = [...layout.objects].sort(byNumber);
  for (const [id] of objects) {
    identity(id);
  }
  for (const name of sortedNames) {
    u16(name.length);
    // The value reader represents each decoded, nonzero PDF name octet as
    // the equivalent code unit. This includes escaped bytes above ASCII.
    offset += frame.write(name, offset, name.length, "latin1");
  }
  for (const [id, object] of objects) {
    if (!object.stream) {
      continue;
    }
    const decoded = source.streams.get(id);
    const role = source.streamRoles.get(id);
    if (decoded === undefined || role === undefined) {
      return undefined;
    }
    identity(id);
    u8(role === "content" ? 0 : 1);
    u32(object.stream.end - object.stream.start);
    u32(decoded.length);
    u16(role === "content" ? 0 : role.width);
    u16(role === "content" ? 0 : role.height);
    append(sha256(decoded));
  }
  for (const [index, resources] of source.pages.entries()) {
    const { contentStreamIds, fonts, images } = resources;
    const page = pages[index];
    identity(page.objectNumber);
    for (const box of [
      page.boxesInMillionths.media,
      page.boxesInMillionths.crop,
      page.boxesInMillionths.view,
    ]) {
      for (const coordinate of box) {
        offset = frame.writeBigInt64BE(BigInt(coordinate), offset);
      }
    }
    u16(page.rotation);
    u16(page.pixelWidth);
    u16(page.pixelHeight);
    u16(contentStreamIds.length);
    u16(fonts.size);
    u16(images.size);

    for (const id of contentStreamIds) {
      identity(id);
    }
    const fontEntries = [...fonts].map(
      ([name, font]) => [nameIndex(name), font] as const,
    );
    for (const [index, font] of fontEntries.sort(byNumber)) {
      u16(index);
      identity(font.objectNumber);
      u8(fontCode[font.baseFont]);
    }
    const imageEntries = [...images].map(
      ([name, image]) => [nameIndex(name), image] as const,
    );
    for (const [index, image] of imageEntries.sort(byNumber)) {
      u16(index);
      identity(image.objectNumber);
    }
  }
  if (offset !== headerBytes + factsLength) {
    return undefined;
  }
  append(bytes);
  return frame;
}
