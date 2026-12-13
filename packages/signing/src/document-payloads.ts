// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import { companyKeySchema, fixedByteViewSchema } from "./byte-views.ts";

export const MAX_DOCUMENT_PAYLOAD_BYTES = 8 * 1024 * 1024;

const formatVersion = 1;
const algorithm = "aes-256-gcm";
const domain = "opencharter:document-payload";
const salt = Buffer.from(domain, "utf8");
const keyBytes = 32;
const nonceBytes = 12;
const tagBytes = 16;
const options = { authTagLength: tagBytes };

const plaintextSchema = fixedByteViewSchema.refine(
  (value) => value.byteLength <= MAX_DOCUMENT_PAYLOAD_BYTES,
);
const idSchema = z.guid().toLowerCase();
const purposeSchema = z.enum(["original", "pdf", "text", "suggestions"]);
const documentIdentity = {
  companyId: idSchema,
  documentId: idSchema,
  versionId: idSchema,
};
const documentContextSchema = z.strictObject({
  ...documentIdentity,
  purpose: purposeSchema,
});
const decisionContextSchema = z.strictObject({
  ...documentIdentity,
  purpose: z.literal("decision"),
  decisionId: idSchema,
  proposalIndex: z.int().min(0).max(127),
  action: z.enum(["confirm", "correct", "dismiss"]),
  actorId: idSchema,
});
const contextSchema = z.discriminatedUnion("purpose", [
  documentContextSchema,
  decisionContextSchema,
]);

function encodedLength(byteLength: number): number {
  return Math.ceil((byteLength * 4) / 3);
}

function canonicalBase64Url(schema: z.ZodString) {
  return schema.transform((value, context) => {
    const decoded = Buffer.from(value, "base64url");
    if (decoded.toString("base64url") !== value) {
      context.addIssue({ code: "custom", message: "Invalid byte encoding." });
      return z.NEVER;
    }
    return decoded;
  });
}

const envelopeSchema = z.strictObject({
  formatVersion: z.literal(formatVersion),
  nonce: canonicalBase64Url(z.string().length(encodedLength(nonceBytes))),
  ciphertext: canonicalBase64Url(
    z.string().max(encodedLength(MAX_DOCUMENT_PAYLOAD_BYTES)),
  ),
  tag: canonicalBase64Url(z.string().length(encodedLength(tagBytes))),
});

export type DocumentEncryptionContext = Readonly<
  z.input<typeof documentContextSchema>
>;
export type DocumentDecisionEncryptionContext = Readonly<
  z.input<typeof decisionContextSchema>
>;
export type DocumentPayloadPurpose = z.infer<typeof purposeSchema>;
export type SealedDocumentPayload = Readonly<z.input<typeof envelopeSchema>>;

type PayloadContext =
  DocumentEncryptionContext | DocumentDecisionEncryptionContext;

function associatedData(context: PayloadContext): Buffer {
  const parsed = contextSchema.parse(context);
  const fields = Reflect.ownKeys(context);
  // Require every field to be owned by the context and count hidden extra fields.
  if (
    fields.length !== Object.keys(parsed).length ||
    fields.some((field) => !Object.hasOwn(parsed, field))
  ) {
    throw new Error("Invalid document payload context.");
  }

  const { companyId, documentId, versionId, purpose } = parsed;
  const base = `${domain}:${formatVersion}:${companyId}:${documentId}:${versionId}:${purpose}`;
  if (purpose === "decision") {
    const { decisionId, proposalIndex, action, actorId } = parsed;
    return Buffer.from(
      `${base}:${decisionId}:${proposalIndex}:${action}:${actorId}`,
      "utf8",
    );
  }
  return Buffer.from(base, "utf8");
}

function deriveDocumentKey(companyKey: Uint8Array, aad: Buffer): Uint8Array {
  const key = companyKeySchema.parse(companyKey);
  return new Uint8Array(hkdfSync("sha256", key, salt, aad, keyBytes));
}

export function sealDocumentPayload(
  companyKey: Uint8Array,
  context: PayloadContext,
  plaintext: Uint8Array,
): SealedDocumentPayload {
  let key: Uint8Array | undefined;
  try {
    const aad = associatedData(context);
    const bytes = plaintextSchema.parse(plaintext);
    key = deriveDocumentKey(companyKey, aad);
    const nonce = randomBytes(nonceBytes);
    const cipher = createCipheriv(algorithm, key, nonce, options);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);

    return {
      formatVersion,
      nonce: nonce.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
    };
  } catch {
    throw new Error("Unable to seal document payload.");
  } finally {
    key?.fill(0);
  }
}

export function openDocumentPayload(
  companyKey: Uint8Array,
  context: PayloadContext,
  envelope: unknown,
): Buffer {
  let key: Uint8Array | undefined;
  let prefix: Buffer | undefined;
  let suffix: Buffer | undefined;
  try {
    const aad = associatedData(context);
    const sealed = envelopeSchema.parse(envelope);
    key = deriveDocumentKey(companyKey, aad);
    const decipher = createDecipheriv(algorithm, key, sealed.nonce, options);
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.tag);

    // The bytes from update are provisional until final verifies the tag.
    prefix = decipher.update(sealed.ciphertext);
    suffix = decipher.final();
    return Buffer.concat([prefix, suffix]);
  } catch {
    throw new Error("Unable to open document payload.");
  } finally {
    prefix?.fill(0);
    suffix?.fill(0);
    key?.fill(0);
  }
}
