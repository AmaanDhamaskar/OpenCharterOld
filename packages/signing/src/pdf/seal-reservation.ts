// SPDX-License-Identifier: AGPL-3.0-or-later

import { snapshotPdfBytes } from "./bytes.ts";

export const PDF_SEAL_PROFILE_V1 = "pdf-seal-v1";
export const PDF_SEAL_DER_CAPACITY = 32_768;
export const PDF_SEAL_TOKEN_LENGTH = 2 * PDF_SEAL_DER_CAPACITY + 2;

const uppercaseHex = "0123456789ABCDEF";

export type IssuedSealReservation = Readonly<{
  profile: typeof PDF_SEAL_PROFILE_V1;
  token: Uint8Array<ArrayBuffer>;
  tokenSha256: string;
}>;

/** Create the all-zero authoring placeholder, including both delimiters. */
export function createBlankSealReservation(): Uint8Array<ArrayBuffer> {
  const token = new Uint8Array(PDF_SEAL_TOKEN_LENGTH).fill(0x30);
  token[0] = 0x3c;
  token[token.length - 1] = 0x3e;
  return token;
}

function serializeIssuedToken(
  validatedDer: unknown,
): Uint8Array<ArrayBuffer> | undefined {
  const der = snapshotPdfBytes(validatedDer, 1, PDF_SEAL_DER_CAPACITY);
  if (!der || der.every((byte) => byte === 0)) {
    return undefined;
  }

  const token = createBlankSealReservation();
  for (let index = 0; index < der.length; index += 1) {
    const byte = der[index];
    const offset = 1 + index * 2;
    token[offset] = uppercaseHex.charCodeAt(byte >>> 4);
    token[offset + 1] = uppercaseHex.charCodeAt(byte & 0x0f);
  }
  return token;
}

async function digestToken(token: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", token);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Encode the issuer's separately validated DER and commit the exact token bytes. */
export async function encodeIssuedSealReservation(
  profile: unknown,
  validatedDer: unknown,
): Promise<IssuedSealReservation | undefined> {
  if (profile !== PDF_SEAL_PROFILE_V1) {
    return undefined;
  }
  const token = serializeIssuedToken(validatedDer);
  if (!token) {
    return undefined;
  }
  return { profile, token, tokenSha256: await digestToken(token) };
}

/** Check a raw file slice against the validated DER and a trusted issuance digest. */
export async function verifyIssuedSealReservation(
  profile: unknown,
  fileSlice: unknown,
  validatedDer: unknown,
  expectedTokenSha256: unknown,
): Promise<boolean> {
  if (
    profile !== PDF_SEAL_PROFILE_V1 ||
    typeof expectedTokenSha256 !== "string" ||
    expectedTokenSha256.length !== 64 ||
    !/^[0-9a-f]{64}$/.test(expectedTokenSha256)
  ) {
    return false;
  }

  const token = snapshotPdfBytes(
    fileSlice,
    PDF_SEAL_TOKEN_LENGTH,
    PDF_SEAL_TOKEN_LENGTH,
  );
  if (!token) {
    return false;
  }

  // Exact equality checks the delimiters, uppercase ASCII digits, and zero padding
  // after the DER boundary supplied by the independent CMS validator.
  const canonical = serializeIssuedToken(validatedDer);
  return (
    canonical !== undefined &&
    token.every((byte, index) => byte === canonical[index]) &&
    (await digestToken(token)) === expectedTokenSha256
  );
}
