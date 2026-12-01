// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

const algorithm = "aes-256-gcm";
const formatVersion = 1;
const keyBytes = 32;
const nonceBytes = 12;
const tagBytes = 16;
const options = { authTagLength: tagBytes };

function encodedBytes(byteLength: number, encoding: "base64" | "base64url") {
  const encodedLength =
    encoding === "base64"
      ? 4 * Math.ceil(byteLength / 3)
      : Math.ceil((byteLength * 4) / 3);

  return z
    .string()
    .length(encodedLength)
    .transform((value, context) => {
      const decoded = Buffer.from(value, encoding);

      if (
        decoded.length !== byteLength ||
        decoded.toString(encoding) !== value
      ) {
        context.addIssue({ code: "custom", message: "Invalid byte encoding." });
        return z.NEVER;
      }

      return decoded;
    });
}

const masterKeySchema = encodedBytes(keyBytes, "base64");
const masterKeyVersionSchema = z.int().positive();
const companyIdSchema = z.guid().toLowerCase();
const dataKeySchema = z
  .instanceof(Uint8Array)
  .refine((value) => value.byteLength === keyBytes);

const envelopeSchema = z.strictObject({
  formatVersion: z.literal(formatVersion),
  masterKeyVersion: masterKeyVersionSchema,
  nonce: encodedBytes(nonceBytes, "base64url"),
  ciphertext: encodedBytes(keyBytes, "base64url"),
  tag: encodedBytes(tagBytes, "base64url"),
});

export type WrappedCompanyKey = Readonly<z.input<typeof envelopeSchema>>;

export interface CompanyKeyWrapper {
  wrapCompanyKey(companyId: string, companyKey: Uint8Array): WrappedCompanyKey;
  unwrapCompanyKey(companyId: string, envelope: unknown): Buffer;
}

function associatedData(companyId: string, masterKeyVersion: number): Buffer {
  return Buffer.from(
    `opencharter:company-key:${formatVersion}:${masterKeyVersion}:${companyId}`,
    "utf8",
  );
}

export function generateCompanyKey(): Buffer {
  return randomBytes(keyBytes);
}

export function loadMasterKey(masterKeyVersion = 1): CompanyKeyWrapper {
  const version = masterKeyVersionSchema.safeParse(masterKeyVersion);
  if (!version.success) {
    throw new Error("Invalid master key version.");
  }

  const configuredKey = masterKeySchema.safeParse(
    process.env.APP_ENCRYPTION_KEY,
  );
  if (!configuredKey.success) {
    throw new Error(
      "APP_ENCRYPTION_KEY must be 32 bytes encoded as canonical base64.",
    );
  }

  const masterKey = createSecretKey(configuredKey.data);
  configuredKey.data.fill(0);

  return {
    wrapCompanyKey(companyId, companyKey) {
      try {
        const id = companyIdSchema.parse(companyId);
        const dataKey = dataKeySchema.parse(companyKey);
        const nonce = randomBytes(nonceBytes);
        const cipher = createCipheriv(algorithm, masterKey, nonce, options);
        cipher.setAAD(associatedData(id, version.data));
        const ciphertext = Buffer.concat([
          cipher.update(dataKey),
          cipher.final(),
        ]);

        return {
          formatVersion,
          masterKeyVersion: version.data,
          nonce: nonce.toString("base64url"),
          ciphertext: ciphertext.toString("base64url"),
          tag: cipher.getAuthTag().toString("base64url"),
        };
      } catch {
        throw new Error("Unable to wrap company key.");
      }
    },

    unwrapCompanyKey(companyId, envelope) {
      try {
        const id = companyIdSchema.parse(companyId);
        const wrapped = envelopeSchema.parse(envelope);
        if (wrapped.masterKeyVersion !== version.data) {
          throw new Error("Master key version mismatch.");
        }

        const decipher = createDecipheriv(
          algorithm,
          masterKey,
          wrapped.nonce,
          options,
        );
        decipher.setAAD(associatedData(id, version.data));
        decipher.setAuthTag(wrapped.tag);
        return Buffer.concat([
          decipher.update(wrapped.ciphertext),
          decipher.final(),
        ]);
      } catch {
        throw new Error("Unable to unwrap company key.");
      }
    },
  };
}
