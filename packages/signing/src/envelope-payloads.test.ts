// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  openAgentPayload,
  sealAgentPayload,
  type AgentEncryptionContext,
} from "./agent-payloads.ts";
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
import {
  openEnvelopePayload,
  sealEnvelopePayload,
  type EnvelopePayloadContext,
} from "./envelope-payloads.ts";
import { createPayloadCipher } from "./payload-cipher.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";

const context: EnvelopePayloadContext = {
  mode: "standard",
  companyId: randomUUID(),
  envelopeId: randomUUID(),
  reviewRevisionId: randomUUID(),
  resourceId: randomUUID(),
  purpose: "input-pdf",
  keyVersion: 1,
};
const bytes = Uint8Array.of(0, 255, 0, 13, 10, 128, 3);
const legacyBounds = [
  ["input-pdf", 8 * 1024 * 1024],
  ["entered-fields", 64 * 1024],
  ["sealed-pdf", 24 * 1024 * 1024],
  ["certificate", 256 * 1024],
  ["private-metadata", 64 * 1024],
] as const;
const bounds = [
  ...legacyBounds,
  ["normalized-pdf", 24 * 1024 * 1024],
  ["seal-candidate", 24 * 1024 * 1024],
] as const;
const sealError = /^Unable to seal envelope payload\.$/;
const openError = /^Unable to open envelope payload\.$/;

describe("standard envelope payloads", () => {
  let key: Buffer;

  beforeEach(() => {
    key = generateCompanyKey();
  });

  afterEach(() => {
    key.fill(0);
  });

  it.each(bounds)("round-trips exact %s bytes", (purpose) => {
    const scope = { ...context, purpose };
    const guarded = Uint8Array.of(255, ...bytes, 255);
    const input = guarded.subarray(1, -1);
    const sealed = sealEnvelopePayload(key, scope, input);
    const stored: unknown = JSON.parse(JSON.stringify(sealed));
    const uppercase = {
      ...scope,
      companyId: scope.companyId.toUpperCase(),
      envelopeId: scope.envelopeId.toUpperCase(),
      reviewRevisionId: scope.reviewRevisionId.toUpperCase(),
      resourceId: scope.resourceId.toUpperCase(),
    };
    const opened = openEnvelopePayload(key, uppercase, stored);

    try {
      expect(opened.equals(bytes)).toBe(true);
      opened.fill(0);
      expect(input.every((byte, index) => byte === bytes[index])).toBe(true);
      expect(guarded[0] === 255 && guarded.at(-1) === 255).toBe(true);
    } finally {
      opened.fill(0);
    }

    const empty = sealEnvelopePayload(key, scope, new Uint8Array(0));
    expect(openEnvelopePayload(key, scope, empty).byteLength).toBe(0);
  });

  it("matches the PDF processing limits", () => {
    expect(pdfProcessingLimits.sourceBytesPerDocument).toBe(8 * 1024 * 1024);
    expect(pdfProcessingLimits.standardBytesPerArtifact).toBe(24 * 1024 * 1024);
  });

  it.each(bounds)("enforces the %s bound before processing", (purpose, max) => {
    const scope = { ...context, purpose };
    const atLimit = new Uint8Array(max).fill(161);

    try {
      const sealed = sealEnvelopePayload(key, scope, atLimit);
      expect(sealed.ciphertext.length).toBe(Math.ceil((max * 4) / 3));
      const opened = openEnvelopePayload(key, scope, sealed);
      try {
        expect(opened.equals(atLimit)).toBe(true);
      } finally {
        opened.fill(0);
      }
    } finally {
      atLimit.fill(0);
    }

    const oversized = new Uint8Array(max + 1);
    Object.defineProperty(oversized, "byteLength", { value: max });
    expect(() => sealEnvelopePayload(key, scope, oversized)).toThrow(sealError);

    const sealed = sealEnvelopePayload(key, scope, bytes);
    const ciphertext = "A".repeat(Math.ceil(((max + 1) * 4) / 3));
    using from = vi.spyOn(Buffer, "from");
    expect(() =>
      openEnvelopePayload(key, scope, { ...sealed, ciphertext }),
    ).toThrow(openError);
    expect(
      from.mock.calls.some(([value]) => Object.is(value, ciphertext)),
    ).toBe(false);
  });

  it("uses the T05 key and the documented format, tag and scope", () => {
    const keyContext: EnvelopeKeyContext = {
      mode: context.mode,
      companyId: context.companyId,
      envelopeId: context.envelopeId,
      keyVersion: Number.MAX_SAFE_INTEGER,
    };
    const scope = { ...context, keyVersion: keyContext.keyVersion };
    const { envelopeKey, wrappedKey } = generateWrappedEnvelopeKey(
      key,
      keyContext,
    );

    try {
      const sealed = sealEnvelopePayload(envelopeKey, scope, bytes);
      const second = sealEnvelopePayload(envelopeKey, scope, bytes);
      expect(sealed.formatVersion).toBe(1);
      expect(sealed.nonce.length).toBe(16);
      expect(sealed.tag.length).toBe(22);
      expect(sealed.nonce === second.nonce).toBe(false);

      const recoveredKey = unwrapEnvelopeKey(key, keyContext, wrappedKey);
      try {
        const opened = openEnvelopePayload(recoveredKey, scope, sealed);
        try {
          expect(opened.equals(bytes)).toBe(true);
        } finally {
          opened.fill(0);
        }

        const aad = Buffer.from(
          `opencharter:envelope-payload:1:standard:9007199254740991:${scope.companyId}:${scope.envelopeId}:${scope.reviewRevisionId}:${scope.resourceId}:input-pdf`,
          "utf8",
        );
        const cipher = createPayloadCipher(
          "opencharter:envelope-payload",
          1,
          bytes.byteLength,
        );
        const decoded = cipher.open(recoveredKey, aad, sealed);
        try {
          expect(decoded.equals(bytes)).toBe(true);
        } finally {
          decoded.fill(0);
        }
      } finally {
        recoveredKey.fill(0);
      }
    } finally {
      envelopeKey.fill(0);
    }
  });

  it.each(legacyBounds)("recovers existing format 1 %s bytes", (purpose, max) => {
    const scope = { ...context, purpose };
    const aad = Buffer.from(
      `opencharter:envelope-payload:1:standard:1:${scope.companyId}:${scope.envelopeId}:${scope.reviewRevisionId}:${scope.resourceId}:${purpose}`,
      "utf8",
    );
    const legacyCipher = createPayloadCipher(
      "opencharter:envelope-payload",
      1,
      max,
    );
    const stored = legacyCipher.seal(key, aad, bytes);
    const opened = openEnvelopePayload(key, scope, stored);
    try {
      expect(opened.equals(bytes)).toBe(true);
    } finally {
      opened.fill(0);
    }
  });

  it.each(bounds)("authenticates the %s context and key", (purpose) => {
    const scope = { ...context, purpose };
    const sealed = sealEnvelopePayload(key, scope, bytes);

    for (const other of [
      { ...scope, companyId: randomUUID() },
      { ...scope, envelopeId: randomUUID() },
      { ...scope, reviewRevisionId: randomUUID() },
      { ...scope, resourceId: randomUUID() },
      { ...scope, keyVersion: 2 },
    ]) {
      expect(() => openEnvelopePayload(key, other, sealed)).toThrow(openError);
    }

    const otherKey = generateCompanyKey();
    try {
      expect(() => openEnvelopePayload(otherKey, scope, sealed)).toThrow(
        openError,
      );
    } finally {
      otherKey.fill(0);
    }
  });

  it("keeps each purpose separate for the same key and identifiers", () => {
    for (const [purpose] of bounds) {
      const sealed = sealEnvelopePayload(key, { ...context, purpose }, bytes);
      for (const [other] of bounds) {
        if (other !== purpose) {
          expect(() =>
            openEnvelopePayload(key, { ...context, purpose: other }, sealed),
          ).toThrow(openError);
        }
      }
    }
  });

  it("rejects interchange with Agent and Vault under the same key", () => {
    const agentContext: AgentEncryptionContext = {
      companyId: context.companyId,
      runId: context.envelopeId,
      payloadId: context.resourceId,
      purpose: "input",
    };
    const documentContext: DocumentEncryptionContext = {
      companyId: context.companyId,
      documentId: context.envelopeId,
      versionId: context.resourceId,
      purpose: "original",
    };
    const agent = sealAgentPayload(key, agentContext, bytes);
    const document = sealDocumentPayload(key, documentContext, bytes);
    const sealed = sealEnvelopePayload(key, context, bytes);

    expect(() => openEnvelopePayload(key, context, agent)).toThrow(openError);
    expect(() => openEnvelopePayload(key, context, document)).toThrow(
      openError,
    );
    expect(() => openAgentPayload(key, agentContext, sealed)).toThrow(
      /^Unable to open agent payload\.$/,
    );
    expect(() => openDocumentPayload(key, documentContext, sealed)).toThrow(
      /^Unable to open document payload\.$/,
    );
  });

  it.each(bounds)("rejects malformed %s contexts", (purpose) => {
    const scope = { ...context, purpose };
    const sealed = sealEnvelopePayload(key, scope, bytes);
    const { mode, ...withoutMode } = scope;
    const access = vi.fn(() => {
      throw new Error("Unexpected context getter.");
    });
    const malformed = [
      null,
      withoutMode,
      Object.setPrototypeOf({ ...withoutMode }, { mode }),
      Object.defineProperty({ ...scope }, "mode", { get: access }),
      Object.defineProperty({ ...scope }, "hidden", { value: true }),
      { ...scope, [Symbol("extra")]: true },
      { ...scope, mode: "sealed" },
      { ...scope, reviewRevisionId: 1 },
      { ...scope, resourceId: `${scope.resourceId}\n` },
      { ...scope, purpose: "constructor" },
      { ...scope, keyVersion: 0 },
      { ...scope, keyVersion: -1 },
      { ...scope, keyVersion: 1.5 },
      { ...scope, keyVersion: "1" },
      { ...scope, keyVersion: Number.MAX_SAFE_INTEGER + 1 },
    ];

    for (const value of malformed) {
      const invalid = value as EnvelopePayloadContext;
      expect(() => sealEnvelopePayload(key, invalid, bytes)).toThrow(sealError);
      expect(() => openEnvelopePayload(key, invalid, sealed)).toThrow(
        openError,
      );
    }
    expect(access).not.toHaveBeenCalled();
  });

  it.each(bounds)("rejects malformed %s envelopes", (purpose) => {
    const scope = { ...context, purpose };
    const sealed = sealEnvelopePayload(key, scope, bytes);
    const { tag, ...withoutTag } = sealed;
    const access = vi.fn(() => {
      throw new Error("Unexpected ciphertext getter.");
    });
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const finalTagIndex = alphabet.indexOf(tag.slice(-1));
    const alternateTag = tag.slice(0, -1) + alphabet[finalTagIndex | 1];
    const malformed = [
      null,
      JSON.stringify(sealed),
      withoutTag,
      Object.setPrototypeOf({ ...withoutTag }, { tag }),
      Object.defineProperty({ ...sealed }, "tag", { get: access }),
      Object.defineProperty({ ...sealed }, "hidden", { value: true }),
      { ...sealed, formatVersion: 2 },
      { ...sealed, formatVersion: "1" },
      { ...sealed, nonce: sealed.nonce.slice(1) },
      { ...sealed, tag: alternateTag },
      { ...sealed, ciphertext: sealed.ciphertext.slice(0, -2) },
      { ...sealed, ciphertext: sealed.ciphertext + "=" },
    ];

    for (const value of malformed) {
      expect(() => openEnvelopePayload(key, scope, value)).toThrow(openError);
    }
    expect(access).not.toHaveBeenCalled();
  });

  it.each(["nonce", "ciphertext", "tag"] as const)(
    "rejects tampered %s bytes",
    (field) => {
      const sealed = sealEnvelopePayload(key, context, bytes);
      const changed = Buffer.from(sealed[field], "base64url");
      changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);
      expect(() =>
        openEnvelopePayload(key, context, {
          ...sealed,
          [field]: changed.toString("base64url"),
        }),
      ).toThrow(openError);
    },
  );

  it("rejects detached, fabricated and wrong-type byte views", () => {
    const detached = new Uint8Array(32);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const oversizedKey = new Uint8Array(33);
    Object.defineProperty(oversizedKey, "byteLength", { value: 32 });
    const fake = { buffer: new ArrayBuffer(32), byteLength: 32 };
    const otherView = new Uint16Array(16);
    const sealed = sealEnvelopePayload(key, context, bytes);

    for (const malformed of [detached, fake, otherView]) {
      const invalid = malformed as Uint8Array;
      expect(() => sealEnvelopePayload(key, context, invalid)).toThrow(
        sealError,
      );
    }
    for (const malformed of [detached, fake, otherView, oversizedKey]) {
      const invalid = malformed as Uint8Array;
      expect(() => sealEnvelopePayload(invalid, context, bytes)).toThrow(
        sealError,
      );
      expect(() => openEnvelopePayload(invalid, context, sealed)).toThrow(
        openError,
      );
    }
  });
});
