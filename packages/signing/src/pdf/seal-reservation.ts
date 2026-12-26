// SPDX-License-Identifier: AGPL-3.0-or-later

export const PDF_SEAL_PROFILE_V1 = "pdf-seal-v1";
export const PDF_SEAL_DER_CAPACITY = 32_768;
export const PDF_SEAL_TOKEN_LENGTH = 2 * PDF_SEAL_DER_CAPACITY + 2;

const uppercaseHex = "0123456789ABCDEF";
const viewPrototype = Uint8Array.prototype;

export type IssuedSealReservation = Readonly<{
  profile: typeof PDF_SEAL_PROFILE_V1;
  token: Uint8Array<ArrayBuffer>;
  tokenSha256: string;
}>;

function snapshotBytes(
  input: unknown,
  minimumLength: number,
  maximumLength: number,
): Uint8Array<ArrayBuffer> | undefined {
  if (
    !ArrayBuffer.isView(input) ||
    Reflect.get(viewPrototype, Symbol.toStringTag, input) !== "Uint8Array"
  ) {
    return undefined;
  }

  // The intrinsic accessors ignore shadowed properties. Detached and out-of-bounds
  // views report zero length, which is below both callers' minimums.
  const length = Reflect.get(viewPrototype, "byteLength", input) as number;
  if (length < minimumLength || length > maximumLength) {
    return undefined;
  }
  const buffer = Reflect.get(viewPrototype, "buffer", input) as ArrayBuffer;
  try {
    // Only ordinary ArrayBuffer storage admits a stable copy. The typed-array
    // constructor copies the exact view without invoking a user-supplied iterator.
    Reflect.get(ArrayBuffer.prototype, "byteLength", buffer);
    return new Uint8Array(input as Uint8Array);
  } catch {
    return undefined;
  }
}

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
  const der = snapshotBytes(validatedDer, 1, PDF_SEAL_DER_CAPACITY);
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

  const token = snapshotBytes(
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
