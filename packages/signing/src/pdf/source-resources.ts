// SPDX-License-Identifier: AGPL-3.0-or-later

import { isPdfLayoutForReader, type PdfLayout } from "./layout.ts";
import { checkPdfRenderDimensions, pdfProcessingLimits } from "./limits.ts";
import type { PdfPage } from "./page-tree.ts";
import { readPdfSourceStructure } from "./source-structure.ts";
import { admitPdfStreams, pdfStreamLimits } from "./streams.ts";
import type { PdfValue, PdfValueReader } from "./values.ts";

export const pdfSourceResourceLimits = Object.freeze({
  work: 32_768,
  imagePixels: pdfProcessingLimits.renderPixels,
  pageImagePixels: 2 * pdfProcessingLimits.renderPixels,
  pageContentBytes: pdfStreamLimits.decodedBytes,
});

type ResourceUsage = Record<keyof typeof pdfSourceResourceLimits, number>;
type Options = Parameters<typeof admitPdfStreams>[2] & {
  resourceLimits?: Partial<ResourceUsage>;
};

type Dictionary = Extract<PdfValue, { kind: "dictionary" }>;
type Font = Readonly<{
  baseFont: "Courier" | "Helvetica" | "Times-Roman";
  encoding: "WinAnsiEncoding";
  objectNumber: number;
}>;
type Image = Readonly<{
  objectNumber: number;
  width: number;
  height: number;
  pixels: number;
}>;
type ResourceMaps = Readonly<{
  fonts: ReadonlyMap<string, Font>;
  images: ReadonlyMap<string, Image>;
}>;
type Resources = ResourceMaps & { readonly pixels: number };
type PageResources = ResourceMaps &
  Readonly<{ page: PdfPage; contentStreamIds: readonly number[] }>;

export class PdfSourceResourceError extends Error {
  readonly code: "invalid_pdf_source_resources" | "pdf_source_resource_limit";

  constructor(code: PdfSourceResourceError["code"]) {
    super(code);
    this.name = "PdfSourceResourceError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfSourceResourceError("invalid_pdf_source_resources");
}

function limit(): never {
  throw new PdfSourceResourceError("pdf_source_resource_limit");
}

function entry(value: Dictionary, key: string): PdfValue | undefined {
  return value.entries.get(key)?.value;
}

function dictionary(value: PdfValue): Dictionary {
  return value.kind === "dictionary" ? value : invalid();
}

function name(value: Dictionary, key: string): string | undefined {
  const item = entry(value, key);
  return item?.kind === "name" ? item.name : undefined;
}

function integer(value: Dictionary, key: string): number | undefined {
  const item = entry(value, key);
  return item?.kind === "integer" ? item.value : undefined;
}

function readFont(value: Dictionary, objectNumber: number): Font {
  const baseFont = name(value, "BaseFont");
  if (
    name(value, "Subtype") !== "Type1" ||
    name(value, "Encoding") !== "WinAnsiEncoding" ||
    (baseFont !== "Courier" &&
      baseFont !== "Helvetica" &&
      baseFont !== "Times-Roman")
  ) {
    return invalid();
  }
  return { baseFont, encoding: "WinAnsiEncoding", objectNumber };
}

function readImage(value: Dictionary, objectNumber: number): Image {
  if (
    name(value, "Subtype") !== "Image" ||
    name(value, "ColorSpace") !== "DeviceRGB" ||
    integer(value, "BitsPerComponent") !== 8
  ) {
    return invalid();
  }
  const dimensions = checkPdfRenderDimensions({
    width: integer(value, "Width"),
    height: integer(value, "Height"),
  });
  if (!dimensions.success) {
    return dimensions.code === "processing_limit" ? limit() : invalid();
  }
  const { width, height, pixels } = dimensions;
  if (pixels * 3 > pdfStreamLimits.decodedBytesPerStream) {
    return limit();
  }
  return { objectNumber, width, height, pixels };
}

/** Bind every source stream to a static role and each page to its exact inputs. */
export async function readPdfSourceResources(
  reader: PdfValueReader,
  layout: PdfLayout,
  { resourceLimits, ...streamOptions }: Options = {},
) {
  if (!isPdfLayoutForReader(layout, reader)) {
    return invalid();
  }
  const { pages } = readPdfSourceStructure(layout);
  const usage: ResourceUsage = {
    work: 0,
    imagePixels: 0,
    pageImagePixels: 0,
    pageContentBytes: 0,
  };
  const budget: ResourceUsage = {
    ...pdfSourceResourceLimits,
    ...resourceLimits,
  };
  for (const key of Object.keys(
    pdfSourceResourceLimits,
  ) as (keyof ResourceUsage)[]) {
    const ceiling = budget[key];
    if (
      !Number.isSafeInteger(ceiling) ||
      ceiling < 0 ||
      ceiling > pdfSourceResourceLimits[key]
    ) {
      limit();
    }
  }
  const emptyResources: Resources = {
    fonts: new Map(),
    images: new Map(),
    pixels: 0,
  };
  const roles = new Map<number, Image | "content">();
  const resourceCache = new Map<Dictionary, Resources>();
  const fontCache = new Map<Dictionary, Font>();

  function spend(key: keyof ResourceUsage, units: number): void {
    if (units > budget[key] - usage[key]) {
      limit();
    }
    usage[key] += units;
  }

  function target(value: PdfValue) {
    spend("work", 1);
    if (value.kind !== "reference" || value.generation !== 0) {
      return invalid();
    }
    const object = layout.objects.get(value.objectNumber);
    if (!object || object.value.kind === "reference") {
      return invalid();
    }
    return object;
  }

  function readDictionary(value: PdfValue): Dictionary {
    if (value.kind === "reference") {
      const object = target(value);
      return object.stream ? invalid() : dictionary(object.value);
    }
    spend("work", 1);
    return dictionary(value);
  }

  function fontFor(value: PdfValue): Font {
    const definition = readDictionary(value);
    let font = fontCache.get(definition);
    if (font === undefined) {
      font = readFont(
        definition,
        value.kind === "reference" ? value.objectNumber : 0,
      );
      fontCache.set(definition, font);
    }
    return font;
  }

  function imageFor(value: PdfValue): Image {
    const { objectNumber, stream, value: definition } = target(value);
    const role = roles.get(objectNumber);
    if (!stream || role === "content") {
      return invalid();
    }
    if (role !== undefined) {
      return role;
    }
    const image = readImage(dictionary(definition), objectNumber);
    spend("imagePixels", image.pixels);
    roles.set(objectNumber, image);
    return image;
  }

  function resourcesFor(value: PdfValue | undefined): Resources {
    if (value === undefined) {
      return emptyResources;
    }
    const definition = readDictionary(value);
    const cached = resourceCache.get(definition);
    if (cached !== undefined) {
      return cached;
    }

    const fonts = new Map<string, Font>();
    const fontNames = entry(definition, "Font");
    if (fontNames !== undefined) {
      for (const [key, { value }] of readDictionary(fontNames).entries) {
        fonts.set(key, fontFor(value));
      }
    }
    const images = new Map<string, Image>();
    let pixels = 0;
    const imageNames = entry(definition, "XObject");
    if (imageNames !== undefined) {
      for (const [key, { value }] of readDictionary(imageNames).entries) {
        const image = imageFor(value);
        pixels += image.pixels;
        images.set(key, image);
      }
    }
    const resources = { fonts, images, pixels };
    resourceCache.set(definition, resources);
    return resources;
  }

  function claimContent(objectNumber: number): number {
    const role = roles.get(objectNumber);
    if (role !== undefined && role !== "content") {
      return invalid();
    }
    roles.set(objectNumber, "content");
    return objectNumber;
  }

  function contentsFor(value: PdfValue | undefined): readonly number[] {
    if (value === undefined) {
      return [];
    }
    const object = value.kind === "reference" ? target(value) : undefined;
    if (object?.stream) {
      return [claimContent(object.objectNumber)];
    }
    const array = object?.value ?? value;
    if (array.kind !== "array") {
      return invalid();
    }
    return array.items.map((item) => {
      const stream = target(item);
      return stream.stream ? claimContent(stream.objectNumber) : invalid();
    });
  }

  // Include declarations overridden at every descendant. T49 proved tree
  // membership and the allowed keys, including in resources nobody draws.
  const streamIds: number[] = [];
  for (const { objectNumber, value, stream } of layout.objects.values()) {
    spend("work", 1);
    if (stream !== undefined) {
      streamIds.push(objectNumber);
    } else if (value.kind === "dictionary") {
      const type = name(value, "Type");
      if (type === "Page" || type === "Pages") {
        resourcesFor(entry(value, "Resources"));
      }
    }
  }

  const boundPages: readonly PageResources[] = pages.map((page) => {
    const object = layout.objects.get(page.objectNumber);
    if (object?.value.kind !== "dictionary" || object.stream) {
      return invalid();
    }
    const { fonts, images, pixels } = resourcesFor(page.resources);
    spend("work", 1 + fonts.size + images.size);
    spend("pageImagePixels", pixels);
    return {
      page,
      fonts,
      images,
      contentStreamIds: contentsFor(entry(object.value, "Contents")),
    };
  });
  for (const objectNumber of streamIds) {
    if (!roles.has(objectNumber)) {
      return invalid();
    }
  }

  const admitted = await admitPdfStreams(reader, layout, streamOptions);
  for (const [objectNumber, role] of roles) {
    const bytes = admitted.streams.get(objectNumber);
    if (!bytes || (role !== "content" && bytes.length !== role.pixels * 3)) {
      return invalid();
    }
  }
  for (const { contentStreamIds } of boundPages) {
    for (const objectNumber of contentStreamIds) {
      const bytes = admitted.streams.get(objectNumber);
      if (!bytes) {
        return invalid();
      }
      spend("pageContentBytes", bytes.length);
    }
  }
  return {
    pages: boundPages,
    streams: admitted.streams,
    streamRoles: roles as ReadonlyMap<number, Image | "content">,
    usage: Object.freeze({ ...usage, streams: admitted.usage }),
  };
}
