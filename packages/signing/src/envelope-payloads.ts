// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";

const formatVersion = 1;
const domain = "opencharter:envelope-payload";
const KiB = 1024;
export const standardEnteredFieldsLimitBytes = 64 * KiB;
export const standardPdfPayloadLimits = Object.freeze({
  "input-pdf": pdfProcessingLimits.sourceBytesPerDocument,
  "normalized-pdf": pdfProcessingLimits.standardBytesPerArtifact,
  "seal-candidate": pdfProcessingLimits.standardBytesPerArtifact,
  "sealed-pdf": pdfProcessingLimits.standardBytesPerArtifact,
});

const purposeSchema = z.enum([
  "input-pdf",
  "normalized-pdf",
  "seal-candidate",
  "entered-fields",
  "sealed-pdf",
  "certificate",
  "private-metadata",
]);
const payloadCiphers = {
  "input-pdf": createPayloadCipher(
    domain,
    formatVersion,
    standardPdfPayloadLimits["input-pdf"],
  ),
  "normalized-pdf": createPayloadCipher(
    domain,
    formatVersion,
    standardPdfPayloadLimits["normalized-pdf"],
  ),
  "seal-candidate": createPayloadCipher(
    domain,
    formatVersion,
    standardPdfPayloadLimits["seal-candidate"],
  ),
  "entered-fields": createPayloadCipher(
    domain,
    formatVersion,
    standardEnteredFieldsLimitBytes,
  ),
  "sealed-pdf": createPayloadCipher(
    domain,
    formatVersion,
    standardPdfPayloadLimits["sealed-pdf"],
  ),
  certificate: createPayloadCipher(domain, formatVersion, 256 * KiB),
  "private-metadata": createPayloadCipher(domain, formatVersion, 64 * KiB),
} satisfies Record<z.infer<typeof purposeSchema>, unknown>;

const idSchema = z.guid().length(36).toLowerCase();
const contextSchema = z.strictObject({
  mode: z.literal("standard"),
  companyId: idSchema,
  envelopeId: idSchema,
  reviewRevisionId: idSchema,
  resourceId: idSchema,
  purpose: purposeSchema,
  keyVersion: z.int().positive(),
});
const contextFields = Object.keys(contextSchema.shape);
const envelopeSchema = payloadCiphers["input-pdf"].envelopeSchema;
const envelopeFields = Object.keys(envelopeSchema.shape);

export type EnvelopePayloadContext = Readonly<z.input<typeof contextSchema>>;
export type SealedEnvelopePayload = Readonly<z.input<typeof envelopeSchema>>;

function readOwnFields(
  value: unknown,
  fields: readonly string[],
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid envelope payload fields.");
  }

  // Snapshot the expected own data properties without invoking getters.
  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid envelope payload fields.");
      }
      return [field, descriptor.value];
    }),
  );
}

export function readEnvelopePayloadFields(envelope: unknown) {
  return readOwnFields(envelope, envelopeFields);
}

function payloadScope(context: EnvelopePayloadContext) {
  const {
    mode,
    companyId,
    envelopeId,
    reviewRevisionId,
    resourceId,
    purpose,
    keyVersion,
  } = contextSchema.parse(readOwnFields(context, contextFields));
  const scope = [
    domain,
    formatVersion,
    mode,
    keyVersion,
    companyId,
    envelopeId,
    reviewRevisionId,
    resourceId,
    purpose,
  ].join(":");

  return { cipher: payloadCiphers[purpose], aad: Buffer.from(scope, "utf8") };
}

/** Protect bytes under the authorized standard envelope's caller-owned key. */
export function sealEnvelopePayload(
  envelopeKey: Uint8Array,
  context: EnvelopePayloadContext,
  plaintext: Uint8Array,
): SealedEnvelopePayload {
  try {
    const { cipher, aad } = payloadScope(context);
    return cipher.seal(envelopeKey, aad, plaintext);
  } catch {
    throw new Error("Unable to seal envelope payload.");
  }
}

/** Use independently verified context. Clear the returned buffer after use. */
export function openEnvelopePayload(
  envelopeKey: Uint8Array,
  context: EnvelopePayloadContext,
  envelope: unknown,
): Buffer {
  try {
    const { cipher, aad } = payloadScope(context);
    const stored = readEnvelopePayloadFields(envelope);
    return cipher.open(envelopeKey, aad, stored);
  } catch {
    throw new Error("Unable to open envelope payload.");
  }
}
