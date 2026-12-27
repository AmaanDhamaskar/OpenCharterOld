// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";

const envelopeKeyBytes = 32;
const formatVersion = 1;
const domain = "opencharter:envelope-key";
const payloadCipher = createPayloadCipher(
  domain,
  formatVersion,
  envelopeKeyBytes,
);
// Internal structural validation for the T04 wrap without opening it.
export const wrappedEnvelopeKeySchema = payloadCipher.envelopeSchema;

const encodedKeyLength = Math.ceil((envelopeKeyBytes * 4) / 3);

const idSchema = z.guid().length(36).toLowerCase();
const contextSchema = z.strictObject({
  mode: z.literal("standard"),
  companyId: idSchema,
  envelopeId: idSchema,
  keyVersion: z.int().positive(),
});
const contextFields = Object.keys(contextSchema.shape);
const envelopeFields = Object.keys(payloadCipher.envelopeSchema.shape);

export type EnvelopeKeyContext = Readonly<z.input<typeof contextSchema>>;
export type WrappedEnvelopeKey = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;

function readOwnFields(
  value: unknown,
  fields: readonly string[],
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid envelope key fields.");
  }

  // Snapshot the expected own data properties without invoking getters.
  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid envelope key fields.");
      }
      return [field, descriptor.value];
    }),
  );
}

function associatedData(context: EnvelopeKeyContext): Buffer {
  const { mode, companyId, envelopeId, keyVersion } = contextSchema.parse(
    readOwnFields(context, contextFields),
  );
  return Buffer.from(
    `${domain}:${formatVersion}:${mode}:${companyId}:${envelopeId}:${keyVersion}`,
    "utf8",
  );
}

/** Generate a fresh caller-owned key. Clear it with fill(0) after use. */
export function generateWrappedEnvelopeKey(
  companyKey: Uint8Array,
  context: EnvelopeKeyContext,
): { envelopeKey: Buffer; wrappedKey: WrappedEnvelopeKey } {
  let envelopeKey: Buffer | undefined;
  try {
    const aad = associatedData(context);
    envelopeKey = randomBytes(envelopeKeyBytes);
    const wrappedKey = payloadCipher.seal(companyKey, aad, envelopeKey);
    return { envelopeKey, wrappedKey };
  } catch {
    envelopeKey?.fill(0);
    throw new Error("Unable to generate wrapped envelope key.");
  }
}

/** Use independently verified context and clear the returned key with fill(0) after use. */
export function unwrapEnvelopeKey(
  companyKey: Uint8Array,
  context: EnvelopeKeyContext,
  wrappedKey: unknown,
): Buffer {
  try {
    const aad = associatedData(context);
    const envelope = readOwnFields(wrappedKey, envelopeFields);
    if (
      typeof envelope.ciphertext !== "string" ||
      envelope.ciphertext.length !== encodedKeyLength
    ) {
      throw new Error("Invalid wrapped envelope key length.");
    }
    return payloadCipher.open(companyKey, aad, envelope);
  } catch {
    throw new Error("Unable to unwrap envelope key.");
  }
}
