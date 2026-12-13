// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { types } from "node:util";
import { z } from "zod";

export const MAX_DOCUMENT_PAYLOAD_BYTES = 8 * 1024 * 1024;

const formatVersion = 1;
const algorithm = "aes-256-gcm";
const domain = "opencharter:document-payload";
const salt = Buffer.from(domain, "utf8");
const keyBytes = 32;
const nonceBytes = 12;
const tagBytes = 16;
const options = { authTagLength: tagBytes };

const fixedByteViewSchema = z
  .custom<Uint8Array>(types.isUint8Array)
  .transform((value) => {
    const prototype = Uint8Array.prototype;
    // The iterator method checks for detached and out-of-bounds views.
    prototype.values.call(value);

    const buffer = Reflect.get(prototype, "buffer", value) as ArrayBufferLike;
    const offset = Reflect.get(prototype, "byteOffset", value) as number;
    const length = Reflect.get(prototype, "byteLength", value) as number;

    // Capture the native span with an explicit length so backing-buffer growth
    // cannot expand the validated input passed to crypto.
    return new Uint8Array(buffer, offset, length);
  });
const companyKeySchema = fixedByteViewSchema.refine(
  (value) => value.byteLength === keyBytes,
);
const plaintextSchema = fixedByteViewSchema.refine(
  (value) => value.byteLength <= MAX_DOCUMENT_PAYLOAD_BYTES,
);
const idSchema = z.guid().toLowerCase();
const purposeSchema = z.enum(["original", "pdf", "text", "suggestions"]);
const contextSchema = z.strictObject({
  companyId: idSchema,
  documentId: idSchema,
  versionId: idSchema,
  purpose: purposeSchema,
});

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

export type DocumentEncryptionContext = Readonly<z.input<typeof contextSchema>>;
export type DocumentPayloadPurpose = z.infer<typeof purposeSchema>;
export type SealedDocumentPayload = Readonly<z.input<typeof envelopeSchema>>;

function associatedData(context: DocumentEncryptionContext): Buffer {
  const { companyId, documentId, versionId, purpose } =
    contextSchema.parse(context);
  return Buffer.from(
    `${domain}:${formatVersion}:${companyId}:${documentId}:${versionId}:${purpose}`,
    "utf8",
  );
}

function deriveDocumentKey(companyKey: Uint8Array, aad: Buffer): Uint8Array {
  const key = companyKeySchema.parse(companyKey);
  return new Uint8Array(hkdfSync("sha256", key, salt, aad, keyBytes));
}

export function sealDocumentPayload(
  companyKey: Uint8Array,
  context: DocumentEncryptionContext,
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
  context: DocumentEncryptionContext,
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
