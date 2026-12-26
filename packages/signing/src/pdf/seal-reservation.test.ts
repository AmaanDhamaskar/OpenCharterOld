// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createBlankSealReservation,
  encodeIssuedSealReservation as encode,
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
  PDF_SEAL_TOKEN_LENGTH,
  verifyIssuedSealReservation as verify,
} from "./seal-reservation.ts";

const profile = PDF_SEAL_PROFILE_V1;
const ascii = new TextDecoder();

// The bytes exercise the encoding contract with synthetic inputs.
function syntheticDer() {
  return Uint8Array.of(0x30, 0xab, 0x00, 0xff);
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function syntheticIssuance(der = syntheticDer()) {
  const issuance = await encode(profile, der);
  if (!issuance) {
    throw new Error("Synthetic reservation encoding failed.");
  }
  return issuance;
}

describe("PDF seal reservation", () => {
  it("creates a fresh placeholder with fixed delimiters", () => {
    const blank = createBlankSealReservation();
    expect(PDF_SEAL_DER_CAPACITY).toBe(32_768);
    expect(PDF_SEAL_TOKEN_LENGTH).toBe(65_538);
    expect(blank.length).toBe(65_538);
    expect(ascii.decode(blank)).toBe("<" + "0".repeat(65_536) + ">");
    blank[1] = 0x31;
    expect(createBlankSealReservation()[1]).toBe(0x30);
  });

  it("encodes uppercase ASCII and hashes the entire token", async () => {
    const der = syntheticDer();
    const issuance = await syntheticIssuance(der);
    const { token, tokenSha256 } = issuance;
    expect(issuance.profile).toBe(profile);
    expect(ascii.decode(token)).toBe(
      "<30AB00FF" + "00".repeat(32_768 - der.length) + ">",
    );
    expect(tokenSha256).toBe(sha256(token));
    expect(tokenSha256).not.toBe(sha256(token.subarray(1, -1)));
    expect(await verify(profile, token, der, tokenSha256)).toBe(true);
  });

  it("accepts exact capacity and rejects overflow", async () => {
    const der = new Uint8Array(32_768).fill(0xab);
    const { token, tokenSha256 } = await syntheticIssuance(der);
    expect(ascii.decode(token)).toBe("<" + "AB".repeat(32_768) + ">");
    expect(await verify(profile, token, der, tokenSha256)).toBe(true);
    const overflow = new Uint8Array(32_769).fill(0xab);
    expect(await encode(profile, overflow)).toBeUndefined();
    expect(await verify(profile, token, overflow, tokenSha256)).toBe(false);
  });

  it("keeps the authoring placeholder distinct from issued data", async () => {
    const blank = createBlankSealReservation();
    const zeros = Uint8Array.of(0, 0);
    expect(await encode(profile, new Uint8Array())).toBeUndefined();
    expect(await encode(profile, zeros)).toBeUndefined();
    const blankDigest = sha256(blank);
    expect(await verify(profile, blank, zeros, blankDigest)).toBe(false);
    const der = syntheticDer();
    expect(await verify(profile, blank, der, blankDigest)).toBe(false);
  });

  it.each([
    ["whitespace", 3, 0x20],
    ["lowercase", 3, 0x61],
    ["non-ASCII", 3, 0xff],
    ["nonzero padding", 9, 0x31],
    ["left delimiter", 0, 0x28],
    ["right delimiter", PDF_SEAL_TOKEN_LENGTH - 1, 0x29],
    ["changed DER digit", 1, 0x34],
  ] as const)("rejects %s", async (_, offset, replacement) => {
    const der = syntheticDer();
    const { token } = await syntheticIssuance(der);
    token[offset] = replacement;
    expect(await verify(profile, token, der, sha256(token))).toBe(false);
  });

  it("rejects shortened and extended reservations", async () => {
    const der = syntheticDer();
    const { token } = await syntheticIssuance(der);
    const short = token.subarray(0, -1);
    const long = new Uint8Array(token.length + 1);
    long.set(token);
    for (const slice of [short, long]) {
      expect(await verify(profile, slice, der, sha256(slice))).toBe(false);
    }
  });

  it("requires an authorized profile and receipt", async () => {
    const der = syntheticDer();
    const { token, tokenSha256 } = await syntheticIssuance(der);
    expect(await encode("pdf-seal-v2", der)).toBeUndefined();
    expect(await verify("pdf-seal-v2", token, der, tokenSha256)).toBe(false);
    const badDigests = [
      undefined,
      { tokenSha256 },
      tokenSha256.toUpperCase(),
      tokenSha256.slice(1),
      tokenSha256 + "\n",
      "g".repeat(64),
      "0".repeat(64),
    ];
    for (const digest of badDigests) {
      expect(await verify(profile, token, der, digest)).toBe(false);
    }
  });

  it("binds the exact issuance token", async () => {
    const original = await syntheticIssuance();
    const differentDer = syntheticDer();
    differentDer[2] = 1;
    const different = await syntheticIssuance(differentDer);
    expect(different.tokenSha256).not.toBe(original.tokenSha256);
    const { token, tokenSha256 } = different;
    const originalDigest = original.tokenSha256;
    const matchesOriginal = await verify(
      profile,
      token,
      differentDer,
      originalDigest,
    );
    expect(matchesOriginal).toBe(false);
    expect(await verify(profile, token, differentDer, tokenSha256)).toBe(true);
  });

  it("rejects malformed byte views", async () => {
    const der = syntheticDer();
    const { token, tokenSha256 } = await syntheticIssuance(der);
    const detached = syntheticDer();
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const shared = new Uint8Array(new SharedArrayBuffer(token.length));
    shared.set(token);
    const invalid = [
      detached,
      shared,
      shared.subarray(0, der.length),
      new DataView(der.buffer),
      new Uint8ClampedArray(der),
      new Proxy(der, {}),
      Object.create(Uint8Array.prototype),
      {
        byteLength: der.length,
        buffer: der.buffer,
        [Symbol.toStringTag]: "Uint8Array",
      },
    ];
    for (const input of invalid) {
      expect(await encode(profile, input)).toBeUndefined();
      expect(await verify(profile, input, der, tokenSha256)).toBe(false);
      expect(await verify(profile, token, input, tokenSha256)).toBe(false);
    }
  });

  it("snapshots exact views using native byte metadata", async () => {
    const der = syntheticDer();
    const paddedDer = Uint8Array.of(0xff, ...der, 0xff);
    const derView = paddedDer.subarray(1, -1);
    const unexpectedRead = () => {
      throw new Error("Read shadowed byte metadata.");
    };
    Object.defineProperties(derView, {
      buffer: { get: unexpectedRead },
      byteLength: { get: unexpectedRead },
      length: { get: unexpectedRead },
      constructor: { get: unexpectedRead },
      [Symbol.iterator]: { get: unexpectedRead },
      [Symbol.toStringTag]: { get: unexpectedRead },
    });

    const pendingIssuance = syntheticIssuance(derView);
    paddedDer.fill(0);
    const { token, tokenSha256 } = await pendingIssuance;

    const historicalToken = await syntheticIssuance(der);
    expect(tokenSha256).toBe(historicalToken.tokenSha256);
    const file = new Uint8Array(token.length + 2).fill(0xff);
    file.set(token, 1);
    const fileSlice = file.subarray(1, -1);
    const pendingVerification = verify(profile, fileSlice, der, tokenSha256);
    file.fill(0);
    der.fill(0);
    expect(await pendingVerification).toBe(true);
  });
});
