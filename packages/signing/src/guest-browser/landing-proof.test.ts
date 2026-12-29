// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestLandingProofs } from "./landing-proof.ts";

const keySetting = "APP_SIGNING_GUEST_LANDING_KEY";
const key = Buffer.alloc(32, 17);
const config = { origin: "https://guest.example.test:8443", keyVersion: 1 };
const now = Date.UTC(2026, 11, 28, 12);
const expiresAt = now + 300_000;
const signer = { family: "signer", expiresAt, now };

beforeEach(() => {
  vi.stubEnv(keySetting, key.toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("guest landing proofs", () => {
  it.each(["signer", "viewer"])("issues a canonical %s proof", (family) => {
    const proofs = loadGuestLandingProofs(config);
    const input = { family, expiresAt, now };
    const proof = proofs.issue(input);
    const [format, version, claimedFamily, expiry, nonce, tag] =
      proof.split(".");
    expect([format, version, claimedFamily, expiry]).toEqual([
      "gl1",
      "1",
      family,
      String(expiresAt),
    ]);
    const bytes = Buffer.from(nonce, "base64url");
    expect(bytes.byteLength).toBe(32);
    expect(bytes.toString("base64url")).toBe(nonce);
    expect(tag).toBe(
      createHmac("sha256", key)
        .update(
          JSON.stringify([
            "opencharter:signing:guest-landing",
            "gl1",
            1,
            config.origin,
            "start",
            family,
            expiresAt,
            nonce,
          ]),
        )
        .digest("base64url"),
    );
    expect(proofs.issue(input).split(".")[4]).not.toBe(nonce);
    expect(proofs.verify({ family, proof, now })).toBe(true);
  });

  it.each([
    "http://guest.example.test",
    "https://Guest.example.test",
    "https://guest.example.test/",
    "https://guest.example.test:443",
    "https://guest.example.test:08443",
    "https://guest.example.test/%2e",
    "https://user@guest.example.test",
    "https://guest.example.test?x=1",
  ])("requires a canonical HTTPS config (%s)", (origin) => {
    expect(() => loadGuestLandingProofs({ ...config, origin })).toThrow(
      "Invalid guest landing proof configuration.",
    );
  });

  it("fails closed on invalid key settings without loading worker keys", () => {
    for (const keyVersion of [0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => loadGuestLandingProofs({ ...config, keyVersion })).toThrow(
        "Invalid guest landing proof configuration.",
      );
    }
    vi.stubEnv("APP_SIGNING_GUEST_KEY", key.toString("base64"));
    vi.stubEnv("APP_SIGNING_GUEST_PROOF_KEY", key.toString("base64"));
    const canonical = key.toString("base64");
    for (const value of [
      undefined,
      canonical.trimEnd() + " ",
      canonical.slice(0, -2) + "F=",
      canonical.slice(0, -1),
    ]) {
      vi.stubEnv(keySetting, value);
      expect(() => loadGuestLandingProofs(config)).toThrow(
        "Invalid guest landing proof configuration.",
      );
    }
  });

  it("pins origin and port, family, version and the active key", () => {
    const original = loadGuestLandingProofs(config);
    const proof = original.issue(signer);
    const input = { family: signer.family, proof, now };
    expect(original.verify({ ...input, family: "viewer" })).toBe(false);
    for (const settings of [
      { ...config, origin: "https://other.example.test:8443" },
      { ...config, origin: "https://guest.example.test" },
      { ...config, keyVersion: 2 },
    ]) {
      expect(loadGuestLandingProofs(settings).verify(input)).toBe(false);
    }

    vi.stubEnv(keySetting, Buffer.alloc(32, 23).toString("base64"));
    const rotation = loadGuestLandingProofs({ ...config, keyVersion: 2 });
    expect(rotation.verify(input)).toBe(false);
    const freshProof = rotation.issue(signer);
    expect(rotation.verify({ ...input, proof: freshProof })).toBe(true);
    expect(loadGuestLandingProofs(config).verify(input)).toBe(false);
  });

  it("checks exclusive expiry and a five-minute ceiling", () => {
    const proofs = loadGuestLandingProofs(config);
    const proof = proofs.issue(signer);
    for (const [at, allowed] of [
      [now - 1, false],
      [now, true],
      [expiresAt - 1, true],
      [expiresAt, false],
      [expiresAt + 1, false],
    ] as const) {
      expect(proofs.verify({ family: signer.family, proof, now: at })).toBe(
        allowed,
      );
    }
    for (const expiry of [now, now - 1, expiresAt + 1, Infinity, now + 0.5]) {
      expect(() => proofs.issue({ ...signer, expiresAt: expiry })).toThrow(
        "Unable to issue guest landing proof.",
      );
    }
  });

  it("denies noncanonical or changed claims and tags", () => {
    const proofs = loadGuestLandingProofs(config);
    const proof = proofs.issue(signer);
    const [format, version, family, expiry, nonce, tag] = proof.split(".");
    const altered = (value: string) =>
      (value[0] === "A" ? "B" : "A") + value.slice(1);
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const noncanonical = (value: string) => {
      const last = alphabet.indexOf(value.slice(-1));
      return value.slice(0, -1) + alphabet[last + 1];
    };

    for (const fields of [
      ["gc1", version, family, expiry, nonce, tag],
      [format, "01", family, expiry, nonce, tag],
      [format, version, family, "0" + expiry, nonce, tag],
      [format, version, family, String(expiresAt - 1), nonce, tag],
      [format, version, family, expiry, altered(nonce), tag],
      [format, version, family, expiry, nonce, altered(tag)],
      [format, version, family, expiry, noncanonical(nonce), tag],
      [format, version, family, expiry, nonce, noncanonical(tag)],
      [format, version, family, expiry, nonce + "=", tag],
      [format, version, family, expiry, nonce, tag + "\n"],
      [format, version, family, expiry, nonce, tag, "extra"],
    ]) {
      expect(proofs.verify({ family, proof: fields.join("."), now })).toBe(
        false,
      );
    }
  });

  it("keeps configuration and proof inputs closed and data-only", () => {
    const proofs = loadGuestLandingProofs(config);
    const getter = vi.fn(() => signer.family);
    const trap = vi.fn(() => ["family"]);
    const proxy = new Proxy(signer, { ownKeys: trap });
    const input = { family: signer.family, proof: proofs.issue(signer), now };
    for (const issueInput of [
      { ...signer, companyId: "synthetic" },
      {
        ...signer,
        get family() {
          return getter();
        },
      },
      { ...signer, [Symbol("extra")]: true },
      Object.create(signer),
      proxy,
    ]) {
      expect(() => proofs.issue(issueInput)).toThrow(
        "Unable to issue guest landing proof.",
      );
    }
    expect(proofs.verify({ ...input, now: "0" })).toBe(false);
    expect(proofs.verify({ ...input, code: "" })).toBe(false);
    expect(proofs.verify({ ...input, proof: proxy })).toBe(false);
    const invalidConfig = { ...config, key: key.toString("base64") };
    expect(() => loadGuestLandingProofs(invalidConfig)).toThrow(
      "Invalid guest landing proof configuration.",
    );
    expect(getter).not.toHaveBeenCalled();
    expect(trap).not.toHaveBeenCalled();
  });
});
