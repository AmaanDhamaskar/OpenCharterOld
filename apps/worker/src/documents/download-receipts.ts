import { MAX_DOCUMENT_PAYLOAD_BYTES } from "@opencharter/signing";
import { z } from "zod";

const uuid = z.guid().toLowerCase();
const utcTimestamp = z.iso.datetime({ offset: true }).refine((value) => {
  const isUtc = value.endsWith("+00:00") || value.endsWith("Z");
  return isUtc && !value.startsWith("0000-") && !/\.\d{7}/u.test(value);
});

export const vaultVersionReceiptSchema = z.strictObject({
  company_id: uuid,
  document_id: uuid,
  document_version_id: uuid,
  version_number: z.int().positive().max(2_147_483_647),
  media_type: z
    .string()
    .max(127)
    .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u),
  size_bytes: z.int().min(0).max(MAX_DOCUMENT_PAYLOAD_BYTES),
  created_at: utcTimestamp,
  created_by: uuid,
});

function encodedLength(bytes: number): number {
  return Math.ceil((bytes * 4) / 3);
}

function hasCanonicalBase64UrlTail(value: string): boolean {
  // The final sextet's unused bits must be zero for 1- and 2-byte remainders.
  switch (value.length % 4) {
    case 0:
      return true;
    case 2:
      return /[AQgw]$/u.test(value);
    case 3:
      return /[AEIMQUYcgkosw048]$/u.test(value);
    default:
      return false;
  }
}

const canonicalBase64Url = z
  .string()
  .regex(/^[A-Za-z0-9_-]*$/u, { abort: true });
const envelopeFields = {
  formatVersion: z.literal(1),
  nonce: canonicalBase64Url.length(encodedLength(12)),
  tag: canonicalBase64Url
    .length(encodedLength(16))
    .refine(hasCanonicalBase64UrlTail),
};
const sealedOriginalSchema = z.strictObject({
  ...envelopeFields,
  ciphertext: canonicalBase64Url
    .max(encodedLength(MAX_DOCUMENT_PAYLOAD_BYTES))
    .refine(hasCanonicalBase64UrlTail),
});
export const wrappedCompanyKeySchema = z.strictObject({
  ...envelopeFields,
  masterKeyVersion: z.int().positive(),
  ciphertext: canonicalBase64Url
    .length(encodedLength(32))
    .refine(hasCanonicalBase64UrlTail),
});

export const vaultVersionReadReceiptSchema = vaultVersionReceiptSchema
  .extend({
    content_sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    encrypted_payload: sealedOriginalSchema,
    wrapped_key: wrappedCompanyKeySchema,
  })
  .refine(
    (receipt) =>
      receipt.encrypted_payload.ciphertext.length ===
      encodedLength(receipt.size_bytes),
    { path: ["encrypted_payload", "ciphertext"] },
  );
