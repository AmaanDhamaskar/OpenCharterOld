// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";
import {
  maxSigningMailboxBytes,
  signingMailboxSchema,
} from "./signing-mailbox.ts";

const domain = "opencharter:director-contact";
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
const identitySchema = z.strictObject({
  companyId: idSchema,
  personId: idSchema,
  contactRecordId: idSchema,
  contactRevisionId: idSchema,
  evidenceVersionId: idSchema,
});
const contextSchema = identitySchema.extend({
  keyVersion: z.int().positive(),
});
const reviewedSchema = identitySchema.extend({ email: signingMailboxSchema });
const contextFields = Object.keys(contextSchema.shape);
const reviewedFields = Object.keys(reviewedSchema.shape);
const envelopeFields = Object.keys(payloadCipher.envelopeSchema.shape);

export type DirectorContactContext = Readonly<z.input<typeof contextSchema>>;
export type SealedDirectorContact = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;
export type AuthenticatedDirectorContact = Readonly<
  DirectorContactContext & { email: string }
>;

const authenticatedContacts = new WeakSet<AuthenticatedDirectorContact>();

function readFields(value: unknown, fields: readonly string[]) {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    throw new Error("Invalid director contact record.");
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid director contact record.");
  }

  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid director contact record.");
      }
      return [field, descriptor.value];
    }),
  );
}

function associatedData(context: DirectorContactContext): Buffer {
  const {
    companyId,
    personId,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
    keyVersion,
  } = context;
  return Buffer.from(
    `${domain}:${formatVersion}:${purpose}:${companyId}:${personId}:${contactRecordId}:${contactRevisionId}:${evidenceVersionId}:${keyVersion}`,
  );
}

/** Supply a company key and independently resolved identity, revision and evidence. */
export function sealDirectorContact(
  companyKey: Uint8Array,
  context: DirectorContactContext,
  email: unknown,
): SealedDirectorContact {
  let plaintext: Buffer | undefined;
  try {
    const binding = contextSchema.parse(readFields(context, contextFields));
    plaintext = Buffer.from(signingMailboxSchema.parse(email), "latin1");
    return payloadCipher.seal(companyKey, associatedData(binding), plaintext);
  } catch {
    throw new Error("Unable to seal director contact.");
  } finally {
    plaintext?.fill(0);
  }
}

/** Resolve the expected context independently of the encrypted record before opening. */
export function openDirectorContact(
  companyKey: Uint8Array,
  context: DirectorContactContext,
  envelope: unknown,
): AuthenticatedDirectorContact {
  let plaintext: Buffer | undefined;
  try {
    const binding = contextSchema.parse(readFields(context, contextFields));
    plaintext = payloadCipher.open(
      companyKey,
      associatedData(binding),
      readFields(envelope, envelopeFields),
    );
    // Preserve each byte for ASCII validation, including bytes above 0x7f.
    const email = signingMailboxSchema.parse(plaintext.toString("latin1"));
    const contact = Object.freeze({ ...binding, email });
    authenticatedContacts.add(contact);
    return contact;
  } catch {
    throw new Error("Unable to open director contact.");
  } finally {
    plaintext?.fill(0);
  }
}

/** Compare independently opened contacts for the same company. */
export function assertDistinctDirectorContacts(
  first: AuthenticatedDirectorContact,
  second: AuthenticatedDirectorContact,
): void {
  if (
    !authenticatedContacts.has(first) ||
    !authenticatedContacts.has(second) ||
    first.companyId !== second.companyId ||
    first.personId === second.personId ||
    first.contactRecordId === second.contactRecordId ||
    first.email.toLowerCase() === second.email.toLowerCase()
  ) {
    throw new Error("Unable to verify distinct director contacts.");
  }
}

/** Compare a live opened contact with the protected immutable review projection. */
export function assertReviewedDirectorContact(
  contact: AuthenticatedDirectorContact,
  reviewed: unknown,
): void {
  try {
    if (!authenticatedContacts.has(contact)) {
      throw new Error("Invalid director contact record.");
    }
    const expected = reviewedSchema.parse(readFields(reviewed, reviewedFields));
    if (
      contact.companyId !== expected.companyId ||
      contact.personId !== expected.personId ||
      contact.contactRecordId !== expected.contactRecordId ||
      contact.contactRevisionId !== expected.contactRevisionId ||
      contact.evidenceVersionId !== expected.evidenceVersionId ||
      contact.email !== expected.email
    ) {
      throw new Error("Invalid director contact record.");
    }
  } catch {
    throw new Error("Unable to verify reviewed director contact.");
  }
}
