// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { PdfValue } from "./values.ts";

const maxDepth = 32;
const maxNodes = 1_024;
const maxPages = pdfProcessingLimits.pagesPerDocument;
const inheritable = ["MediaBox", "CropBox", "Rotate", "Resources"] as const;

type Dictionary = Extract<PdfValue, { kind: "dictionary" }>;
type Inherited = Partial<Record<(typeof inheritable)[number], PdfValue>>;

export type PdfPage = Readonly<{
  objectNumber: number;
  generation: 0;
  mediaBox: PdfValue;
  cropBox?: PdfValue;
  rotate?: PdfValue;
  resources?: PdfValue;
}>;

export class PdfPageTreeError extends Error {
  readonly code: "invalid_pdf_page_tree" | "pdf_page_tree_limit";

  constructor(code: PdfPageTreeError["code"]) {
    super(code);
    this.name = "PdfPageTreeError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfPageTreeError("invalid_pdf_page_tree");
}

function limit(): never {
  throw new PdfPageTreeError("pdf_page_tree_limit");
}

function referenceNumber(value: PdfValue | undefined): number {
  if (value?.kind !== "reference" || value.generation !== 0) {
    return invalid();
  }
  return value.objectNumber;
}

function dictionaryAt(layout: PdfLayout, objectNumber: number): Dictionary {
  const object = layout.objects.get(objectNumber);
  if (
    !object ||
    object.objectNumber !== objectNumber ||
    object.stream ||
    object.value.kind !== "dictionary"
  ) {
    return invalid();
  }
  return object.value;
}

function dictionaryType(dictionary: Dictionary): string | undefined {
  const type = dictionary.entries.get("Type")?.value;
  return type?.kind === "name" ? type.name : undefined;
}

function selectInherited(
  layout: PdfLayout,
  dictionary: Dictionary,
  inherited: Inherited,
): Inherited {
  const selected = { ...inherited };
  for (const key of inheritable) {
    const value = dictionary.entries.get(key)?.value;
    if (value === undefined) {
      continue;
    }
    const target =
      value.kind === "reference"
        ? layout.objects.get(value.objectNumber)?.value
        : value;
    if (!target || target.kind === "null" || target.kind === "reference") {
      return invalid();
    }
    selected[key] = value;
  }
  return selected;
}

function rejectExtraPageNodes(value: PdfValue, inTree = false): void {
  if (value.kind === "dictionary") {
    const type = dictionaryType(value);
    if (!inTree && (type === "Page" || type === "Pages")) {
      invalid();
    }
    // Scan only serialized values. T38 bounds their number and nesting.
    for (const entry of value.entries.values()) {
      rejectExtraPageNodes(entry.value);
    }
  } else if (value.kind === "array") {
    for (const item of value.items) {
      rejectExtraPageNodes(item);
    }
  }
}

/** Resolve the exact Kids order and effective values of a validated T39 layout. */
export function readPdfPages(layout: PdfLayout): readonly PdfPage[] {
  const catalog = dictionaryAt(layout, referenceNumber(layout.root));
  const root = referenceNumber(catalog.entries.get("Pages")?.value);
  const pages: PdfPage[] = [];
  const visited = new Set<number>();

  function visit(
    objectNumber: number,
    parent: number | undefined,
    inherited: Inherited,
    depth: number,
  ): void {
    if (visited.has(objectNumber)) {
      invalid();
    }
    if (visited.size >= maxNodes || depth > maxDepth) {
      limit();
    }
    visited.add(objectNumber);
    const dictionary = dictionaryAt(layout, objectNumber);
    const { entries } = dictionary;
    const type = dictionaryType(dictionary);
    if (
      (type !== "Page" && type !== "Pages") ||
      (parent === undefined
        ? type !== "Pages" || entries.has("Parent")
        : referenceNumber(entries.get("Parent")?.value) !== parent)
    ) {
      invalid();
    }

    const kids = entries.get("Kids")?.value;
    const count = entries.get("Count")?.value;
    const userUnit = entries.get("UserUnit")?.value;
    const effective = selectInherited(layout, dictionary, inherited);
    if (type === "Page") {
      if (
        kids !== undefined ||
        count !== undefined ||
        effective.MediaBox === undefined ||
        (userUnit !== undefined &&
          (userUnit.kind !== "integer" || userUnit.value !== 1))
      ) {
        return invalid();
      }
      if (pages.length >= maxPages) {
        return limit();
      }
      pages.push({
        objectNumber,
        generation: 0,
        mediaBox: effective.MediaBox,
        cropBox: effective.CropBox,
        rotate: effective.Rotate,
        resources: effective.Resources,
      });
      return;
    }

    if (
      userUnit !== undefined ||
      kids?.kind !== "array" ||
      kids.items.length === 0 ||
      count?.kind !== "integer" ||
      count.value <= 0 ||
      kids.items.length > count.value
    ) {
      return invalid();
    }
    const before = pages.length;
    if (
      depth === maxDepth ||
      kids.items.length > maxNodes - visited.size ||
      count.value > maxPages - before
    ) {
      return limit();
    }

    for (const kid of kids.items) {
      visit(referenceNumber(kid), objectNumber, effective, depth + 1);
    }
    if (pages.length - before !== count.value) {
      invalid();
    }
  }

  visit(root, undefined, {}, 1);
  for (const { objectNumber, value } of layout.objects.values()) {
    if (value.kind === "reference" && visited.has(value.objectNumber)) {
      return invalid();
    }
    rejectExtraPageNodes(value, visited.has(objectNumber));
  }
  return pages;
}
