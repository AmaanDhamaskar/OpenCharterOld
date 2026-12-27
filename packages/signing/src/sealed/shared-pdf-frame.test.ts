// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment node

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "../company-keys.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  decodeStandardPdfFrame,
  encodeStandardPdfFrame,
} from "../standard-pdf-frame.ts";
import {
  openSharedPdf,
  sealEnvelopePayload as sealLegacyEnvelopePayload,
  sealSharedPdf,
  type SealedSharedPdfContext,
} from "./payloads.ts";
import {
  decodeSealedPdfFrame,
  encodeSealedPdfFrame,
} from "./shared-pdf-frame.ts";

const passphrase = "Fictional passphrase for sealed frame tests";
const parameters = {
  version: 1,
  iterations: 600_000,
  salt: "000102030405060708090a0b0c0d0e0f",
};
const pdf = new TextEncoder().encode("%PDF-1.7\n%%EOF\n");
const base = {
  companyId: "aaaaaaaa-0000-4000-8000-000000000001",
  envelopeId: "aaaaaaaa-0000-4000-8000-000000000002",
  reviewRevisionId: "aaaaaaaa-0000-4000-8000-000000000003",
  resourceId: "aaaaaaaa-0000-4000-8000-000000000004",
  documentId: "aaaaaaaa-0000-4000-8000-000000000005",
  sourceVersionId: "aaaaaaaa-0000-4000-8000-000000000006",
  revision: 7,
  documentSlot: 2,
};
const finalizationId = "aaaaaaaa-0000-4000-8000-000000000007";
const issuanceReceiptId = "aaaaaaaa-0000-4000-8000-000000000008";
const original = { ...base, purpose: "document" } as const;
const final = {
  ...base,
  purpose: "final-output",
  finalizationId,
  issuanceReceiptId,
} as const;
const contexts = [
  original,
  { ...base, purpose: "normalized-pdf" },
  { ...base, purpose: "seal-candidate", finalizationId },
  final,
] as const satisfies readonly SealedSharedPdfContext[];

// Synthetic framing vector for independent SQL checks. The tag is illustrative.
const vector = {
  version: 2,
  nonce: new Uint8Array(Buffer.from("000102030405060708090a0b", "hex")),
  ciphertext: new Uint8Array(
    Buffer.from("fbff101112131415161718191a1b1c1d1e1f", "hex"),
  ),
};
const frameHex =
  "4f43534c02000102030405060708090a0bfbff101112131415161718191a1b1c1d1e1f";
const frameSha256 =
  "d72c118b1d9b5fdf175b748a6faad712c50c7234d7d13723a9ee20829853c2b5";
const vectorFrame = new Uint8Array(Buffer.from(frameHex, "hex"));
const invalidFrame = /^Invalid sealed PDF storage frame\.$/;
const invalidOpen = /^Unable to open shared PDF\.$/;
const ceilings = [
  ["document", pdfProcessingLimits.sourceBytesPerDocument],
  ["normalized-pdf", pdfProcessingLimits.sealedBytesPerArtifact],
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sealed PDF storage framing", () => {
  it.each(contexts)("round-trips a T20 $purpose payload", async (context) => {
    const payload = await sealSharedPdf(passphrase, parameters, context, pdf);
    const encoded = await encodeSealedPdfFrame(
      payload,
      context.purpose,
      pdf.length,
    );
    const decoded = await decodeSealedPdfFrame(
      encoded.frame,
      context.purpose,
      pdf.length,
    );
    expect(decoded).toStrictEqual({
      payload,
      frameSha256: encoded.frameSha256,
    });
    await expect(
      openSharedPdf(passphrase, parameters, context, decoded.payload),
    ).resolves.toEqual(pdf);
  });

  it("matches the fixed frame and full SHA-256 digest", async () => {
    expect(createHash("sha256").update(vectorFrame).digest("hex")).toBe(
      frameSha256,
    );
    await expect(encodeSealedPdfFrame(vector, "document", 2)).resolves.toEqual({
      frame: vectorFrame,
      frameSha256,
    });
    await expect(
      decodeSealedPdfFrame(vectorFrame, "document", 2),
    ).resolves.toStrictEqual({ payload: vector, frameSha256 });
  });

  it("measures changes that fail T20 authentication", async () => {
    const payload = await sealSharedPdf(passphrase, parameters, original, pdf);
    const pinned = await encodeSealedPdfFrame(payload, "document", pdf.length);
    const { frame } = pinned;
    for (const offset of [5, 17, frame.length - 1]) {
      const changed = frame.slice();
      changed[offset] ^= 1;
      const decoded = await decodeSealedPdfFrame(
        changed,
        "document",
        pdf.length,
      );
      expect(decoded.frameSha256).not.toBe(pinned.frameSha256);
      await expect(
        openSharedPdf(passphrase, parameters, original, decoded.payload),
      ).rejects.toThrow(invalidOpen);
    }
  });

  it("binds the context and distinguishes valid ciphertexts", async () => {
    const payload = await sealSharedPdf(passphrase, parameters, final, pdf);
    const pinned = await encodeSealedPdfFrame(
      payload,
      final.purpose,
      pdf.length,
    );
    const replacement = await sealSharedPdf(passphrase, parameters, final, pdf);
    const encoded = await encodeSealedPdfFrame(
      replacement,
      final.purpose,
      pdf.length,
    );
    expect(encoded.frameSha256).not.toBe(pinned.frameSha256);

    const decoded = await decodeSealedPdfFrame(
      encoded.frame,
      final.purpose,
      pdf.length,
    );
    await expect(
      openSharedPdf(passphrase, parameters, final, decoded.payload),
    ).resolves.toEqual(pdf);

    for (const changed of [
      original,
      { ...final, revision: final.revision + 1 },
      { ...final, reviewRevisionId: base.resourceId },
      { ...final, resourceId: base.sourceVersionId },
      { ...final, documentSlot: final.documentSlot + 1 },
      { ...final, sourceVersionId: base.documentId },
      { ...final, finalizationId: issuanceReceiptId },
      { ...final, issuanceReceiptId: finalizationId },
    ]) {
      await expect(
        openSharedPdf(passphrase, parameters, changed, decoded.payload),
      ).rejects.toThrow(invalidOpen);
    }
  });

  it("rejects cross-mode substitution of real frames", async () => {
    const key = generateCompanyKey();
    try {
      const standard = sealEnvelopePayload(
        key,
        {
          mode: "standard",
          companyId: base.companyId,
          envelopeId: base.envelopeId,
          reviewRevisionId: base.reviewRevisionId,
          resourceId: base.resourceId,
          keyVersion: 1,
          purpose: "input-pdf",
        },
        pdf,
      );
      const sealed = await sealSharedPdf(passphrase, parameters, original, pdf);
      const standardFrame = encodeStandardPdfFrame(standard, "input-pdf", 100);
      const sealedFrame = await encodeSealedPdfFrame(sealed, "document", 100);
      await expect(
        decodeSealedPdfFrame(standardFrame.frame, "document", 100),
      ).rejects.toThrow(invalidFrame);
      expect(() =>
        decodeStandardPdfFrame(sealedFrame.frame, "input-pdf", 100),
      ).toThrow("Invalid standard PDF storage frame.");
      await expect(
        encodeSealedPdfFrame(standard, "document", 100),
      ).rejects.toThrow(invalidFrame);
      expect(() => encodeStandardPdfFrame(sealed, "input-pdf", 100)).toThrow(
        "Invalid standard PDF storage frame.",
      );
    } finally {
      key.fill(0);
    }
  });

  it("rejects legacy payloads and unknown versions", async () => {
    const legacy = await sealLegacyEnvelopePayload(
      passphrase,
      parameters,
      {
        companyId: base.companyId,
        envelopeId: base.envelopeId,
        revision: base.revision,
        resourceId: base.resourceId,
        purpose: "document",
      },
      pdf,
    );
    await expect(encodeSealedPdfFrame(legacy, "document", 100)).rejects.toThrow(
      invalidFrame,
    );
    await expect(
      decodeSealedPdfFrame(
        Buffer.concat([legacy.nonce, legacy.ciphertext]),
        "document",
        100,
      ),
    ).rejects.toThrow(invalidFrame);
    for (const version of [0, 1, 3, 255]) {
      const unsupported = vectorFrame.slice();
      unsupported[4] = version;
      await expect(
        decodeSealedPdfFrame(unsupported, "document", 2),
      ).rejects.toThrow(invalidFrame);
    }
  });

  it("rejects invalid fields and budgets before hashing", async () => {
    const digest = vi.spyOn(crypto.subtle, "digest");
    const getter = vi.fn(() => vector.ciphertext);
    const accessor = Object.defineProperty({ ...vector }, "ciphertext", {
      get: getter,
    });
    const { version, nonce, ciphertext } = vector;
    for (const input of [
      { version, nonce, tag: ciphertext },
      { ...vector, version: "2" },
      { ...vector, purpose: "document" },
      { ...vector, [Symbol()]: true },
      { ...vector, nonce: new Uint8Array(11) },
      { ...vector, ciphertext: new Uint8Array(16) },
      Object.create(vector),
      accessor,
    ]) {
      await expect(encodeSealedPdfFrame(input, "document", 2)).rejects.toThrow(
        invalidFrame,
      );
    }
    for (const expected of ["field-submission", "input-pdf", "constructor"]) {
      const purpose = expected as SealedSharedPdfContext["purpose"];
      await expect(encodeSealedPdfFrame(vector, purpose, 2)).rejects.toThrow(
        invalidFrame,
      );
      await expect(
        decodeSealedPdfFrame(vectorFrame, purpose, 2),
      ).rejects.toThrow(invalidFrame);
    }
    for (const remaining of [1, 0, -1, 2.5, NaN, Infinity]) {
      await expect(
        encodeSealedPdfFrame(vector, "document", remaining),
      ).rejects.toThrow(invalidFrame);
      await expect(
        decodeSealedPdfFrame(vectorFrame, "document", remaining),
      ).rejects.toThrow(invalidFrame);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(digest).not.toHaveBeenCalled();
  });

  it("accepts a one-byte PDF payload with its full appended tag", async () => {
    const payload = { ...vector, ciphertext: vector.ciphertext.slice(1) };
    const { frame } = await encodeSealedPdfFrame(payload, "document", 1);
    expect(frame.length).toBe(34);
    const decoded = await decodeSealedPdfFrame(frame, "document", 1);
    expect(decoded.payload).toStrictEqual(payload);
    await expect(
      decodeSealedPdfFrame(frame.subarray(0, -1), "document", 1),
    ).rejects.toThrow(invalidFrame);
  });

  it.each(ceilings)("enforces the %s ceiling", async (purpose, ceiling) => {
    const ciphertext = new Uint8Array(ceiling + 17);
    const payload = { ...vector, ciphertext: ciphertext.subarray(0, -1) };
    const { frame } = await encodeSealedPdfFrame(payload, purpose, ceiling + 1);
    expect(frame.length).toBe(ceiling + 33);
    const decoded = await decodeSealedPdfFrame(frame, purpose, ceiling + 1);
    expect(decoded.payload.ciphertext.length).toBe(ceiling + 16);

    const digest = vi.spyOn(crypto.subtle, "digest");
    const oversized = new Uint8Array(frame.length + 1);
    oversized.set(frame);
    await expect(
      encodeSealedPdfFrame({ ...vector, ciphertext }, purpose, ceiling + 1),
    ).rejects.toThrow(invalidFrame);
    await expect(
      decodeSealedPdfFrame(oversized, purpose, ceiling + 1),
    ).rejects.toThrow(invalidFrame);
    expect(digest).not.toHaveBeenCalled();
  });

  it("snapshots exact byte views before asynchronous measurement", async () => {
    const paddedNonce = Uint8Array.of(255, ...vector.nonce, 255);
    const paddedCiphertext = Uint8Array.of(255, ...vector.ciphertext, 255);
    const nonce = paddedNonce.subarray(1, -1);
    const ciphertext = paddedCiphertext.subarray(1, -1);
    Object.defineProperty(nonce, "byteLength", { value: 1 });
    const encoding = encodeSealedPdfFrame(
      { version: 2, nonce, ciphertext },
      "document",
      2,
    );
    paddedNonce.fill(0);
    paddedCiphertext.fill(0);
    const encoded = await encoding;
    expect(encoded).toStrictEqual({ frame: vectorFrame, frameSha256 });

    const carrier = Uint8Array.of(255, ...encoded.frame, 255);
    const framedView = carrier.subarray(1, -1);
    Object.defineProperty(framedView, "byteOffset", { value: 0 });
    const decoding = decodeSealedPdfFrame(framedView, "document", 2);
    carrier.fill(0);
    encoded.frame.fill(0);
    expect(await decoding).toStrictEqual({ payload: vector, frameSha256 });
  });

  it("rejects detached and shared byte views", async () => {
    const detached = vectorFrame.slice();
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const shared = new Uint8Array(new SharedArrayBuffer(vectorFrame.length));
    shared.set(vectorFrame);
    for (const input of [detached, shared, new Uint16Array(35)]) {
      await expect(decodeSealedPdfFrame(input, "document", 2)).rejects.toThrow(
        invalidFrame,
      );
      await expect(
        encodeSealedPdfFrame({ ...vector, ciphertext: input }, "document", 2),
      ).rejects.toThrow(invalidFrame);
    }
  });
});
