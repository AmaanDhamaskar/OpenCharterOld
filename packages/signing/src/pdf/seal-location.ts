// SPDX-License-Identifier: AGPL-3.0-or-later

import { invalidLayout, readDirectUnsigned } from "./layout-syntax.ts";
import { readPdfLayout, type PdfLayout } from "./layout.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";
import type { PdfValue, PdfValueReader } from "./values.ts";

type Dictionary = Extract<PdfValue, { kind: "dictionary" }>;
type SealDictionaries = {
  catalog: Dictionary;
  form: Dictionary;
  field: Dictionary;
  signature: Dictionary;
};

export type PdfSealLocation = Readonly<{
  catalogObjectNumber: number;
  fieldObjectNumber: number;
  signatureObjectNumber: number;
  signature: Readonly<{ start: number; end: number }>;
  reservation: Readonly<{ start: number; end: number }>;
  byteRange: readonly [0, number, number, number];
}>;

const signatureFilter = "Adobe.PPKLite";
const signatureSubFilter = "ETSI.CAdES.detached";

function resolve(layout: PdfLayout, value: PdfValue | undefined) {
  if (value?.kind !== "reference") {
    return value;
  }
  const target = layout.objects.get(value.objectNumber);
  return target?.stream ? undefined : target?.value;
}

function resolvedDictionary(
  layout: PdfLayout,
  value: PdfValue | undefined,
): Dictionary {
  const resolved = resolve(layout, value);
  if (resolved?.kind !== "dictionary") {
    return invalidLayout();
  }
  return resolved;
}

function entry(dictionary: Dictionary, key: string): PdfValue | undefined {
  const item = dictionary.entries.get(key);
  if (item && item.key.end - item.key.start !== key.length + 1) {
    return invalidLayout();
  }
  return item?.value;
}

function isName(value: PdfValue | undefined, name: string): boolean {
  return value?.kind === "name" && value.name === name;
}

function isDirectName(value: PdfValue | undefined, name: string): boolean {
  return (
    value?.kind === "name" &&
    value.name === name &&
    value.end - value.start === name.length + 1
  );
}

function rejectExtraStructures(
  value: PdfValue,
  layout: PdfLayout,
  roles: SealDictionaries,
): void {
  if (value.kind === "array") {
    for (const item of value.items) {
      rejectExtraStructures(item, layout, roles);
    }
  }
  if (value.kind !== "dictionary") {
    return;
  }

  const { catalog, form, field, signature } = roles;
  const { entries } = value;
  const type = resolve(layout, entries.get("Type")?.value);
  const subtype = resolve(layout, entries.get("Subtype")?.value);
  const filter = resolve(layout, entries.get("Filter")?.value);
  if (
    entries.has("Perms") ||
    entries.has("XFA") ||
    (value !== catalog &&
      (entries.has("AcroForm") || isName(type, "Catalog"))) ||
    (value !== form && entries.has("Fields")) ||
    (value !== field &&
      (entries.has("FT") ||
        isName(subtype, "Widget") ||
        resolve(layout, entries.get("Parent")?.value) === field ||
        resolve(layout, entries.get("P")?.value) === field)) ||
    (value !== signature &&
      (entries.has("ByteRange") ||
        entries.has("SubFilter") ||
        isName(type, "Sig") ||
        isName(type, "DocTimeStamp") ||
        isName(filter, signatureFilter)))
  ) {
    invalidLayout();
  }

  // Walk serialized values exactly once. References were checked by the layout
  // reader, and skipping reference edges avoids following cycles or aliases.
  for (const item of entries.values()) {
    rejectExtraStructures(item.value, layout, roles);
  }
}

/** Resolve the sole seal and its serialized spans before checking the range values. */
export function readPdfSealStructure(layout: PdfLayout) {
  const catalog = resolvedDictionary(layout, layout.root);
  const form = resolvedDictionary(layout, entry(catalog, "AcroForm"));
  const fields = resolve(layout, entry(form, "Fields"));
  if (
    !isDirectName(entry(catalog, "Type"), "Catalog") ||
    fields?.kind !== "array" ||
    fields.items.length !== 1 ||
    fields.items[0].kind !== "reference"
  ) {
    return invalidLayout();
  }

  const fieldRef = fields.items[0];
  const field = resolvedDictionary(layout, fieldRef);
  const subtype = entry(field, "Subtype");
  if (
    !isDirectName(entry(field, "FT"), "Sig") ||
    (subtype !== undefined && !isDirectName(subtype, "Widget")) ||
    field.entries.has("Parent") ||
    field.entries.has("Kids") ||
    field.entries.has("DV")
  ) {
    return invalidLayout();
  }

  const signatureValue = entry(field, "V");
  const signature = resolvedDictionary(layout, signatureValue);
  const contents = entry(signature, "Contents");
  const range = entry(signature, "ByteRange");
  if (
    new Set([catalog, form, field, signature]).size !== 4 ||
    !isDirectName(entry(signature, "Type"), "Sig") ||
    !isDirectName(entry(signature, "Filter"), signatureFilter) ||
    !isDirectName(entry(signature, "SubFilter"), signatureSubFilter) ||
    contents?.kind !== "hex_string" ||
    contents.end - contents.start !== PDF_SEAL_TOKEN_LENGTH ||
    range?.kind !== "array" ||
    range.items.length !== 4
  ) {
    return invalidLayout();
  }

  const roles = { catalog, form, field, signature };
  for (const object of layout.objects.values()) {
    rejectExtraStructures(object.value, layout, roles);
  }

  return {
    catalogObjectNumber: layout.root.objectNumber,
    fieldObjectNumber: fieldRef.objectNumber,
    signatureObjectNumber:
      signatureValue?.kind === "reference"
        ? signatureValue.objectNumber
        : fieldRef.objectNumber,
    signature: { start: signature.start, end: signature.end },
    reservation: { start: contents.start, end: contents.end },
    range,
  };
}

/** Resolve the one seal and its exact file span before reading any covered bytes. */
export function readPdfSealLocation(
  reader: PdfValueReader,
  expectedObjects?: number,
): PdfSealLocation {
  const layout = readPdfLayout(
    reader,
    expectedObjects === undefined ? undefined : expectedObjects + 1,
  );
  if (
    expectedObjects !== undefined &&
    layout.objects.size !== expectedObjects
  ) {
    return invalidLayout();
  }
  const { range, ...location } = readPdfSealStructure(layout);
  const { start, end } = location.reservation;
  const [firstOffset, firstLength, secondOffset, secondLength] =
    range.items.map((value) => readDirectUnsigned(reader, value));
  if (
    firstOffset !== 0 ||
    firstLength !== start ||
    secondOffset !== end ||
    secondLength !== layout.byteLength - end
  ) {
    return invalidLayout();
  }

  return { ...location, byteRange: [0, start, end, secondLength] };
}
