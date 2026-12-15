// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  generateCompanyKey,
  loadMasterKey,
  MAX_AGENT_PAYLOAD_BYTES,
  openAgentPayload,
  openDocumentPayload,
  sealAgentPayload,
  sealDocumentPayload,
  type AgentEncryptionContext,
  type AgentPayloadPurpose,
  type DocumentEncryptionContext,
} from "./index.ts";

const context: AgentEncryptionContext = {
  companyId: randomUUID(),
  runId: randomUUID(),
  payloadId: randomUUID(),
  purpose: "input",
};
const purposes: AgentPayloadPurpose[] = [
  "input",
  "output",
  "tool-request",
  "tool-result",
  "checkpoint",
];
const bytes = Uint8Array.of(99, 0, 255, 7, 8).subarray(1, 4);
const sealError = "Unable to seal agent payload.";
const openError = "Unable to open agent payload.";

describe("agent payload encryption", () => {
  it.each(purposes)(
    "round-trips %s through JSON and canonical UUIDs",
    (purpose) => {
      const key = generateCompanyKey();
      const envelope = sealAgentPayload(
        key,
        {
          companyId: context.companyId.toUpperCase(),
          runId: context.runId.toUpperCase(),
          payloadId: context.payloadId.toUpperCase(),
          purpose,
        },
        bytes,
      );

      expect(envelope).toEqual({
        formatVersion: 1,
        nonce: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/),
        ciphertext: expect.stringMatching(/^[A-Za-z0-9_-]{4}$/),
        tag: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      });
      const stored: unknown = JSON.parse(JSON.stringify(envelope));
      expect(
        openAgentPayload(key, { ...context, purpose }, stored).equals(bytes),
      ).toBe(true);
    },
  );

  it("uses a fresh nonce on every seal with the same key and context", () => {
    const key = generateCompanyKey();
    const first = sealAgentPayload(key, context, bytes);
    const second = sealAgentPayload(key, context, bytes);

    expect(first.nonce === second.nonce).toBe(false);
    expect(openAgentPayload(key, context, first).equals(bytes)).toBe(true);
    expect(openAgentPayload(key, context, second).equals(bytes)).toBe(true);
  });

  it("denies substitutions of each UUID, purpose and company key", () => {
    const key = generateCompanyKey();
    const envelope = sealAgentPayload(key, context, bytes);
    const alternatives: AgentEncryptionContext[] = [
      { ...context, companyId: randomUUID() },
      { ...context, runId: randomUUID() },
      { ...context, payloadId: randomUUID() },
      ...purposes
        .filter((purpose) => purpose !== context.purpose)
        .map((purpose) => ({ ...context, purpose })),
    ];

    for (const alternative of alternatives) {
      expect(() => openAgentPayload(key, alternative, envelope)).toThrow(
        openError,
      );
    }
    expect(() =>
      openAgentPayload(generateCompanyKey(), context, envelope),
    ).toThrow(openError);
  });

  it("accepts a key unwrapped for the caller's authorized company", () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    const key = generateCompanyKey();
    try {
      const wrapper = loadMasterKey();
      const wrapped = wrapper.wrapCompanyKey(context.companyId, key);
      const envelope = sealAgentPayload(key, context, bytes);
      const unwrapped = wrapper.unwrapCompanyKey(context.companyId, wrapped);
      try {
        expect(
          openAgentPayload(unwrapped, context, envelope).equals(bytes),
        ).toBe(true);
      } finally {
        unwrapped.fill(0);
      }
      expect(() => wrapper.unwrapCompanyKey(randomUUID(), wrapped)).toThrow(
        "Unable to unwrap company key.",
      );
    } finally {
      key.fill(0);
      vi.unstubAllEnvs();
    }
  });

  it("validates exact context fields on both operations", () => {
    const key = generateCompanyKey();
    const envelope = sealAgentPayload(key, context, bytes);
    const { companyId, ...withoutCompany } = context;
    const malformed = [
      null,
      {},
      withoutCompany,
      Object.setPrototypeOf({ ...withoutCompany }, { companyId }),
      { ...context, companyId: "invalid" },
      { ...context, runId: "invalid" },
      { ...context, payloadId: "invalid" },
      { ...context, purpose: "other" },
      { ...context, extra: true },
      { ...context, [Symbol("extra")]: true },
      Object.defineProperty({ ...context }, "extra", { value: true }),
    ];

    for (const invalid of malformed) {
      const input = invalid as AgentEncryptionContext;
      expect(() => sealAgentPayload(key, input, bytes)).toThrow(sealError);
      expect(() => openAgentPayload(key, input, envelope)).toThrow(openError);
    }
  });

  it("rejects malformed, noncanonical, truncated and oversized envelopes", () => {
    const key = generateCompanyKey();
    const envelope = sealAgentPayload(key, context, bytes);
    const { tag, ...withoutTag } = envelope;
    const malformed = [
      null,
      [],
      JSON.stringify(envelope),
      withoutTag,
      Object.setPrototypeOf({ ...withoutTag }, { tag }),
      { ...envelope, formatVersion: 2 },
      { ...envelope, formatVersion: "1" },
      { ...envelope, nonce: envelope.nonce.slice(1) },
      { ...envelope, tag: tag.slice(1) },
      { ...envelope, ciphertext: envelope.ciphertext.slice(0, -1) },
      { ...envelope, ciphertext: envelope.ciphertext + "=" },
      { ...envelope, tag: " ".repeat(22) },
      {
        ...envelope,
        ciphertext: "A".repeat(
          Math.ceil(((MAX_AGENT_PAYLOAD_BYTES + 1) * 4) / 3),
        ),
      },
      { ...envelope, extra: true },
      { ...envelope, [Symbol("extra")]: true },
      Object.defineProperty({ ...envelope }, "extra", { value: true }),
    ];

    for (const invalid of malformed) {
      expect(() => openAgentPayload(key, context, invalid)).toThrow(openError);
    }
  });

  it.each(["nonce", "ciphertext", "tag"] as const)(
    "rejects tampered %s bytes",
    (field) => {
      const key = generateCompanyKey();
      const envelope = sealAgentPayload(key, context, bytes);
      const changed = Buffer.from(envelope[field], "base64url");
      changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);

      expect(() =>
        openAgentPayload(key, context, {
          ...envelope,
          [field]: changed.toString("base64url"),
        }),
      ).toThrow(openError);
    },
  );

  it("enforces native key and payload byte lengths, including empty and maximum payloads", () => {
    const key = generateCompanyKey();
    for (const length of [0, MAX_AGENT_PAYLOAD_BYTES]) {
      const plaintext = Buffer.alloc(length, 7);
      const envelope = sealAgentPayload(key, context, plaintext);
      expect(openAgentPayload(key, context, envelope).equals(plaintext)).toBe(
        true,
      );
    }

    const oversized = new Uint8Array(MAX_AGENT_PAYLOAD_BYTES + 1);
    Object.defineProperty(oversized, "byteLength", { value: 0 });
    expect(() => sealAgentPayload(key, context, oversized)).toThrow(sealError);
    expect(() =>
      sealAgentPayload(
        key,
        context,
        new Uint16Array(1) as unknown as Uint8Array,
      ),
    ).toThrow(sealError);

    const paddedKey = new Uint8Array(33);
    paddedKey.set(key);
    Object.defineProperty(paddedKey, "byteLength", { value: 32 });
    const envelope = sealAgentPayload(key, context, bytes);
    expect(() => sealAgentPayload(paddedKey, context, bytes)).toThrow(
      sealError,
    );
    expect(() => openAgentPayload(paddedKey, context, envelope)).toThrow(
      openError,
    );
  });

  it("uses the documented version and domain in HKDF and authenticated data", async () => {
    const key = randomBytes(32);
    const envelope = sealAgentPayload(key, context, bytes);
    const aad = Buffer.from(
      `opencharter:agent-payload:1:${context.companyId}:${context.runId}:${context.payloadId}:input`,
    );
    const input = await webcrypto.subtle.importKey("raw", key, "HKDF", false, [
      "deriveKey",
    ]);
    const derived = await webcrypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: Buffer.from("opencharter:agent-payload"),
        info: aad,
      },
      input,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const plaintext = await webcrypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: Buffer.from(envelope.nonce, "base64url"),
        additionalData: aad,
        tagLength: 128,
      },
      derived,
      Buffer.concat([
        Buffer.from(envelope.ciphertext, "base64url"),
        Buffer.from(envelope.tag, "base64url"),
      ]),
    );

    expect(Buffer.from(plaintext).equals(bytes)).toBe(true);
  });

  it("separates agent and document payloads even with the same key and UUIDs", () => {
    const key = generateCompanyKey();
    const documentContext: DocumentEncryptionContext = {
      companyId: context.companyId,
      documentId: context.runId,
      versionId: context.payloadId,
      purpose: "original",
    };
    const document = sealDocumentPayload(key, documentContext, bytes);
    const agent = sealAgentPayload(key, context, bytes);

    expect(() => openAgentPayload(key, context, document)).toThrow(openError);
    expect(() => openDocumentPayload(key, documentContext, agent)).toThrow(
      "Unable to open document payload.",
    );
  });

  it("returns a fixed error without evaluating context or envelope getters", () => {
    const key = generateCompanyKey();
    const envelope = sealAgentPayload(key, context, bytes);
    const access = vi.fn(() => {
      throw new Error("Fictional sensitive payload");
    });
    const invalidContext = Object.defineProperty({ ...context }, "runId", {
      get: access,
    });
    const invalidEnvelope = Object.defineProperty({ ...envelope }, "tag", {
      get: access,
    });

    expect(() => sealAgentPayload(key, invalidContext, bytes)).toThrow(
      /^Unable to seal agent payload\.$/,
    );
    expect(() => openAgentPayload(key, context, invalidEnvelope)).toThrow(
      /^Unable to open agent payload\.$/,
    );
    expect(access).not.toHaveBeenCalled();
  });

  it("exposes signing only through its Node export condition", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    expect(manifest.exports).toEqual({
      ".": { types: "./src/index.ts", node: "./src/index.ts" },
    });
  });
});
