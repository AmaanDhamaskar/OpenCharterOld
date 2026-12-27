// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PdfLayout } from "./layout.ts";
import { PdfPageTreeError, readPdfPages, type PdfPage } from "./page-tree.ts";
import type { PdfValue } from "./values.ts";

const maxVisits = 32_768;

type Role =
  | "catalog"
  | "page_tree"
  | "page"
  | "info"
  | "resources"
  | "font_names"
  | "image_names"
  | "font"
  | "xobject"
  | "contents"
  | "content_stream"
  | "decode_params"
  | "box"
  | "integer"
  | "name"
  | "subtype"
  | "string"
  | "trapped"
  | "proc_set"
  | "layout_checked";

const inherited = {
  MediaBox: "box",
  CropBox: "box",
  Rotate: "integer",
  Resources: "resources",
} as const;

const streamKeys = {
  Length: "layout_checked",
  Filter: "layout_checked",
  DecodeParms: "decode_params",
} as const;

const profiles: Partial<Record<Role, Readonly<Record<string, Role>>>> = {
  catalog: { Type: "layout_checked", Pages: "layout_checked" },
  page_tree: {
    ...inherited,
    Type: "layout_checked",
    Parent: "layout_checked",
    Count: "layout_checked",
    Kids: "layout_checked",
  },
  page: {
    ...inherited,
    Type: "layout_checked",
    Parent: "layout_checked",
    UserUnit: "layout_checked",
    Contents: "contents",
  },
  info: {
    Title: "string",
    Author: "string",
    Subject: "string",
    Keywords: "string",
    Creator: "string",
    Producer: "string",
    CreationDate: "string",
    ModDate: "string",
    Trapped: "trapped",
  },
  resources: {
    Font: "font_names",
    XObject: "image_names",
    ProcSet: "proc_set",
  },
  font: {
    Type: "name",
    Subtype: "subtype",
    BaseFont: "name",
    Encoding: "name",
  },
  xobject: {
    ...streamKeys,
    Type: "name",
    Subtype: "subtype",
    Width: "integer",
    Height: "integer",
    BitsPerComponent: "integer",
    ColorSpace: "name",
  },
  content_stream: streamKeys,
  decode_params: {
    Predictor: "integer",
    Colors: "integer",
    BitsPerComponent: "integer",
    Columns: "integer",
    EarlyChange: "integer",
  },
};

const procSets = new Set(["PDF", "Text", "ImageB", "ImageC", "ImageI"]);
const trappedValues = new Set(["True", "False", "Unknown"]);
// A resource slot cannot repurpose a declared interactive or executable object.
const activeSubtypes = new Set([
  "3D",
  "FileAttachment",
  "Form",
  "JavaScript",
  "Link",
  "Movie",
  "PS",
  "RichMedia",
  "Screen",
  "Sound",
  "Type3",
  "Widget",
]);

export class PdfSourceStructureError extends Error {
  readonly code: "invalid_pdf_source_structure" | "pdf_source_structure_limit";

  constructor(code: PdfSourceStructureError["code"]) {
    super(code);
    this.name = "PdfSourceStructureError";
    this.code = code;
  }
}

function invalid(): never {
  throw new PdfSourceStructureError("invalid_pdf_source_structure");
}

function limit(): never {
  throw new PdfSourceStructureError("pdf_source_structure_limit");
}

function readSourcePages(layout: PdfLayout): readonly PdfPage[] {
  try {
    return readPdfPages(layout);
  } catch (error) {
    if (error instanceof PdfPageTreeError) {
      if (error.code === "pdf_page_tree_limit") {
        limit();
      }
      invalid();
    }
    throw error;
  }
}

/** Check the structure of one unsigned source in its validated T39 layout. */
export function readPdfSourceStructure(layout: PdfLayout): {
  readonly pages: readonly PdfPage[];
} {
  const pages = readSourcePages(layout);
  const roles = new Map<number, Role>();
  let visits = maxVisits;

  function spend(): void {
    if (visits === 0) {
      limit();
    }
    visits -= 1;
  }

  function claim(objectNumber: number, role: Role): void {
    const object = layout.objects.get(objectNumber);
    if (!object || object.value.kind === "reference") {
      return invalid();
    }
    const stream = object.stream !== undefined;
    const expected = role === "contents" && stream ? "content_stream" : role;
    const previous = roles.get(objectNumber);
    if (previous !== undefined) {
      if (previous !== expected) {
        invalid();
      }
      return;
    }
    roles.set(objectNumber, expected);
    visit(object.value, expected, stream);
  }

  function check(value: PdfValue, role: Role): void {
    // T39 and T47 already validated trailer, tree links and stream syntax.
    if (role === "layout_checked") {
      spend();
    } else if (value.kind === "reference") {
      spend();
      if (value.generation !== 0) {
        invalid();
      }
      claim(value.objectNumber, role);
    } else {
      visit(value, role, false);
    }
  }

  function visit(value: PdfValue, role: Role, stream: boolean): void {
    spend();
    if (stream !== (role === "content_stream" || role === "xobject")) {
      invalid();
    }

    const profile = profiles[role];
    if (profile || role === "font_names" || role === "image_names") {
      if (role === "decode_params" && value.kind === "null") {
        return;
      }
      if (value.kind !== "dictionary") {
        return invalid();
      }
      const type = value.entries.get("Type")?.value;
      if (type !== undefined && (role === "font" || role === "xobject")) {
        const expected = role === "font" ? "Font" : "XObject";
        if (type.kind !== "name" || type.name !== expected) {
          invalid();
        }
      }
      for (const [key, entry] of value.entries) {
        if (profile) {
          if (!Object.hasOwn(profile, key)) {
            invalid();
          }
          check(entry.value, profile[key]);
        } else {
          check(entry.value, role === "font_names" ? "font" : "xobject");
        }
      }
      return;
    }

    switch (role) {
      case "contents":
        if (value.kind !== "array") {
          return invalid();
        }
        for (const item of value.items) {
          check(item, "content_stream");
        }
        return;
      case "box":
        if (value.kind !== "array" || value.items.length !== 4) {
          return invalid();
        }
        for (const item of value.items) {
          spend();
          if (item.kind !== "integer" && item.kind !== "real") {
            invalid();
          }
        }
        return;
      case "proc_set":
        if (value.kind !== "array") {
          return invalid();
        }
        for (const item of value.items) {
          spend();
          if (item.kind !== "name" || !procSets.has(item.name)) {
            invalid();
          }
        }
        return;
      case "integer":
        if (value.kind === "integer") {
          return;
        }
        break;
      case "name":
        if (value.kind === "name") {
          return;
        }
        break;
      case "subtype":
        if (value.kind === "name" && !activeSubtypes.has(value.name)) {
          return;
        }
        break;
      case "string":
        if (value.kind === "literal_string" || value.kind === "hex_string") {
          return;
        }
        break;
      case "trapped":
        if (value.kind === "name" && trappedValues.has(value.name)) {
          return;
        }
        break;
    }
    invalid();
  }

  function checkDetached(value: PdfValue): void {
    spend();
    if (value.kind === "array") {
      for (const item of value.items) {
        checkDetached(item);
      }
    } else if (
      value.kind === "reference" ||
      (value.kind === "dictionary" && value.entries.size !== 0)
    ) {
      invalid();
    }
  }

  check(layout.root, "catalog");
  const info = layout.trailer.entries.get("Info")?.value;
  if (info) {
    check(info, "info");
  }
  for (const { objectNumber, value } of layout.objects.values()) {
    if (value.kind !== "dictionary") {
      continue;
    }
    const type = value.entries.get("Type")?.value;
    if (type?.kind === "name" && type.name === "Pages") {
      claim(objectNumber, "page_tree");
    } else if (type?.kind === "name" && type.name === "Page") {
      claim(objectNumber, "page");
    }
  }
  for (const { objectNumber, value, stream } of layout.objects.values()) {
    if (roles.has(objectNumber)) {
      continue;
    }
    if (stream && value.kind === "dictionary") {
      // Stream accounting will decide whether this unclaimed stream has a use.
      const role = value.entries.has("Subtype") ? "xobject" : "content_stream";
      claim(objectNumber, role);
    } else {
      checkDetached(value);
    }
  }
  return { pages };
}
