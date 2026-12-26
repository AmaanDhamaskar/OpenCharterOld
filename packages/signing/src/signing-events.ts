// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";

export const SIGNING_EVENT_GENESIS = "0".repeat(64);
const MAX_SEQUENCE = 2_147_483_647;
const MAX_FIELD_LENGTH = 64;

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const idSchema = z.string().length(36).regex(uuidPattern);
const digestSchema = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const sequenceSchema = z.int().min(1).max(MAX_SEQUENCE);
const utcPattern = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const instantSchema = z
  .string()
  .length(24)
  .regex(utcPattern)
  .refine((value) => {
    const milliseconds = Date.parse(value);
    return (
      Number.isFinite(milliseconds) &&
      new Date(milliseconds).toISOString() === value
    );
  });

// The key order and admissible values are part of the v1 wire format.
const eventShape = {
  version: z.literal(1),
  companyId: idSchema,
  envelopeId: idSchema,
  reviewRevisionId: idSchema,
  sequence: sequenceSchema,
  occurredAt: instantSchema,
  type: z.enum([
    "send_authorized",
    "sent",
    "delivery_accepted",
    "delivered",
    "delivery_failed",
    "delivery_unknown",
    "verified",
    "viewed",
    "downloaded",
    "consented",
    "signed",
    "candidate_viewed",
    "candidate_confirmed",
    "seal_authorized",
    "seal_issued",
    "completed",
    "exported",
    "permission_changed",
    "revoked",
    "expired",
    "cancelled",
    "failed",
  ]),
  principalKind: z.enum(["member", "recipient", "service"]),
  principalId: idSchema,
  sourceCommitment: digestSchema,
  evidenceId: idSchema,
  previousDigest: digestSchema,
};

const eventSchema = z.strictObject(eventShape);
export type SigningEvent = z.infer<typeof eventSchema>;

const eventKeys = Object.keys(eventShape) as (keyof SigningEvent)[];
const anchorSchema = z.strictObject({
  companyId: idSchema,
  envelopeId: idSchema,
  head: digestSchema,
  count: sequenceSchema,
});
const anchorKeys = Object.keys(anchorSchema.shape);

function ownData(value: object, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(value, key);
  if (!property?.enumerable || !Object.hasOwn(property, "value")) {
    return undefined;
  }
  return property.value;
}

function snapshotRecord(value: unknown, keys: readonly string[]) {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== keys.length
  ) {
    return undefined;
  }

  const record: Record<string, unknown> = {};
  for (const key of keys) {
    const field = ownData(value, key);
    if (
      typeof field !== "number" &&
      (typeof field !== "string" || field.length > MAX_FIELD_LENGTH)
    ) {
      return undefined;
    }
    record[key] = field;
  }
  return record;
}

function parseEvent(input: unknown): SigningEvent | undefined {
  const parsed = eventSchema.safeParse(snapshotRecord(input, eventKeys));
  return parsed.success ? parsed.data : undefined;
}

function canonicalJson(event: SigningEvent): string {
  const fields = eventKeys.map((key) => [key, event[key]]);
  return JSON.stringify(Object.fromEntries(fields));
}

function hashEvent(event: SigningEvent): string {
  const canonical = canonicalJson(event);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Return the canonical v1 JSON or undefined for invalid input. */
export function canonicalizeSigningEvent(input: unknown): string | undefined {
  const event = parseEvent(input);
  return event && canonicalJson(event);
}

/** The lowercase SHA-256 of canonical event bytes. */
export function digestSigningEvent(input: unknown): string | undefined {
  const event = parseEvent(input);
  return event && hashEvent(event);
}

/** Verify a nonempty evidence prefix against a separately trusted anchor. */
export function verifySigningEventChain(input: unknown, expected: unknown) {
  const anchorData = snapshotRecord(expected, anchorKeys);
  const parsed = anchorSchema.safeParse(anchorData);
  if (!parsed.success || types.isProxy(input) || !Array.isArray(input)) {
    return false;
  }

  const { companyId, envelopeId, head, count } = parsed.data;
  if (
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length !== count ||
    Reflect.ownKeys(input).length !== count + 1
  ) {
    return false;
  }

  let previousDigest = SIGNING_EVENT_GENESIS;
  for (let index = 0; index < count; index += 1) {
    const event = parseEvent(ownData(input, String(index)));
    if (
      !event ||
      event.companyId !== companyId ||
      event.envelopeId !== envelopeId ||
      event.sequence !== index + 1 ||
      event.previousDigest !== previousDigest
    ) {
      return false;
    }
    previousDigest = hashEvent(event);
  }
  return previousDigest === head;
}
