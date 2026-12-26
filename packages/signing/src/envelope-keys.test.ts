// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { Cipheriv, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentEncryptionContext,
} from "./document-payloads.ts";
import {
  generateWrappedEnvelopeKey,
  unwrapEnvelopeKey,
  type EnvelopeKeyContext,
} from "./envelope-keys.ts";

const context: EnvelopeKeyContext = {
  mode: "standard",
  companyId: randomUUID(),
  envelopeId: randomUUID(),
  keyVersion: 1,
};
const generateError = /^Unable to generate wrapped envelope key\.$/;
const unwrapError = /^Unable to unwrap envelope key\.$/;

describe("standard envelope keys", () => {
  let companyKey: Buffer;
  let generated: ReturnType<typeof generateWrappedEnvelopeKey>;

  beforeEach(() => {
    companyKey = generateCompanyKey();
    generated = generateWrappedEnvelopeKey(companyKey, context);
  });

  afterEach(() => {
    generated?.envelopeKey.fill(0);
    companyKey?.fill(0);
  });

  it("generates independent keys and nonces even for the same context", () => {
    const second = generateWrappedEnvelopeKey(companyKey, context);
    try {
      expect(generated.envelopeKey.length).toBe(32);
      expect(second.envelopeKey.length).toBe(32);
      expect(generated.envelopeKey.equals(second.envelopeKey)).toBe(false);
      const sameNonce = generated.wrappedKey.nonce === second.wrappedKey.nonce;
      expect(sameNonce).toBe(false);
    } finally {
      second.envelopeKey.fill(0);
    }
  });

  it("round-trips JSON with canonical GUIDs and fresh output", () => {
    const keyView = new Uint8Array(
      companyKey.buffer,
      companyKey.byteOffset,
      companyKey.byteLength,
    );
    const stored: unknown = JSON.parse(JSON.stringify(generated.wrappedKey));
    const opened = unwrapEnvelopeKey(
      keyView,
      {
        ...context,
        companyId: context.companyId.toUpperCase(),
        envelopeId: context.envelopeId.toUpperCase(),
      },
      stored,
    );
    try {
      expect(opened.equals(generated.envelopeKey)).toBe(true);
      opened.fill(0);
      const reopened = unwrapEnvelopeKey(companyKey, context, stored);
      try {
        expect(reopened.equals(generated.envelopeKey)).toBe(true);
        expect(opened.equals(reopened)).toBe(false);
      } finally {
        reopened.fill(0);
      }
    } finally {
      opened.fill(0);
    }
  });

  it("accepts the upper bound for key versions", () => {
    const lastVersion = { ...context, keyVersion: Number.MAX_SAFE_INTEGER };
    const second = generateWrappedEnvelopeKey(companyKey, lastVersion);
    try {
      const opened = unwrapEnvelopeKey(
        companyKey,
        lastVersion,
        second.wrappedKey,
      );
      try {
        expect(opened.equals(second.envelopeKey)).toBe(true);
      } finally {
        opened.fill(0);
      }
    } finally {
      second.envelopeKey.fill(0);
    }
  });

  it("rejects company, envelope, version and key substitutions", () => {
    const otherCompanyKey = generateCompanyKey();
    try {
      for (const alternative of [
        { ...context, companyId: randomUUID() },
        { ...context, envelopeId: randomUUID() },
        { ...context, keyVersion: 2 },
      ]) {
        expect(() =>
          unwrapEnvelopeKey(companyKey, alternative, generated.wrappedKey),
        ).toThrow(unwrapError);
      }
      expect(() =>
        unwrapEnvelopeKey(otherCompanyKey, context, generated.wrappedKey),
      ).toThrow(unwrapError);
    } finally {
      otherCompanyKey.fill(0);
    }
  });

  it("rejects cross-purpose substitution under the same company key", () => {
    const documentContext: DocumentEncryptionContext = {
      companyId: context.companyId,
      documentId: context.envelopeId,
      versionId: randomUUID(),
      purpose: "original",
    };
    const sealedDocument = sealDocumentPayload(
      companyKey,
      documentContext,
      new Uint8Array(32),
    );

    expect(() =>
      unwrapEnvelopeKey(companyKey, context, sealedDocument),
    ).toThrow(unwrapError);
    expect(() =>
      openDocumentPayload(companyKey, documentContext, generated.wrappedKey),
    ).toThrow(/^Unable to open document payload\.$/);
  });

  it("rejects sealed mode, unsupported versions and malformed context", () => {
    const { mode, ...withoutMode } = context;
    const malformed: unknown[] = [
      null,
      withoutMode,
      Object.setPrototypeOf({ ...withoutMode }, { mode }),
      { ...context, mode: "sealed" },
      { ...context, companyId: "invalid" },
      { ...context, envelopeId: context.envelopeId + "\n" },
      { ...context, keyVersion: 0 },
      { ...context, keyVersion: -1 },
      { ...context, keyVersion: 1.5 },
      { ...context, keyVersion: "1" },
      { ...context, keyVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...context, [Symbol("extra")]: true },
    ];
    for (const invalid of malformed) {
      expect(() =>
        generateWrappedEnvelopeKey(companyKey, invalid as EnvelopeKeyContext),
      ).toThrow(generateError);
      expect(() =>
        unwrapEnvelopeKey(
          companyKey,
          invalid as EnvelopeKeyContext,
          generated.wrappedKey,
        ),
      ).toThrow(unwrapError);
    }
  });

  it("rejects malformed, noncanonical and truncated wraps", () => {
    const wrapped = generated.wrappedKey;
    const { tag, ...withoutTag } = wrapped;
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const finalTagCharacter = alphabet.indexOf(tag.slice(-1));
    const alternateTag = tag.slice(0, -1) + alphabet[finalTagCharacter | 1];
    const malformed = [
      null,
      JSON.stringify(wrapped),
      Object.setPrototypeOf({ ...withoutTag }, { tag }),
      { ...wrapped, formatVersion: 2 },
      { ...wrapped, formatVersion: "1" },
      { ...wrapped, nonce: wrapped.nonce.slice(1) },
      { ...wrapped, ciphertext: wrapped.ciphertext.slice(1) },
      { ...wrapped, ciphertext: wrapped.ciphertext + "=" },
      { ...wrapped, ciphertext: "" },
      { ...wrapped, tag: tag.slice(1) },
      { ...wrapped, tag: alternateTag },
      Object.defineProperty({ ...wrapped }, "extra", { value: true }),
    ];
    for (const invalid of malformed) {
      expect(() => unwrapEnvelopeKey(companyKey, context, invalid)).toThrow(
        unwrapError,
      );
    }
  });

  it.each(["nonce", "ciphertext", "tag"] as const)(
    "rejects modified %s bytes",
    (field) => {
      const wrapped = generated.wrappedKey;
      const changed = Buffer.from(wrapped[field], "base64url");
      changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);

      expect(() =>
        unwrapEnvelopeKey(companyKey, context, {
          ...wrapped,
          [field]: changed.toString("base64url"),
        }),
      ).toThrow(unwrapError);
    },
  );

  it("clears the generated key when wrapping fails", () => {
    using update = vi
      .spyOn(Cipheriv.prototype, "update")
      .mockImplementationOnce(() => {
        throw new Error("Synthetic wrapping failure.");
      });

    expect(() => generateWrappedEnvelopeKey(companyKey, context)).toThrow(
      generateError,
    );

    // The cipher receives a view of the generated key's backing memory.
    const plaintext: unknown = update.mock.calls[0]?.[0];
    const key = plaintext instanceof Uint8Array ? plaintext : undefined;
    try {
      expect(key?.byteLength === 32 && key.every((byte) => byte === 0)).toBe(
        true,
      );
    } finally {
      key?.fill(0);
    }
  });

  it("rejects malformed or detached company key views", () => {
    const oversized = new Uint8Array(33);
    Object.defineProperty(oversized, "byteLength", { value: 32 });
    const detached = new Uint8Array(32);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });

    for (const key of [oversized, detached]) {
      expect(() => generateWrappedEnvelopeKey(key, context)).toThrow(
        generateError,
      );
      expect(() =>
        unwrapEnvelopeKey(key, context, generated.wrappedKey),
      ).toThrow(unwrapError);
    }
  });

  it("rejects context and wrap getters without evaluating them", () => {
    const access = vi.fn(() => {
      throw new Error("Unexpected field access.");
    });
    const invalidContext = Object.defineProperty({ ...context }, "mode", {
      get: access,
    });
    const { wrappedKey } = generated;
    const invalidWrap = Object.defineProperty({ ...wrappedKey }, "tag", {
      get: access,
    });

    expect(() =>
      generateWrappedEnvelopeKey(companyKey, invalidContext),
    ).toThrow(generateError);
    expect(() => unwrapEnvelopeKey(companyKey, context, invalidWrap)).toThrow(
      unwrapError,
    );
    expect(access).not.toHaveBeenCalled();
  });
});
