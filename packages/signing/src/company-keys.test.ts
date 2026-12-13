// SPDX-License-Identifier: AGPL-3.0-or-later

/// <reference lib="es2024.arraybuffer" />

import { Buffer } from "node:buffer";
import { Decipheriv, randomBytes, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateCompanyKey,
  loadMasterKey,
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentEncryptionContext,
} from "./index.ts";

const companyId = "c3e77136-da77-4ff5-b92a-6a9e9aa998c3";
const otherCompanyId = "d85fb06a-29d1-4dee-aa76-c493169f68cc";
const envKey = "APP_ENCRYPTION_KEY";

function modifiedBytes(value: string): string {
  const bytes = Buffer.from(value, "base64url");
  bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
  return bytes.toString("base64url");
}

function expectClearedProvisionalKey(bytes: unknown): void {
  expect(
    Buffer.isBuffer(bytes) &&
      bytes.byteLength === 32 &&
      bytes.every((byte) => byte === 0),
    "Expected the provisional key buffer to be cleared.",
  ).toBe(true);
}

describe("company key wrapping", () => {
  beforeEach(() => {
    vi.stubEnv(envKey, randomBytes(32).toString("base64"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips a company key through a JSON envelope with a canonical tenant UUID", () => {
    const wrapper = loadMasterKey();
    const companyKey = generateCompanyKey();
    const envelope = wrapper.wrapCompanyKey(
      companyId.toUpperCase(),
      companyKey,
    );
    const storedEnvelope: unknown = JSON.parse(JSON.stringify(envelope));

    expect(envelope).toMatchObject({ formatVersion: 1, masterKeyVersion: 1 });
    expect(
      loadMasterKey()
        .unwrapCompanyKey(companyId, storedEnvelope)
        .equals(companyKey),
    ).toBe(true);
  });

  it("clears provisional key bytes and round-trips offset Uint8Array and Buffer views through document encryption", () => {
    const wrapper = loadMasterKey();
    const companyKey = generateCompanyKey();
    const context: DocumentEncryptionContext = {
      companyId,
      documentId: randomUUID(),
      versionId: randomUUID(),
      purpose: "original",
    };
    const plaintext = Buffer.from("Synthetic document");

    for (const backing of [new Uint8Array(40), Buffer.alloc(40)]) {
      const view = backing.subarray(3, 35);
      view.set(companyKey);

      const wrapped = wrapper.wrapCompanyKey(companyId, view);
      using update = vi.spyOn(Decipheriv.prototype, "update");
      const unwrapped = wrapper.unwrapCompanyKey(companyId, wrapped);
      expectClearedProvisionalKey(update.mock.results[0]?.value);
      const sealed = sealDocumentPayload(view, context, plaintext);

      expect(unwrapped.equals(companyKey)).toBe(true);
      expect(
        openDocumentPayload(unwrapped, context, sealed).equals(plaintext),
      ).toBe(true);
    }
  });

  it.each([31, 33])(
    "rejects %i native bytes when the byteLength property reports 32",
    (length) => {
      const wrapper = loadMasterKey();
      const view = new Uint8Array(length);
      Object.defineProperty(view, "byteLength", { value: 32 });

      expect(() => wrapper.wrapCompanyKey(companyId, view)).toThrow(
        "Unable to wrap company key.",
      );
    },
  );

  it("rejects a detached company key view", () => {
    const wrapper = loadMasterKey();
    const backing = new ArrayBuffer(32);
    const view = new Uint8Array(backing);
    Object.defineProperty(view, "byteLength", { value: 32 });
    backing.transfer();

    expect(() => wrapper.wrapCompanyKey(companyId, view)).toThrow(
      "Unable to wrap company key.",
    );
  });

  it("rejects a company key view whose backing buffer shrinks out of bounds", () => {
    const wrapper = loadMasterKey();
    const backing = new ArrayBuffer(33, { maxByteLength: 33 });
    const view = new Uint8Array(backing, 1, 32);
    Object.defineProperty(view, "byteLength", { value: 32 });
    backing.resize(32);

    expect(() => wrapper.wrapCompanyKey(companyId, view)).toThrow(
      "Unable to wrap company key.",
    );
  });

  it("generates independent company keys and uses a fresh nonce for every wrap", () => {
    const wrapper = loadMasterKey();
    const companyKey = generateCompanyKey();
    const secondKey = generateCompanyKey();
    const firstWrap = wrapper.wrapCompanyKey(companyId, companyKey);
    const secondWrap = wrapper.wrapCompanyKey(companyId, companyKey);

    expect(companyKey.byteLength).toBe(32);
    expect(secondKey.byteLength).toBe(32);
    expect(secondKey.equals(companyKey)).toBe(false);
    expect(firstWrap.nonce !== secondWrap.nonce).toBe(true);
    expect(firstWrap.ciphertext !== secondWrap.ciphertext).toBe(true);
    expect(
      wrapper.unwrapCompanyKey(companyId, secondWrap).equals(companyKey),
    ).toBe(true);
  });

  it("rejects an envelope presented under another company", () => {
    const wrapper = loadMasterKey();
    const envelope = wrapper.wrapCompanyKey(companyId, generateCompanyKey());

    expect(() => wrapper.unwrapCompanyKey(otherCompanyId, envelope)).toThrow(
      "Unable to unwrap company key.",
    );
  });

  it("rejects the wrong master key even when the version matches", () => {
    const envelope = loadMasterKey().wrapCompanyKey(
      companyId,
      generateCompanyKey(),
    );
    vi.stubEnv(envKey, randomBytes(32).toString("base64"));

    expect(() => loadMasterKey().unwrapCompanyKey(companyId, envelope)).toThrow(
      "Unable to unwrap company key.",
    );
  });

  it("rewraps a company key with a new master key and version", () => {
    const oldWrapper = loadMasterKey();
    const companyKey = generateCompanyKey();
    const oldEnvelope = oldWrapper.wrapCompanyKey(companyId, companyKey);
    vi.stubEnv(envKey, randomBytes(32).toString("base64"));

    const newWrapper = loadMasterKey(2);
    const newEnvelope = newWrapper.wrapCompanyKey(
      companyId,
      oldWrapper.unwrapCompanyKey(companyId, oldEnvelope),
    );

    expect(newEnvelope.masterKeyVersion).toBe(2);
    expect(
      newWrapper.unwrapCompanyKey(companyId, newEnvelope).equals(companyKey),
    ).toBe(true);
    expect(() => oldWrapper.unwrapCompanyKey(companyId, newEnvelope)).toThrow(
      "Unable to unwrap company key.",
    );
  });

  it("authenticates the master key version even when two wrappers hold the same key", () => {
    const envelope = loadMasterKey().wrapCompanyKey(
      companyId,
      generateCompanyKey(),
    );
    const wrapper = loadMasterKey(2);

    expect(() => wrapper.unwrapCompanyKey(companyId, envelope)).toThrow(
      "Unable to unwrap company key.",
    );
    expect(() =>
      wrapper.unwrapCompanyKey(companyId, { ...envelope, masterKeyVersion: 2 }),
    ).toThrow("Unable to unwrap company key.");
  });

  it.each(["nonce", "ciphertext", "tag"] as const)(
    "detects tampering with the %s",
    (field) => {
      const wrapper = loadMasterKey();
      const envelope = wrapper.wrapCompanyKey(companyId, generateCompanyKey());
      const tampered = { ...envelope, [field]: modifiedBytes(envelope[field]) };

      expect(() => wrapper.unwrapCompanyKey(companyId, tampered)).toThrow(
        "Unable to unwrap company key.",
      );
    },
  );

  it("clears provisional key bytes when the authentication tag is invalid", () => {
    const wrapper = loadMasterKey();
    const envelope = wrapper.wrapCompanyKey(companyId, generateCompanyKey());
    const tampered = { ...envelope, tag: modifiedBytes(envelope.tag) };
    using update = vi.spyOn(Decipheriv.prototype, "update");

    expect(() => wrapper.unwrapCompanyKey(companyId, tampered)).toThrow(
      "Unable to unwrap company key.",
    );
    expectClearedProvisionalKey(update.mock.results[0]?.value);
  });

  it("rejects malformed company IDs, company keys and envelopes", () => {
    const wrapper = loadMasterKey();
    const companyKey = generateCompanyKey();
    const envelope = wrapper.wrapCompanyKey(companyId, companyKey);
    const malformedEnvelopes = [
      null,
      [],
      {},
      { ...envelope, formatVersion: 2 },
      { ...envelope, masterKeyVersion: 0 },
      { ...envelope, masterKeyVersion: "1" },
      { ...envelope, nonce: null },
      { ...envelope, nonce: " ".repeat(16) },
      { ...envelope, ciphertext: envelope.ciphertext + "=" },
      { ...envelope, tag: envelope.tag.slice(1) },
      { ...envelope, companyId },
    ];

    expect(() => wrapper.wrapCompanyKey("invalid", companyKey)).toThrow(
      "Unable to wrap company key.",
    );
    expect(() => wrapper.wrapCompanyKey(companyId, new Uint8Array(31))).toThrow(
      "Unable to wrap company key.",
    );
    expect(() => wrapper.unwrapCompanyKey("invalid", envelope)).toThrow(
      "Unable to unwrap company key.",
    );

    for (const malformed of malformedEnvelopes) {
      expect(() => wrapper.unwrapCompanyKey(companyId, malformed)).toThrow(
        "Unable to unwrap company key.",
      );
    }
  });

  it("rejects missing or malformed environment keys and invalid master key versions", () => {
    for (const value of [
      undefined,
      "",
      "invalid",
      randomBytes(31).toString("base64"),
      randomBytes(32).toString("base64url"),
    ]) {
      vi.stubEnv(envKey, value);
      expect(() => loadMasterKey()).toThrow(
        "APP_ENCRYPTION_KEY must be 32 bytes encoded as canonical base64.",
      );
    }

    for (const version of [0, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => loadMasterKey(version)).toThrow(
        "Invalid master key version.",
      );
    }
  });

  it("keeps rejected values and underlying errors out of error output", () => {
    const rejectedValue = randomBytes(32).toString("hex");
    const wrapper = loadMasterKey();
    const envelope = wrapper.wrapCompanyKey(companyId, generateCompanyKey());
    vi.stubEnv(envKey, rejectedValue);

    const attempts = [
      [
        () => loadMasterKey(),
        "APP_ENCRYPTION_KEY must be 32 bytes encoded as canonical base64.",
      ],
      [
        () => wrapper.wrapCompanyKey(rejectedValue, generateCompanyKey()),
        "Unable to wrap company key.",
      ],
      [
        () =>
          wrapper.unwrapCompanyKey(companyId, {
            ...envelope,
            ciphertext: rejectedValue,
          }),
        "Unable to unwrap company key.",
      ],
      [
        () =>
          wrapper.unwrapCompanyKey(companyId, {
            get formatVersion() {
              throw new Error(rejectedValue);
            },
          }),
        "Unable to unwrap company key.",
      ],
    ] as const;

    for (const [attempt, message] of attempts) {
      const error = captureError(attempt);
      expect(error.message).toBe(message);
      expect(error.cause).toBeUndefined();
      expect(inspect(error).includes(rejectedValue)).toBe(false);
    }
  });
});

function captureError(attempt: () => unknown): Error {
  try {
    attempt();
  } catch (error) {
    if (error instanceof Error) return error;
  }

  throw new Error("Expected the operation to fail with an Error.");
}
