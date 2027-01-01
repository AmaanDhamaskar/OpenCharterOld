// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";
import {
  maxSigningMailboxBytes,
  signingMailboxSchema,
} from "./signing-mailbox.ts";

const domain = "opencharter:grant-contact";
const formatVersion = 1;
const purpose = "authoritative-mailbox";
const payloadCipher = createPayloadCipher(
  domain,
  formatVersion,
  maxSigningMailboxBytes,
);

const idSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const contextSchema = z.strictObject({
  companyId: idSchema,
  personId: idSchema,
  mailboxBindingId: idSchema,
  contactRecordId: idSchema,
  contactRevisionId: idSchema,
  evidenceVersionId: idSchema,
  keyVersion: z.int().positive(),
});
const contextFields = Object.keys(contextSchema.shape);
const envelopeFields = Object.keys(payloadCipher.envelopeSchema.shape);

export type GrantContactContext = Readonly<z.input<typeof contextSchema>>;
export type SealedGrantContact = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;
export type AuthenticatedGrantContact = Readonly<
  GrantContactContext & { email: string }
>;

function readFields(value: unknown, fields: readonly string[]) {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    throw new Error("Invalid grant contact record.");
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid grant contact record.");
  }

  // Snapshot only expected own data properties without invoking getters.
  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid grant contact record.");
      }
      return [field, descriptor.value];
    }),
  );
}

function associatedData(context: GrantContactContext): Buffer {
  const {
    companyId,
    personId,
    mailboxBindingId,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
    keyVersion,
  } = context;
  return Buffer.from(
    `${domain}:${formatVersion}:${purpose}:${companyId}:${personId}:${mailboxBindingId}:${contactRecordId}:${contactRevisionId}:${evidenceVersionId}:${keyVersion}`,
    "utf8",
  );
}

/** Supply a company key and a mailbox binding established independently by an administrator. */
export function sealGrantContact(
  companyKey: Uint8Array,
  context: GrantContactContext,
  email: unknown,
): SealedGrantContact {
  let plaintext: Buffer | undefined;
  try {
    const binding = contextSchema.parse(readFields(context, contextFields));
    plaintext = Buffer.from(signingMailboxSchema.parse(email), "latin1");
    return Object.freeze(
      payloadCipher.seal(companyKey, associatedData(binding), plaintext),
    );
  } catch {
    throw new Error("Unable to seal grant contact.");
  } finally {
    plaintext?.fill(0);
  }
}

/** Resolve the expected binding independently of the ciphertext before opening. */
export function openGrantContact(
  companyKey: Uint8Array,
  context: GrantContactContext,
  envelope: unknown,
): AuthenticatedGrantContact {
  let plaintext: Buffer | undefined;
  try {
    const binding = contextSchema.parse(readFields(context, contextFields));
    plaintext = payloadCipher.open(
      companyKey,
      associatedData(binding),
      readFields(envelope, envelopeFields),
    );
    // Keep all eight bits of each byte so mailbox validation can reject non-ASCII.
    const email = signingMailboxSchema.parse(plaintext.toString("latin1"));
    return Object.freeze({ ...binding, email });
  } catch {
    throw new Error("Unable to open grant contact.");
  } finally {
    plaintext?.fill(0);
  }
}
