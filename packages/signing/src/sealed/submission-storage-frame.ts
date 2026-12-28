// SPDX-License-Identifier: AGPL-3.0-or-later

import { boundedBytes, recordData } from "./browser-data.ts";
import type { PrivateSigningPayload } from "./private-submissions.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type RecordKind = "private-field-submission" | "private-commitment-opening";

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
    const { version, salt, nonce, ciphertext } = recordData(input, 4);
    if (version !== profile) {
      throw new Error(invalidFrame);
    }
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
  expectedLength: unknown,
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

function resourceId(input: unknown): string {
  const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (typeof input !== "string" || input.length !== 36 || !guid.test(input)) {
    throw new Error(invalidPair);
  }
  return input;
}

function checkRecord(
  stored: Record<string, unknown>,
  receipt: Record<string, unknown>,
  expectedId: string,
  kind: RecordKind,
) {
  const { frameByteLength, frameSha256 } = receipt;
  if (
    stored.resourceId !== expectedId ||
    receipt.resourceId !== expectedId ||
    stored.kind !== kind ||
    receipt.kind !== kind ||
    typeof frameSha256 !== "string" ||
    frameSha256.length !== 64 ||
    !/^[0-9a-f]+$/.test(frameSha256)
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
    const resources = recordData(expectedResources, 2);
    const submissionId = resourceId(resources.submissionResourceId);
    const openingId = resourceId(resources.openingResourceId);
    if (submissionId === openingId) {
      throw new Error(invalidPair);
    }

    const stored = recordData(input, 2);
    const receipt = recordData(receiptFacts, 2);
    const storedSubmission = recordData(stored.submission, 3);
    const storedOpening = recordData(stored.opening, 3);
    const receiptSubmission = recordData(receipt.submission, 4);
    const receiptOpening = recordData(receipt.opening, 4);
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
