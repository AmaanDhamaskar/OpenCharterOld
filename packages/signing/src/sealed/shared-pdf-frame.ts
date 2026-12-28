// SPDX-License-Identifier: AGPL-3.0-or-later

import { pdfProcessingLimits } from "../pdf/limits.ts";
import { boundedBytes, recordData } from "./browser-data.ts";
import type {
  SealedSharedPdfContext,
  SealedSharedPdfPayload,
} from "./payloads.ts";
import {
  sharedPdfPayloadLimits,
  sharedPdfVersion,
} from "./shared-pdf-profile.ts";

type SealedPdfPurpose = SealedSharedPdfContext["purpose"];

// OCSL, frame version 2. The GCM tag is already appended to T20 ciphertext.
const header = Uint8Array.of(0x4f, 0x43, 0x53, 0x4c, sharedPdfVersion);
const nonceBytes = 12;
const tagBytes = 16;
const ciphertextOffset = header.length + nonceBytes;
const frameOverhead = ciphertextOffset + tagBytes;
const invalidFrame = "Invalid sealed PDF storage frame.";

function plaintextLimit(
  purpose: SealedPdfPurpose,
  remainingPdfBytes: number,
): number {
  if (
    typeof purpose !== "string" ||
    !Object.hasOwn(sharedPdfPayloadLimits, purpose) ||
    !Number.isSafeInteger(remainingPdfBytes) ||
    remainingPdfBytes < 1
  ) {
    throw new Error(invalidFrame);
  }
  const artifactLimit =
    purpose === "document"
      ? pdfProcessingLimits.sourceBytesPerDocument
      : pdfProcessingLimits.sealedBytesPerArtifact;
  return Math.min(
    sharedPdfPayloadLimits[purpose],
    artifactLimit,
    pdfProcessingLimits.bytesPerSet,
    remainingPdfBytes,
  );
}

async function measureFrame(frame: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", frame));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"));
  return hex.join("");
}

/** Serialize the exact T20 wrapper under the independently authorized budget. */
export async function encodeSealedPdfFrame(
  input: unknown,
  purpose: SealedPdfPurpose,
  remainingPdfBytes: number,
): Promise<{ frame: Uint8Array<ArrayBuffer>; frameSha256: string }> {
  try {
    const maxBytes = plaintextLimit(purpose, remainingPdfBytes);
    const fields = recordData(input, 3);
    if (
      !Object.hasOwn(fields, "version") ||
      !Object.hasOwn(fields, "nonce") ||
      !Object.hasOwn(fields, "ciphertext") ||
      fields.version !== sharedPdfVersion
    ) {
      throw new Error(invalidFrame);
    }
    const nonce = boundedBytes(fields.nonce, nonceBytes, nonceBytes);
    const ciphertext = boundedBytes(
      fields.ciphertext,
      tagBytes + 1,
      maxBytes + tagBytes,
    );

    const frame = new Uint8Array(ciphertextOffset + ciphertext.byteLength);
    frame.set(header);
    frame.set(nonce, header.length);
    frame.set(ciphertext, ciphertextOffset);
    return { frame, frameSha256: await measureFrame(frame) };
  } catch {
    throw new Error(invalidFrame);
  }
}

/** Decode and measure a private snapshot for a separate authenticated T20 open. */
export async function decodeSealedPdfFrame(
  input: unknown,
  purpose: SealedPdfPurpose,
  remainingPdfBytes: number,
): Promise<{ payload: SealedSharedPdfPayload; frameSha256: string }> {
  try {
    const maxBytes = plaintextLimit(purpose, remainingPdfBytes);
    const bytes = boundedBytes(
      input,
      frameOverhead + 1,
      frameOverhead + maxBytes,
    );
    if (!header.every((byte, index) => bytes[index] === byte)) {
      throw new Error(invalidFrame);
    }

    const frame = bytes.slice();
    try {
      const frameSha256 = await measureFrame(frame);
      return {
        payload: {
          version: sharedPdfVersion,
          nonce: frame.slice(header.length, ciphertextOffset),
          ciphertext: frame.slice(ciphertextOffset),
        },
        frameSha256,
      };
    } finally {
      frame.fill(0);
    }
  } catch {
    throw new Error(invalidFrame);
  }
}
