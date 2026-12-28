// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { boundedBytes, recordData } from "./browser-data.ts";
import type { PrivateSigningPayload } from "./private-submissions.ts";

type Bytes = Uint8Array<ArrayBuffer>;

// OCSF, storage version 1, T30 encryption profile 3.
const magic = Uint8Array.of(0x4f, 0x43, 0x53, 0x46, 1, 3);
const profile = 3;
const kindOffset = magic.length;
const lengthOffset = kindOffset + 1;
const saltOffset = lengthOffset + 4;
const saltLength = 16;
const nonceLength = 12;
const nonceOffset = saltOffset + saltLength;
const ciphertextOffset = nonceOffset + nonceLength;
const tagBytes = 16;
const invalidFrame = "Invalid sealed submission storage frame.";
const invalidPair = "Invalid sealed submission storage pair.";

const recordKind = z.enum([
  "private-field-submission",
  "private-commitment-opening",
]);
const resourceId = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const wrapperSchema = z.strictObject({
  version: z.literal(profile),
  salt: z.unknown(),
  nonce: z.unknown(),
  ciphertext: z.unknown(),
});
const identitiesSchema = z.strictObject({
  submissionResourceId: resourceId,
  openingResourceId: resourceId,
});
const pairSchema = z.strictObject({
  submission: z.unknown(),
  opening: z.unknown(),
});
const storedRecordSchema = z.strictObject({
  resourceId,
  kind: recordKind,
  frame: z.unknown(),
});
const receiptRecordSchema = z.strictObject({
  resourceId,
  kind: recordKind,
  frameByteLength: z.int(),
  frameSha256: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]+$/),
});

type RecordKind = z.infer<typeof recordKind>;

function parseOwnRecord<T>(
  schema: { shape: object; parse(input: unknown): T },
  input: unknown,
): T {
  const keys = Object.keys(schema.shape);
  const data = recordData(input, keys.length);
  if (keys.some((key) => !Object.hasOwn(data, key))) {
    throw new Error("Invalid sealed submission storage data.");
  }
  return schema.parse(data);
}

function layout(kind: unknown) {
  switch (kind) {
    case "private-field-submission":
      return {
        code: 1,
        minimum: 1 + tagBytes,
        maximum: 4 * 1024 * 1024 + tagBytes,
      };
    case "private-commitment-opening":
      return { code: 2, minimum: 32 + tagBytes, maximum: 32 + tagBytes };
    default:
      throw new Error(invalidFrame);
  }
}

function fixedBytes(input: unknown, minimum: number, maximum: number): Bytes {
  const bytes = boundedBytes(input, minimum, maximum);
  if (Reflect.get(ArrayBuffer.prototype, "resizable", bytes.buffer)) {
    throw new Error(invalidFrame);
  }
  return bytes;
}

async function measure(frame: Bytes): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", frame));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"));
  return hex.join("");
}

/** Serialize a T30 payload under its independently selected record purpose. */
export async function encodeSealedSubmissionFrame(
  input: unknown,
  kind: RecordKind,
): Promise<{ frame: Bytes; frameSha256: string }> {
  try {
    const { code, minimum, maximum } = layout(kind);
    const { salt, nonce, ciphertext } = parseOwnRecord(wrapperSchema, input);
    const saltBytes = fixedBytes(salt, saltLength, saltLength);
    const nonceBytes = fixedBytes(nonce, nonceLength, nonceLength);
    const ciphertextBytes = fixedBytes(ciphertext, minimum, maximum);

    const frame = new Uint8Array(ciphertextOffset + ciphertextBytes.length);
    frame.set(magic);
    frame[kindOffset] = code;
    new DataView(frame.buffer).setUint32(lengthOffset, ciphertextBytes.length);
    frame.set(saltBytes, saltOffset);
    frame.set(nonceBytes, nonceOffset);
    frame.set(ciphertextBytes, ciphertextOffset);
    return { frame, frameSha256: await measure(frame) };
  } catch {
    throw new Error(invalidFrame);
  }
}

function validateFrame(
  input: unknown,
  kind: RecordKind,
  expectedLength: number,
): Bytes {
  const { code, minimum, maximum } = layout(kind);
  const frame = fixedBytes(
    input,
    ciphertextOffset + minimum,
    ciphertextOffset + maximum,
  );
  const header = new DataView(frame.buffer, frame.byteOffset, ciphertextOffset);
  if (
    frame.length !== expectedLength ||
    !magic.every((byte, index) => frame[index] === byte) ||
    frame[kindOffset] !== code ||
    header.getUint32(lengthOffset) !== frame.length - ciphertextOffset
  ) {
    throw new Error(invalidPair);
  }
  return frame;
}

function checkRecord(
  stored: z.infer<typeof storedRecordSchema>,
  receipt: z.infer<typeof receiptRecordSchema>,
  expectedId: string,
  kind: RecordKind,
) {
  const { frameByteLength, frameSha256 } = receipt;
  if (
    stored.resourceId !== expectedId ||
    receipt.resourceId !== expectedId ||
    stored.kind !== kind ||
    receipt.kind !== kind
  ) {
    throw new Error(invalidPair);
  }
  return {
    frame: validateFrame(stored.frame, kind, frameByteLength),
    frameSha256,
  };
}

function payload(frame: Bytes): PrivateSigningPayload {
  return {
    version: profile,
    salt: frame.slice(saltOffset, nonceOffset),
    nonce: frame.slice(nonceOffset, ciphertextOffset),
    ciphertext: frame.slice(ciphertextOffset),
  };
}

/** Verify both stored records against separately resolved identities and receipt facts. */
export async function verifySealedSubmissionFrames(
  input: unknown,
  expectedResources: unknown,
  receiptFacts: unknown,
): Promise<{
  submission: PrivateSigningPayload;
  opening: PrivateSigningPayload;
}> {
  try {
    const { submissionResourceId: submissionId, openingResourceId: openingId } =
      parseOwnRecord(identitiesSchema, expectedResources);
    if (submissionId === openingId) {
      throw new Error(invalidPair);
    }

    const stored = parseOwnRecord(pairSchema, input);
    const receipt = parseOwnRecord(pairSchema, receiptFacts);
    const storedSubmission = parseOwnRecord(
      storedRecordSchema,
      stored.submission,
    );
    const storedOpening = parseOwnRecord(storedRecordSchema, stored.opening);
    const receiptSubmission = parseOwnRecord(
      receiptRecordSchema,
      receipt.submission,
    );
    const receiptOpening = parseOwnRecord(receiptRecordSchema, receipt.opening);
    const submission = checkRecord(
      storedSubmission,
      receiptSubmission,
      submissionId,
      "private-field-submission",
    );
    const opening = checkRecord(
      storedOpening,
      receiptOpening,
      openingId,
      "private-commitment-opening",
    );

    // Validate both complete views, then snapshot before the first await.
    const submissionFrame = submission.frame.slice();
    const openingFrame = opening.frame.slice();
    const [submissionHash, openingHash] = await Promise.all([
      measure(submissionFrame),
      measure(openingFrame),
    ]);
    if (
      submissionHash !== submission.frameSha256 ||
      openingHash !== opening.frameSha256
    ) {
      throw new Error(invalidPair);
    }

    return {
      submission: payload(submissionFrame),
      opening: payload(openingFrame),
    };
  } catch {
    throw new Error(invalidPair);
  }
}
