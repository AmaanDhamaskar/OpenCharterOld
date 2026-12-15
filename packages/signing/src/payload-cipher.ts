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

const algorithm = "aes-256-gcm";
const keyBytes = 32;
const nonceBytes = 12;
const tagBytes = 16;
const options = { authTagLength: tagBytes };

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

export function createPayloadCipher<const Version extends number>(
  domain: string,
  formatVersion: Version,
  maxPayloadBytes: number,
) {
  const salt = Buffer.from(domain, "utf8");
  const plaintextSchema = fixedByteViewSchema.refine(
    (value) => value.byteLength <= maxPayloadBytes,
  );
  const envelopeSchema = z.strictObject({
    formatVersion: z.literal(formatVersion),
    nonce: canonicalBase64Url(z.string().length(encodedLength(nonceBytes))),
    ciphertext: canonicalBase64Url(
      z.string().max(encodedLength(maxPayloadBytes)),
    ),
    tag: canonicalBase64Url(z.string().length(encodedLength(tagBytes))),
  });

  function deriveKey(companyKey: Uint8Array, aad: Buffer): Uint8Array {
    const key = companyKeySchema.parse(companyKey);
    return new Uint8Array(hkdfSync("sha256", key, salt, aad, keyBytes));
  }

  return {
    envelopeSchema,
    seal(companyKey: Uint8Array, aad: Buffer, plaintext: Uint8Array) {
      let key: Uint8Array | undefined;
      try {
        const bytes = plaintextSchema.parse(plaintext);
        key = deriveKey(companyKey, aad);
        const nonce = randomBytes(nonceBytes);
        const cipher = createCipheriv(algorithm, key, nonce, options);
        cipher.setAAD(aad);
        const ciphertext = Buffer.concat([
          cipher.update(bytes),
          cipher.final(),
        ]);

        return {
          formatVersion,
          nonce: nonce.toString("base64url"),
          ciphertext: ciphertext.toString("base64url"),
          tag: cipher.getAuthTag().toString("base64url"),
        };
      } finally {
        key?.fill(0);
      }
    },
    open(companyKey: Uint8Array, aad: Buffer, envelope: unknown): Buffer {
      let key: Uint8Array | undefined;
      let prefix: Buffer | undefined;
      let suffix: Buffer | undefined;
      try {
        const sealed = envelopeSchema.parse(envelope);
        key = deriveKey(companyKey, aad);
        const decipher = createDecipheriv(
          algorithm,
          key,
          sealed.nonce,
          options,
        );
        decipher.setAAD(aad);
        decipher.setAuthTag(sealed.tag);

        // The bytes from update are provisional until final verifies the tag.
        prefix = decipher.update(sealed.ciphertext);
        suffix = decipher.final();
        return Buffer.concat([prefix, suffix]);
      } finally {
        prefix?.fill(0);
        suffix?.fill(0);
        key?.fill(0);
      }
    },
  };
}
