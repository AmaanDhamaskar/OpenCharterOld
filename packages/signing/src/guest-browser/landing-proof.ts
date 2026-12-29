// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createHmac,
  createSecretKey,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  encodedSecret,
  landingFamily,
  secretBytes,
  time,
} from "./contracts.ts";

const format = "gl1";
const maxLifetimeMs = 5 * 60 * 1000;
const invalidKey = "Invalid guest landing proof configuration.";
const invalidIssue = "Unable to issue guest landing proof.";
const keyEncoding = /^[A-Za-z0-9+/]{43}=$/;
// Includes two 16-digit safe integers and a six-byte family.
const maxProofLength = 132;

const configuration = closed({
  origin: canonicalOrigin,
  keyVersion: z.int().positive(),
});
const issuance = closed({ family: landingFamily, expiresAt: time, now: time });
const verification = closed({
  family: landingFamily,
  proof: z.string().max(maxProofLength),
  now: time,
});
const claims = z.tuple([
  z.literal(format),
  z.string().max(16),
  landingFamily,
  z.string().max(16),
  encodedSecret,
  encodedSecret,
]);

function readKey() {
  const configured = process.env.APP_SIGNING_GUEST_LANDING_KEY;
  if (
    !configured ||
    configured.length !== 44 ||
    !keyEncoding.test(configured)
  ) {
    throw new Error(invalidKey);
  }

  const bytes = Buffer.from(configured, "base64");
  try {
    if (
      bytes.length !== secretBytes ||
      bytes.toString("base64") !== configured
    ) {
      throw new Error(invalidKey);
    }
    return createSecretKey(bytes);
  } catch {
    throw new Error(invalidKey);
  } finally {
    bytes.fill(0);
  }
}

function withinLifetime(expiresAt: number, now: number) {
  return now < expiresAt && expiresAt - now <= maxLifetimeMs;
}

/** Load the active shell proof key in the broker. */
export function loadGuestLandingProofs(config: unknown) {
  const settings = configuration.safeParse(config);
  if (!settings.success) throw new Error(invalidKey);
  const { origin, keyVersion } = settings.data;
  const key = readKey();
  const versionText = String(keyVersion);

  function mac(family: string, expiresAt: number, nonce: string) {
    const input = [
      "opencharter:signing:guest-landing",
      format,
      keyVersion,
      origin,
      "start",
      family,
      expiresAt,
      nonce,
    ];
    return createHmac("sha256", key).update(JSON.stringify(input)).digest();
  }

  function issue(input: unknown) {
    const parsed = issuance.safeParse(input);
    if (!parsed.success) throw new Error(invalidIssue);
    const { family, expiresAt, now } = parsed.data;
    if (!withinLifetime(expiresAt, now)) throw new Error(invalidIssue);

    try {
      const nonce = randomBytes(secretBytes).toString("base64url");
      const tag = mac(family, expiresAt, nonce).toString("base64url");
      return [format, versionText, family, expiresAt, nonce, tag].join(".");
    } catch {
      throw new Error(invalidIssue);
    }
  }

  function verify(input: unknown): boolean {
    const parsed = verification.safeParse(input);
    if (!parsed.success) return false;
    const { family, now, proof } = parsed.data;
    const fields = claims.safeParse(proof.split("."));
    if (!fields.success) return false;
    const [, version, proofFamily, expiry, nonce, tag] = fields.data;
    if (version !== versionText || proofFamily !== family) return false;

    const expiresAt = time.safeParse(Number(expiry));
    if (
      !expiresAt.success ||
      String(expiresAt.data) !== expiry ||
      !withinLifetime(expiresAt.data, now)
    ) {
      return false;
    }
    try {
      return timingSafeEqual(
        mac(family, expiresAt.data, nonce),
        Buffer.from(tag, "base64url"),
      );
    } catch {
      return false;
    }
  }

  return { origin, authority: new URL(origin).host, issue, verify };
}
