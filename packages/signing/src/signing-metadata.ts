// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isIP } from "node:net";
import { types } from "node:util";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";

const domain = "opencharter:signing-metadata";
const formatVersion = 1;
const maxPayloadBytes = 384;
const payloadCipher = createPayloadCipher(
  domain,
  formatVersion,
  maxPayloadBytes,
);

const idSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const contextSchema = z.strictObject({
  companyId: idSchema,
  envelopeId: idSchema,
  reviewRevisionId: idSchema,
  mode: z.enum(["standard", "sealed"]),
  assignmentId: idSchema,
  resourceId: idSchema,
  purpose: z.enum(["delivery-contact", "signing-evidence"]),
});

const domainLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const emailSchema = z
  .string()
  .max(254)
  .pipe(
    z.email().refine((value) => {
      const separator = value.indexOf("@");
      return (
        !/[^!-~]/.test(value) &&
        separator <= 64 &&
        value
          .slice(separator + 1)
          .split(".")
          .every((label) => domainLabelPattern.test(label))
      );
    }),
  );
const ipSchema = z
  .string()
  .max(45)
  .pipe(
    z
      .string()
      .refine((value) => !/[^0-9a-fA-F:.]/.test(value) && isIP(value) !== 0),
  );
const contactSchema = z.strictObject({
  purpose: z.literal("delivery-contact"),
  email: emailSchema,
});
const observedEvidenceSchema = z.strictObject({
  purpose: z.literal("signing-evidence"),
  addressSource: z.enum(["direct", "trusted-proxy"]),
  ipAddress: ipSchema,
});
const evidenceSchema = z.discriminatedUnion("addressSource", [
  observedEvidenceSchema,
  observedEvidenceSchema.extend({
    addressSource: z.literal("unavailable"),
    ipAddress: z.null(),
  }),
]);

const contextFields = Object.keys(contextSchema.shape);
const contactFields = Object.keys(contactSchema.shape);
const evidenceFields = Object.keys(observedEvidenceSchema.shape);
const envelopeFields = Object.keys(payloadCipher.envelopeSchema.shape);

export type SigningMetadataContext = Readonly<z.input<typeof contextSchema>>;
export type SigningMetadata = Readonly<
  z.output<typeof contactSchema> | z.output<typeof evidenceSchema>
>;
export type SealedSigningMetadata = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;

function readFields(value: unknown, fields: readonly string[]) {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    throw new Error("Invalid signing metadata record.");
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid signing metadata record.");
  }

  // Snapshot only the expected own data properties without invoking getters.
  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid signing metadata record.");
      }
      return [field, descriptor.value];
    }),
  );
}

function prepareContext(input: SigningMetadataContext) {
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    mode,
    assignmentId,
    resourceId,
    purpose,
  } = contextSchema.parse(readFields(input, contextFields));
  const aad = Buffer.from(
    `${domain}:${formatVersion}:${companyId}:${envelopeId}:${reviewRevisionId}:${mode}:${assignmentId}:${resourceId}:${purpose}`,
    "utf8",
  );
  return { purpose, aad };
}

function parseMetadata(
  purpose: SigningMetadataContext["purpose"],
  metadata: unknown,
): SigningMetadata {
  if (purpose === "delivery-contact") {
    return contactSchema.parse(readFields(metadata, contactFields));
  }
  return evidenceSchema.parse(readFields(metadata, evidenceFields));
}

function encodeMetadata(metadata: SigningMetadata): string {
  const fields =
    metadata.purpose === "delivery-contact" ? contactFields : evidenceFields;
  return JSON.stringify(metadata, fields);
}

/** Use a company key and context resolved by the authorized worker. */
export function sealSigningMetadata(
  companyKey: Uint8Array,
  context: SigningMetadataContext,
  metadata: unknown,
): SealedSigningMetadata {
  let plaintext: Buffer | undefined;
  try {
    const { purpose, aad } = prepareContext(context);
    plaintext = Buffer.from(encodeMetadata(parseMetadata(purpose, metadata)));
    return payloadCipher.seal(companyKey, aad, plaintext);
  } catch {
    throw new Error("Unable to seal signing metadata.");
  } finally {
    plaintext?.fill(0);
  }
}

/** Supply independently authenticated context and audit access before disclosure. */
export function openSigningMetadata(
  companyKey: Uint8Array,
  context: SigningMetadataContext,
  envelope: unknown,
): SigningMetadata {
  let plaintext: Buffer | undefined;
  try {
    const { purpose, aad } = prepareContext(context);
    plaintext = payloadCipher.open(
      companyKey,
      aad,
      readFields(envelope, envelopeFields),
    );
    const json = plaintext.toString("utf8");
    const metadata = parseMetadata(purpose, JSON.parse(json));
    if (encodeMetadata(metadata) !== json) {
      throw new Error("Invalid signing metadata encoding.");
    }
    return metadata;
  } catch {
    throw new Error("Unable to open signing metadata.");
  } finally {
    plaintext?.fill(0);
  }
}
