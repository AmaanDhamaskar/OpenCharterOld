// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  openEnvelopePayload,
  sealEnvelopePayload,
  type EnvelopePayloadContext,
} from "./envelope-payloads.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import {
  generateSealedKeyParameters,
  sealSharedPdf,
} from "./sealed/payloads.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
  type StandardPdfPurpose,
} from "./standard-pdf-frame.ts";

// Independent SQL interoperability fixture with synthetic nonce and tag bytes.
const vector = {
  formatVersion: 1,
  nonce: "AAECAwQFBgcICQoL",
  tag: "EBESExQVFhcYGRobHB0eHw",
  ciphertext: "-_8",
};
const frameHex =
  "4f43535001000102030405060708090a0b101112131415161718191a1b1c1d1e1ffbff";
const frameSha256 =
  "7febfeb92ae37a9e6234b3907b649c18e93f1e3f6ec7a474924bd9ed8c60a943";
const vectorFrame = Buffer.from(frameHex, "hex");
const invalidFrame = /^Invalid standard PDF storage frame\.$/;
const invalidOpen = /^Unable to open envelope payload\.$/;
const plaintext = Buffer.from("%PDF-1.7\n%%EOF\n", "ascii");
const context = {
  mode: "standard",
  companyId: randomUUID(),
  envelopeId: randomUUID(),
  reviewRevisionId: randomUUID(),
  resourceId: randomUUID(),
  keyVersion: 2,
  purpose: "input-pdf",
} satisfies EnvelopePayloadContext;
const ceilings = [
  ["input-pdf", pdfProcessingLimits.sourceBytesPerDocument],
  ["sealed-pdf", pdfProcessingLimits.standardBytesPerArtifact],
] as const;
const purposes = [
  "input-pdf",
  "normalized-pdf",
  "seal-candidate",
  "sealed-pdf",
] as const satisfies readonly StandardPdfPurpose[];

describe("standard PDF storage framing", () => {
  let key: Buffer;

  beforeEach(() => {
    key = generateCompanyKey();
  });

  afterEach(() => {
    key.fill(0);
  });

  it.each(purposes)("recovers and opens a real %s wrapper", (purpose) => {
    const expectedContext = { ...context, purpose };
    const payload = sealEnvelopePayload(key, expectedContext, plaintext);
    const encoded = encodeStandardPdfFrame(payload, purpose, plaintext.length);
    const decoded = decodeStandardPdfFrame(
      encoded.frame,
      purpose,
      plaintext.length,
    );

    expect(decoded).toStrictEqual({
      payload,
      frameSha256: encoded.frameSha256,
    });
    const opened = openEnvelopePayload(key, expectedContext, decoded.payload);
    try {
      expect(opened).toEqual(plaintext);
    } finally {
      opened.fill(0);
    }
  });

  it("requires the independent authorized context and key", () => {
    const payload = sealEnvelopePayload(key, context, plaintext);
    const { frame } = encodeStandardPdfFrame(payload, "input-pdf", 100);
    const substitutions = [
      { ...context, companyId: randomUUID() },
      { ...context, envelopeId: randomUUID() },
      { ...context, reviewRevisionId: randomUUID() },
      { ...context, resourceId: randomUUID() },
      { ...context, keyVersion: 3 },
      ...purposes
        .filter((purpose) => purpose !== "input-pdf")
        .map((purpose) => ({ ...context, purpose })),
    ];
    for (const other of substitutions) {
      const decoded = decodeStandardPdfFrame(frame, other.purpose, 100);
      expect(() => openEnvelopePayload(key, other, decoded.payload)).toThrow(
        invalidOpen,
      );
    }

    const wrongKey = generateCompanyKey();
    try {
      const decoded = decodeStandardPdfFrame(frame, "input-pdf", 100);
      expect(() =>
        openEnvelopePayload(wrongKey, context, decoded.payload),
      ).toThrow(invalidOpen);
    } finally {
      wrongKey.fill(0);
    }
  });

  it("detects another independently authenticated ciphertext version", () => {
    const first = sealEnvelopePayload(key, context, plaintext);
    const second = sealEnvelopePayload(key, context, plaintext);
    const pinned = encodeStandardPdfFrame(first, "input-pdf", 100);
    const replacement = encodeStandardPdfFrame(second, "input-pdf", 100);
    const read = decodeStandardPdfFrame(replacement.frame, "input-pdf", 100);
    expect(read.frameSha256).not.toBe(pinned.frameSha256);

    const opened = openEnvelopePayload(key, context, read.payload);
    try {
      expect(opened).toEqual(plaintext);
    } finally {
      opened.fill(0);
    }
  });

  it("detects changes to nonce, tag and ciphertext", () => {
    const purpose = "input-pdf";
    const payload = sealEnvelopePayload(key, context, plaintext);
    const encoded = encodeStandardPdfFrame(payload, purpose, 100);
    for (const offset of [5, 17, 33]) {
      const changed = Buffer.from(encoded.frame);
      changed[offset] ^= 1;
      const decoded = decodeStandardPdfFrame(changed, purpose, 100);
      expect(decoded.frameSha256).not.toBe(encoded.frameSha256);
      expect(() => openEnvelopePayload(key, context, decoded.payload)).toThrow(
        invalidOpen,
      );
    }
  });

  it("matches the independent frame and full SHA-256 digest", () => {
    expect(encodeStandardPdfFrame(vector, "input-pdf", 2)).toStrictEqual({
      frame: vectorFrame,
      frameSha256,
    });
    expect(decodeStandardPdfFrame(vectorFrame, "input-pdf", 2)).toStrictEqual({
      payload: vector,
      frameSha256,
    });
  });

  it("rejects invalid wrappers, encodings and purposes", () => {
    const getter = vi.fn(() => vector.ciphertext);
    const accessor = Object.defineProperty({ ...vector }, "ciphertext", {
      get: getter,
    });
    const invalidPayloads = [
      { ...vector, formatVersion: 2 },
      { ...vector, formatVersion: "1" },
      { ...vector, purpose: "input-pdf" },
      { ...vector, nonce: undefined },
      { ...vector, nonce: vector.nonce.slice(1) },
      { ...vector, tag: vector.tag.slice(1) },
      { ...vector, tag: "EBESExQVFhcYGRobHB0eHx" },
      { ...vector, ciphertext: "" },
      { ...vector, ciphertext: "+" },
      { ...vector, ciphertext: "+/8" },
      { ...vector, ciphertext: "-_9" },
      { ...vector, ciphertext: "-_8=" },
      { ...vector, ciphertext: "- 8" },
      accessor,
    ];
    for (const payload of invalidPayloads) {
      expect(() => encodeStandardPdfFrame(payload, "input-pdf", 100)).toThrow(
        invalidFrame,
      );
    }
    expect(getter).not.toHaveBeenCalled();

    for (const purpose of [
      "certificate",
      "entered-fields",
      "private-metadata",
      "constructor",
    ]) {
      const unexpected = purpose as StandardPdfPurpose;
      expect(() => encodeStandardPdfFrame(vector, unexpected, 100)).toThrow(
        invalidFrame,
      );
      expect(() =>
        decodeStandardPdfFrame(vectorFrame, unexpected, 100),
      ).toThrow(invalidFrame);
    }
  });

  it("rejects sealed wrappers and foreign frame markers", async () => {
    const sealed = await sealSharedPdf(
      "fictional passphrase used for tests",
      generateSealedKeyParameters(),
      {
        companyId: context.companyId,
        envelopeId: context.envelopeId,
        reviewRevisionId: context.reviewRevisionId,
        resourceId: context.resourceId,
        revision: 1,
        documentId: randomUUID(),
        documentSlot: 1,
        sourceVersionId: randomUUID(),
        purpose: "document",
      },
      plaintext,
    );
    expect(() => encodeStandardPdfFrame(sealed, "input-pdf", 100)).toThrow(
      invalidFrame,
    );
    const otherDomain = Buffer.from(vectorFrame);
    otherDomain.write("OCSL", "ascii");
    const unknownVersion = Buffer.from(vectorFrame);
    unknownVersion[4] = 2;
    for (const frame of [
      otherDomain,
      unknownVersion,
      vectorFrame.subarray(0, 33),
      Buffer.from(JSON.stringify(vector)),
      Buffer.concat([sealed.nonce, sealed.ciphertext]),
    ]) {
      expect(() => decodeStandardPdfFrame(frame, "input-pdf", 100)).toThrow(
        invalidFrame,
      );
    }
  });

  it("counts the entire ciphertext and applies the remaining allowance", () => {
    for (const remaining of [1, 0, -1, 2.5, NaN, Infinity]) {
      expect(() =>
        encodeStandardPdfFrame(vector, "input-pdf", remaining),
      ).toThrow(invalidFrame);
      expect(() =>
        decodeStandardPdfFrame(vectorFrame, "input-pdf", remaining),
      ).toThrow(invalidFrame);
    }
    const extended = Buffer.concat([vectorFrame, Uint8Array.of(0)]);
    expect(() => decodeStandardPdfFrame(extended, "input-pdf", 2)).toThrow(
      invalidFrame,
    );
  });

  it.each(ceilings)("bounds %s ciphertext", (purpose, ceiling) => {
    const payload = {
      ...vector,
      ciphertext: "A".repeat(Math.ceil((ceiling * 4) / 3)),
    };
    const { frame } = encodeStandardPdfFrame(payload, purpose, ceiling + 1);
    expect(frame.length).toBe(ceiling + 33);
    expect(decodeStandardPdfFrame(frame, purpose, ceiling + 1).payload).toEqual(
      payload,
    );
    const oversized = { ...payload, ciphertext: payload.ciphertext + "AA" };
    expect(() =>
      encodeStandardPdfFrame(oversized, purpose, ceiling + 1),
    ).toThrow(invalidFrame);
    const extended = Buffer.concat([frame, Uint8Array.of(0)]);
    expect(() =>
      decodeStandardPdfFrame(extended, purpose, ceiling + 1),
    ).toThrow(invalidFrame);
  });

  it("owns exact subviews and rejects unstable backing buffers", () => {
    const payload = { ...vector };
    const encoded = encodeStandardPdfFrame(payload, "input-pdf", 2);
    payload.ciphertext = "AA";
    const carrier = Buffer.concat([
      Uint8Array.of(255),
      encoded.frame,
      Uint8Array.of(255),
    ]);
    const view = carrier.subarray(1, -1);
    Object.defineProperty(view, "byteLength", { value: 1 });
    const decoded = decodeStandardPdfFrame(view, "input-pdf", 2);

    view.fill(0);
    encoded.frame.fill(0);
    expect(decoded).toStrictEqual({ payload: vector, frameSha256 });
    expect(vectorFrame.toString("hex")).toBe(frameHex);

    const detached = new Uint8Array(vectorFrame);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const shared = new Uint8Array(new SharedArrayBuffer(vectorFrame.length));
    shared.set(vectorFrame);
    for (const input of [detached, shared, new Uint16Array(35)]) {
      expect(() => decodeStandardPdfFrame(input, "input-pdf", 2)).toThrow(
        invalidFrame,
      );
    }
  });
});
