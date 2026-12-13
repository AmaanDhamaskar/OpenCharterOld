// SPDX-License-Identifier: AGPL-3.0-or-later

/// <reference lib="es2024.arraybuffer" />

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  generateCompanyKey,
  loadMasterKey,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentEncryptionContext,
  type DocumentPayloadPurpose,
} from "./index.ts";

const context: DocumentEncryptionContext = {
  companyId: randomUUID(),
  documentId: randomUUID(),
  versionId: randomUUID(),
  purpose: "original",
};
const formatOneAad = Buffer.from(
  `opencharter:document-payload:1:${context.companyId}:${context.documentId}:${context.versionId}:original`,
);
const payloads: [DocumentPayloadPurpose, Uint8Array][] = [
  ["original", Uint8Array.from([9, 0, 255, 8]).subarray(1, 3)],
  ["pdf", Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff])],
  ["text", Buffer.from("Exhibit Ω. 章程. حوكمة. 😺", "utf8")],
  ["suggestions", Buffer.from(JSON.stringify([{ quote: "Δ" }]), "utf8")],
  ["text", new Uint8Array(0)],
];
const openError = "Unable to open document payload.";
const sealError = "Unable to seal document payload.";

function modifiedBytes(value: string): string {
  const bytes = Buffer.from(value, "base64url");
  bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
  return bytes.toString("base64url");
}

async function deriveFormatOneKey(companyKey: Uint8Array<ArrayBuffer>) {
  const { subtle } = webcrypto;
  const input = await subtle.importKey("raw", companyKey, "HKDF", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: Buffer.from("opencharter:document-payload"),
      info: formatOneAad,
    },
    input,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

describe("document payload encryption", () => {
  it.each(payloads)(
    "round-trips %s bytes in a JSON envelope",
    (purpose, bytes) => {
      const companyKey = generateCompanyKey();
      const payloadContext = { ...context, purpose };
      const envelope = sealDocumentPayload(
        companyKey,
        {
          ...payloadContext,
          companyId: context.companyId.toUpperCase(),
          documentId: context.documentId.toUpperCase(),
          versionId: context.versionId.toUpperCase(),
        },
        bytes,
      );
      const storedEnvelope: unknown = JSON.parse(JSON.stringify(envelope));

      expect(envelope).toEqual({
        formatVersion: 1,
        nonce: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/),
        ciphertext: expect.stringMatching(/^[A-Za-z0-9_-]*$/),
        tag: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      });
      expect(Buffer.from(envelope.ciphertext, "base64url")).toHaveLength(
        bytes.byteLength,
      );
      expect(
        openDocumentPayload(companyKey, payloadContext, storedEnvelope).equals(
          bytes,
        ),
      ).toBe(true);
    },
  );

  it("uses a fresh nonce on each seal of the same bytes and context", () => {
    const companyKey = generateCompanyKey();
    const bytes = Buffer.from("Repeated fictional payload");
    const first = sealDocumentPayload(companyKey, context, bytes);
    const second = sealDocumentPayload(companyKey, context, bytes);

    expect(first.nonce === second.nonce).toBe(false);
    expect(first.ciphertext === second.ciphertext).toBe(false);
    expect(openDocumentPayload(companyKey, context, first).equals(bytes)).toBe(
      true,
    );
    expect(openDocumentPayload(companyKey, context, second).equals(bytes)).toBe(
      true,
    );
  });

  it("denies a different company, document, version, purpose or company key independently", () => {
    const companyKey = generateCompanyKey();
    const envelope = sealDocumentPayload(
      companyKey,
      context,
      Buffer.from("Synthetic document"),
    );
    const otherContexts: DocumentEncryptionContext[] = [
      { ...context, companyId: randomUUID() },
      { ...context, documentId: randomUUID() },
      { ...context, versionId: randomUUID() },
      { ...context, purpose: "pdf" },
      { ...context, purpose: "text" },
      { ...context, purpose: "suggestions" },
    ];

    for (const otherContext of otherContexts) {
      expect(() =>
        openDocumentPayload(companyKey, otherContext, envelope),
      ).toThrow(openError);
    }
    expect(() =>
      openDocumentPayload(generateCompanyKey(), context, envelope),
    ).toThrow(openError);
  });

  it.each(["nonce", "ciphertext", "tag"] as const)(
    "rejects modified %s bytes",
    (field) => {
      const companyKey = generateCompanyKey();
      const envelope = sealDocumentPayload(
        companyKey,
        context,
        new Uint8Array([0, 255]),
      );

      expect(() =>
        openDocumentPayload(companyKey, context, {
          ...envelope,
          [field]: modifiedBytes(envelope[field]),
        }),
      ).toThrow(openError);
    },
  );

  it("rejects malformed and noncanonical envelopes and unsupported format versions", () => {
    const companyKey = generateCompanyKey();
    const envelope = sealDocumentPayload(
      companyKey,
      context,
      new Uint8Array([0]),
    );
    const tagWithUnusedBits = withChangedUnusedBits(envelope.tag);
    const malformed = [
      null,
      [],
      JSON.stringify(envelope),
      {},
      { ...envelope, formatVersion: 0 },
      { ...envelope, formatVersion: 2 },
      { ...envelope, formatVersion: "1" },
      { ...envelope, nonce: " ".repeat(16) },
      { ...envelope, nonce: envelope.nonce.slice(1) },
      { ...envelope, ciphertext: null },
      { ...envelope, ciphertext: envelope.ciphertext + "=" },
      { ...envelope, tag: envelope.tag.slice(1) },
      { ...envelope, tag: tagWithUnusedBits },
      { ...envelope, purpose: context.purpose },
    ];

    expect(tagWithUnusedBits === envelope.tag).toBe(false);
    expect(
      Buffer.from(tagWithUnusedBits, "base64url").equals(
        Buffer.from(envelope.tag, "base64url"),
      ),
    ).toBe(true);
    for (const value of malformed) {
      expect(() => openDocumentPayload(companyKey, context, value)).toThrow(
        openError,
      );
    }
  });

  it("validates the context and key on both operations and requires a byte payload", () => {
    const companyKey = generateCompanyKey();
    const bytes = new Uint8Array([0]);
    const envelope = sealDocumentPayload(companyKey, context, bytes);
    const malformedContexts = [
      null,
      {},
      { ...context, companyId: 4 },
      { ...context, documentId: "invalid" },
      { ...context, versionId: "invalid" },
      { ...context, purpose: "preview" },
      { ...context, otherId: randomUUID() },
    ];

    for (const value of malformedContexts) {
      const invalidContext = value as DocumentEncryptionContext;
      expect(() =>
        sealDocumentPayload(companyKey, invalidContext, bytes),
      ).toThrow(sealError);
      expect(() =>
        openDocumentPayload(companyKey, invalidContext, envelope),
      ).toThrow(openError);
    }
    for (const key of [
      new Uint8Array(31),
      new Uint8Array(33),
      "invalid" as unknown as Uint8Array,
    ]) {
      expect(() => sealDocumentPayload(key, context, bytes)).toThrow(sealError);
      expect(() => openDocumentPayload(key, context, envelope)).toThrow(
        openError,
      );
    }
    expect(() =>
      sealDocumentPayload(
        companyKey,
        context,
        "invalid" as unknown as Uint8Array,
      ),
    ).toThrow(sealError);
  });

  it("rejects a key with a native byte span longer than 32 bytes", () => {
    const companyKey = generateCompanyKey();
    const bytes = new Uint8Array([0]);
    const envelope = sealDocumentPayload(companyKey, context, bytes);

    // Reuse the key material so opening exercises the length check.
    const paddedKey = new Uint8Array(33);
    paddedKey.set(companyKey);
    Object.defineProperty(paddedKey, "byteLength", { value: 32 });

    expect(() => sealDocumentPayload(paddedKey, context, bytes)).toThrow(
      sealError,
    );
    expect(() => openDocumentPayload(paddedKey, context, envelope)).toThrow(
      openError,
    );
  });

  it("accepts exactly 8 MiB and rejects larger plaintext and authenticated ciphertext", async () => {
    const companyKey = randomBytes(32);
    const bytes = Buffer.alloc(MAX_DOCUMENT_PAYLOAD_BYTES + 1, 0x5a);
    const maximum = bytes.subarray(0, MAX_DOCUMENT_PAYLOAD_BYTES);
    const envelope = sealDocumentPayload(companyKey, context, maximum);

    expect(envelope.ciphertext.length).toBe(11_184_811);
    expect(
      openDocumentPayload(companyKey, context, envelope).equals(maximum),
    ).toBe(true);
    expect(() => sealDocumentPayload(companyKey, context, bytes)).toThrow(
      sealError,
    );

    const webKey = await deriveFormatOneKey(companyKey);
    const nonce = randomBytes(12);
    const sealed = Buffer.from(
      await webcrypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: nonce,
          additionalData: formatOneAad,
          tagLength: 128,
        },
        webKey,
        bytes,
      ),
    );
    expect(() =>
      openDocumentPayload(companyKey, context, {
        formatVersion: 1,
        nonce: nonce.toString("base64url"),
        ciphertext: sealed.subarray(0, -16).toString("base64url"),
        tag: sealed.subarray(-16).toString("base64url"),
      }),
    ).toThrow(openError);
  });

  it("enforces the plaintext limit against the native byte span", () => {
    const bytes = new Uint8Array(MAX_DOCUMENT_PAYLOAD_BYTES + 1);
    Object.defineProperty(bytes, "byteLength", {
      value: MAX_DOCUMENT_PAYLOAD_BYTES,
    });

    expect(() =>
      sealDocumentPayload(generateCompanyKey(), context, bytes),
    ).toThrow(sealError);
  });

  it("validates a length-tracking plaintext after reading the context", () => {
    const buffer = new ArrayBuffer(MAX_DOCUMENT_PAYLOAD_BYTES, {
      maxByteLength: MAX_DOCUMENT_PAYLOAD_BYTES + 1,
    });
    const bytes = new Uint8Array(buffer);
    const resizingContext = {
      ...context,
      get companyId() {
        buffer.resize(MAX_DOCUMENT_PAYLOAD_BYTES + 1);
        return context.companyId;
      },
    };

    expect(() =>
      sealDocumentPayload(generateCompanyKey(), resizingContext, bytes),
    ).toThrow(sealError);
  });

  it("rejects a plaintext view whose backing buffer has shrunk out of range", () => {
    const buffer = new ArrayBuffer(2, { maxByteLength: 2 });
    const bytes = new Uint8Array(buffer, 1, 1);
    buffer.resize(0);

    expect(() =>
      sealDocumentPayload(generateCompanyKey(), context, bytes),
    ).toThrow(sealError);
  });

  it("agrees with the documented HKDF and GCM parameters using Web Crypto", async () => {
    const companyKey = randomBytes(32);
    const bytes = Buffer.from("Fictional exhibit A");
    const envelope = sealDocumentPayload(companyKey, context, bytes);
    const webKey = await deriveFormatOneKey(companyKey);
    const sealed = Buffer.concat([
      Buffer.from(envelope.ciphertext, "base64url"),
      Buffer.from(envelope.tag, "base64url"),
    ]);
    const plaintext = await webcrypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: Buffer.from(envelope.nonce, "base64url"),
        additionalData: formatOneAad,
        tagLength: 128,
      },
      webKey,
      sealed,
    );

    expect(Buffer.from(plaintext).equals(bytes)).toBe(true);
  });

  it("opens existing payloads after the M0 wrapper rewraps the same company key", () => {
    const envKey = "APP_ENCRYPTION_KEY";
    const companyKey = generateCompanyKey();
    const bytes = Buffer.from("Fictional document retained during rotation");
    try {
      vi.stubEnv(envKey, randomBytes(32).toString("base64"));
      const firstWrapper = loadMasterKey();
      const wrapped = firstWrapper.wrapCompanyKey(
        context.companyId,
        companyKey,
      );
      const sealed = sealDocumentPayload(companyKey, context, bytes);
      vi.stubEnv(envKey, randomBytes(32).toString("base64"));
      const secondWrapper = loadMasterKey(2);
      const rewrapped = secondWrapper.wrapCompanyKey(
        context.companyId,
        firstWrapper.unwrapCompanyKey(context.companyId, wrapped),
      );
      const unwrapped = secondWrapper.unwrapCompanyKey(
        context.companyId,
        rewrapped,
      );

      expect(
        openDocumentPayload(unwrapped, context, sealed).equals(bytes),
      ).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("redacts rejected values and underlying causes from even unexpected failures", () => {
    const rejected = randomBytes(32).toString("hex");
    const companyKey = generateCompanyKey();
    const bytes = Buffer.from("Fictional exhibit");
    const attempts = [
      [
        () =>
          sealDocumentPayload(
            companyKey,
            {
              ...context,
              get companyId(): string {
                throw new Error(rejected);
              },
            },
            bytes,
          ),
        sealError,
      ],
      [
        () =>
          openDocumentPayload(companyKey, context, {
            get formatVersion() {
              throw new Error(rejected);
            },
          }),
        openError,
      ],
    ] as const;

    for (const [attempt, message] of attempts) {
      const error = captureError(attempt);
      expect(error.message).toBe(message);
      expect(error.cause).toBeUndefined();
      expect(inspect(error).includes(rejected)).toBe(false);
    }
  });
});

function withChangedUnusedBits(canonical: string): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const lastCharacter = alphabet.indexOf(canonical.slice(-1));
  return canonical.slice(0, -1) + alphabet.charAt(lastCharacter ^ 1);
}

function captureError(attempt: () => unknown): Error {
  try {
    attempt();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error("Expected the operation to fail with an Error.");
}
