// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

export const envelopePlanLimits = Object.freeze({
  documents: 32,
  pagesPerDocument: 10_000,
  recipients: 64,
  fields: 1_024,
  pageUnits: 10_000,
});

const idSchema = z.guid().length(36).toLowerCase();
const pageSchema = z.int().min(1).max(envelopePlanLimits.pagesPerDocument);
const positionSchema = z.int().min(0).max(envelopePlanLimits.pageUnits);
const extentSchema = z.int().min(1).max(envelopePlanLimits.pageUnits);

const documentSchema = z.strictObject({
  id: idSchema,
  pageCount: pageSchema,
});

const recipientSchema = z.strictObject({
  id: idSchema,
  role: z.enum(["signer", "viewer"]),
});

const routingSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("parallel") }),
  z.strictObject({
    kind: z.literal("serial"),
    recipientIds: z.array(idSchema).min(1).max(envelopePlanLimits.recipients),
  }),
]);

const fieldSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(["signature", "initials", "date", "text", "checkbox"]),
  recipientId: idSchema,
  documentId: idSchema,
  page: pageSchema,
  rect: z.strictObject({
    x: positionSchema,
    y: positionSchema,
    width: extentSchema,
    height: extentSchema,
  }),
});

const envelopePlanSchema = z.strictObject({
  purpose: z.enum(["signing", "secure-send"]),
  documents: z.array(documentSchema).min(1).max(envelopePlanLimits.documents),
  recipients: z
    .array(recipientSchema)
    .min(1)
    .max(envelopePlanLimits.recipients),
  routing: routingSchema,
  fields: z.array(fieldSchema).max(envelopePlanLimits.fields),
});

export type EnvelopePlan = z.infer<typeof envelopePlanSchema>;

type EnvelopePlanResult =
  | { success: true; plan: EnvelopePlan }
  | {
      success: false;
      code:
        | "invalid_shape"
        | "duplicate"
        | "invalid_routing"
        | "invalid_assignment"
        | "invalid_rectangle"
        | "missing_signature";
    };

const arrayLimits: ReadonlyMap<string, number> = new Map([
  ["documents", envelopePlanLimits.documents],
  ["recipients", envelopePlanLimits.recipients],
  ["recipientIds", envelopePlanLimits.recipients],
  ["fields", envelopePlanLimits.fields],
]);

function ownDataProperty(source: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid plan data.");
  }
  return descriptor.value;
}

// Check collection sizes before Zod walks the elements, and validate only
// own enumerable data properties. The deepest record is a field rectangle.
function snapshotPlanData(value: unknown, depth = 0, key = ""): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= 4) {
    throw new Error("Invalid plan data.");
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    const limit = arrayLimits.get(key);
    if (
      prototype !== Array.prototype ||
      limit === undefined ||
      value.length > limit ||
      Reflect.ownKeys(value).length !== value.length + 1
    ) {
      throw new Error("Invalid plan data.");
    }
    return Array.from({ length: value.length }, (_, index) =>
      snapshotPlanData(ownDataProperty(value, String(index)), depth + 1),
    );
  }

  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length > 6
  ) {
    throw new Error("Invalid plan data.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (typeof key !== "string" || key === "__proto__") {
        throw new Error("Invalid plan data.");
      }
      return [
        key,
        snapshotPlanData(ownDataProperty(value, key), depth + 1, key),
      ];
    }),
  );
}

function readPlan(input: unknown): EnvelopePlan | undefined {
  try {
    const parsed = envelopePlanSchema.safeParse(snapshotPlanData(input));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function hasValidRouting(
  plan: EnvelopePlan,
  recipientIds: ReadonlySet<string>,
): boolean {
  if (plan.purpose === "secure-send") {
    return (
      plan.routing.kind === "parallel" &&
      plan.recipients.every(({ role }) => role === "viewer") &&
      plan.fields.length === 0
    );
  }
  if (plan.recipients.some(({ role }) => role !== "signer")) {
    return false;
  }
  if (plan.routing.kind === "parallel") {
    return true;
  }

  const order = plan.routing.recipientIds;
  return (
    order.length === recipientIds.size &&
    new Set(order).size === order.length &&
    order.every((id) => recipientIds.has(id))
  );
}

/** Parse geometry and routing for a draft envelope. */
export function parseEnvelopePlan(input: unknown): EnvelopePlanResult {
  const plan = readPlan(input);
  if (!plan) {
    return { success: false, code: "invalid_shape" };
  }

  const documents = new Map(
    plan.documents.map(({ id, pageCount }) => [id, pageCount]),
  );
  const recipientIds = new Set(plan.recipients.map(({ id }) => id));
  const fieldIds = new Set(plan.fields.map(({ id }) => id));
  if (
    documents.size !== plan.documents.length ||
    recipientIds.size !== plan.recipients.length ||
    fieldIds.size !== plan.fields.length
  ) {
    return { success: false, code: "duplicate" };
  }
  if (!hasValidRouting(plan, recipientIds)) {
    return { success: false, code: "invalid_routing" };
  }
  if (plan.purpose === "secure-send") {
    return { success: true, plan };
  }

  const placements = new Set<string>();
  const signersWithSignature = new Set<string>();
  for (const { kind, documentId, recipientId, page, rect } of plan.fields) {
    const pageCount = documents.get(documentId);
    if (
      pageCount === undefined ||
      page > pageCount ||
      !recipientIds.has(recipientId)
    ) {
      return { success: false, code: "invalid_assignment" };
    }
    const { x, y, width, height } = rect;
    if (
      x + width > envelopePlanLimits.pageUnits ||
      y + height > envelopePlanLimits.pageUnits
    ) {
      return { success: false, code: "invalid_rectangle" };
    }

    const placement = [
      kind,
      documentId,
      recipientId,
      page,
      x,
      y,
      width,
      height,
    ].join(":");
    if (placements.has(placement)) {
      return { success: false, code: "duplicate" };
    }
    placements.add(placement);
    if (kind === "signature") {
      signersWithSignature.add(recipientId);
    }
  }

  if (signersWithSignature.size !== recipientIds.size) {
    return { success: false, code: "missing_signature" };
  }
  return { success: true, plan };
}
