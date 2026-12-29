// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";

const { documents, pagesPerDocument, recipients, fields, pageUnits } =
  envelopePlanLimits;
const maxGrants = documents * recipients;
const id = z.guid().length(36).toLowerCase();
const page = z.int().min(1).max(pagesPerDocument);
const position = z.int().min(0).max(pageUnits);
const extent = z.int().min(1).max(pageUnits);
const rectangle = z.strictObject({
  x: position,
  y: position,
  width: extent,
  height: extent,
});
const newField = {
  id,
  kind: z.enum(["signature", "initials", "date", "text", "checkbox"]),
  recipientId: id,
  rect: rectangle,
};
const pageSelection = { documentId: id, page };

const draftSchema = z.strictObject({
  mode: z.enum(["standard", "sealed"]),
  plan: z.strictObject({
    purpose: z.enum(["signing", "secure-send"]),
    documents: z
      .array(z.strictObject({ id, pageCount: page }))
      .min(1)
      .max(documents),
    recipients: z
      .array(z.strictObject({ id, role: z.enum(["signer", "viewer"]) }))
      .min(1)
      .max(recipients),
    routing: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("parallel") }),
      z.strictObject({
        kind: z.literal("serial"),
        recipientIds: z.array(id).min(1).max(recipients),
      }),
    ]),
    fields: z
      .array(z.strictObject({ ...newField, ...pageSelection }))
      .max(fields),
  }),
  reviewedDocuments: z
    .array(
      z.strictObject({
        documentId: id,
        documentVersionId: id,
        privileged: z.boolean(),
      }),
    )
    .min(1)
    .max(documents),
  grants: z
    .array(
      z.strictObject({
        recipientId: id,
        documentId: id,
        documentVersionId: id,
        access: z.enum(["preview-only", "preview-and-download"]),
      }),
    )
    .min(1)
    .max(maxGrants),
});

const commandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("select-page"), ...pageSelection }),
  z.strictObject({ kind: z.literal("select-field"), fieldId: id.nullable() }),
  z.strictObject({ kind: z.literal("add"), field: z.strictObject(newField) }),
  z.strictObject({ kind: z.literal("move"), x: position, y: position }),
  z.strictObject({ kind: z.literal("resize"), rect: rectangle }),
  z.strictObject({ kind: z.literal("reassign"), recipientId: id }),
  z.strictObject({ kind: z.literal("remove") }),
  z.strictObject({ kind: z.literal("undo") }),
]);

const arrayLimits = new Map([
  ["documents", documents],
  ["recipients", recipients],
  ["recipientIds", recipients],
  ["fields", fields],
  ["reviewedDocuments", documents],
  ["grants", maxGrants],
]);

function readOwnValue(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid field editor data.");
  }
  return descriptor.value;
}

// Bound collection sizes before parsing and keep accessors out of the input.
function snapshotData(input: unknown, depth = 0, name = ""): unknown {
  if (typeof input === "string" && input.length > 36) {
    throw new Error("Invalid field editor data.");
  }
  if (input === null || typeof input !== "object") {
    return input;
  }
  if (depth >= 5) {
    throw new Error("Invalid field editor data.");
  }

  const prototype: unknown = Object.getPrototypeOf(input);
  if (Array.isArray(input)) {
    const length: unknown = Object.getOwnPropertyDescriptor(
      input,
      "length",
    )?.value;
    const limit = arrayLimits.get(name);
    if (
      prototype !== Array.prototype ||
      typeof length !== "number" ||
      !Number.isInteger(length) ||
      length < 0 ||
      limit === undefined ||
      length > limit ||
      Reflect.ownKeys(input).length !== length + 1
    ) {
      throw new Error("Invalid field editor data.");
    }
    return Array.from({ length }, (_, index) =>
      snapshotData(readOwnValue(input, String(index)), depth + 1),
    );
  }

  const keys = Reflect.ownKeys(input);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length > 6
  ) {
    throw new Error("Invalid field editor data.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (typeof key !== "string" || key === "__proto__" || key.length > 36) {
        throw new Error("Invalid field editor data.");
      }
      return [key, snapshotData(readOwnValue(input, key), depth + 1, key)];
    }),
  );
}

function parseData<T>(input: unknown, schema: z.ZodType<T>): T | undefined {
  try {
    const parsed = schema.safeParse(snapshotData(input));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export type FieldEditorDraft = z.infer<typeof draftSchema>;
export type FieldEditorCommand = z.infer<typeof commandSchema>;

export function readFieldEditorDraft(input: unknown) {
  return parseData(input, draftSchema);
}

export function readFieldEditorCommand(input: unknown) {
  return parseData(input, commandSchema);
}
