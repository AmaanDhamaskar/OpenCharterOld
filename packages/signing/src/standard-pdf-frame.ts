// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  readEnvelopePayloadFields,
  standardPdfPayloadLimits,
  type SealedEnvelopePayload,
} from "./envelope-payloads.ts";
import { snapshotPdfBytes } from "./pdf/bytes.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";

export type StandardPdfPurpose = keyof typeof standardPdfPayloadLimits;

// OCSP and frame version 1, which represents envelope payload format 1.
const header = Buffer.from([0x4f, 0x43, 0x53, 0x50, 0x01]);
const nonceOffset = header.length;
const tagOffset = nonceOffset + 12;
const ciphertextOffset = tagOffset + 16;
const invalidFrame = "Invalid standard PDF storage frame.";

function ciphertextLimit(
  purpose: StandardPdfPurpose,
  remainingPdfBytes: number,
): number {
  if (
    typeof purpose !== "string" ||
    !Object.hasOwn(standardPdfPayloadLimits, purpose) ||
    !Number.isSafeInteger(remainingPdfBytes) ||
    remainingPdfBytes < 1
  ) {
    throw new Error(invalidFrame);
  }
  // The envelope cipher and T29 use the same per-artifact ceiling.
  return Math.min(
    standardPdfPayloadLimits[purpose],
    pdfProcessingLimits.bytesPerSet,
    remainingPdfBytes,
  );
}

function decodeCanonicalBase64Url(value: string): Buffer {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) {
    throw new Error(invalidFrame);
  }
  return bytes;
}

function measureFrame(frame: Buffer): string {
  return createHash("sha256").update(frame).digest("hex");
}

/** Serialize the exact wrapper selected by the trusted purpose and byte budget. */
export function encodeStandardPdfFrame(
  payload: unknown,
  purpose: StandardPdfPurpose,
  remainingPdfBytes: number,
): { frame: Buffer<ArrayBuffer>; frameSha256: string } {
  try {
    const maxBytes = ciphertextLimit(purpose, remainingPdfBytes);
    const { formatVersion, nonce, ciphertext, tag } =
      readEnvelopePayloadFields(payload);
    if (
      formatVersion !== 1 ||
      typeof nonce !== "string" ||
      nonce.length !== 16 ||
      typeof tag !== "string" ||
      tag.length !== 22 ||
      typeof ciphertext !== "string" ||
      ciphertext.length < 2 ||
      ciphertext.length > Math.ceil((maxBytes * 4) / 3)
    ) {
      throw new Error(invalidFrame);
    }

    const nonceBytes = decodeCanonicalBase64Url(nonce);
    const tagBytes = decodeCanonicalBase64Url(tag);
    const ciphertextBytes = decodeCanonicalBase64Url(ciphertext);
    const frame = Buffer.alloc(ciphertextOffset + ciphertextBytes.length);
    header.copy(frame);
    nonceBytes.copy(frame, nonceOffset);
    tagBytes.copy(frame, tagOffset);
    ciphertextBytes.copy(frame, ciphertextOffset);
    return { frame, frameSha256: measureFrame(frame) };
  } catch {
    throw new Error(invalidFrame);
  }
}

/** Decode and measure a private snapshot. Call openEnvelopePayload separately. */
export function decodeStandardPdfFrame(
  input: unknown,
  purpose: StandardPdfPurpose,
  remainingPdfBytes: number,
): { payload: SealedEnvelopePayload; frameSha256: string } {
  try {
    const maxBytes = ciphertextLimit(purpose, remainingPdfBytes);
    const bytes = snapshotPdfBytes(
      input,
      ciphertextOffset + 1,
      ciphertextOffset + maxBytes,
    );
    if (!bytes) {
      throw new Error(invalidFrame);
    }
    const frame = Buffer.from(bytes.buffer);
    if (!frame.subarray(0, nonceOffset).equals(header)) {
      throw new Error(invalidFrame);
    }

    return {
      payload: {
        formatVersion: 1,
        nonce: frame.toString("base64url", nonceOffset, tagOffset),
        ciphertext: frame.toString("base64url", ciphertextOffset),
        tag: frame.toString("base64url", tagOffset, ciphertextOffset),
      },
      frameSha256: measureFrame(frame),
    };
  } catch {
    throw new Error(invalidFrame);
  }
}
