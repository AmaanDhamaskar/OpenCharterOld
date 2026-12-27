// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  generateSealedKeyParameters,
  generateSealedPdfResourceId,
  openEnvelopePayload,
  openSharedPdf,
  sealEnvelopePayload,
  sealSharedPdf,
  type SealedSharedPdfContext,
} from "./payloads.ts";

const passphrase = "Fictional passphrase for shared PDF tests";
const parameters = {
  version: 1,
  iterations: 600_000,
  salt: "000102030405060708090a0b0c0d0e0f",
};
const pdf = new TextEncoder().encode("%PDF-1.7\nSynthetic bytes");
const openError = "Unable to open shared PDF.";
const sealError = "Unable to seal shared PDF.";
const changedId = "aaaaaaaa-0000-4000-8000-000000000099";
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
const normalized = { ...base, purpose: "normalized-pdf" } as const;
const candidate = {
  ...base,
  purpose: "seal-candidate",
  finalizationId,
} as const;
const released = {
  ...base,
  purpose: "final-output",
  finalizationId,
  issuanceReceiptId,
} as const;
const contexts: readonly SealedSharedPdfContext[] = [
  original,
  normalized,
  candidate,
  released,
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sealed shared PDFs", () => {
  it("generates distinct immutable artifact identifiers", () => {
    const id = generateSealedPdfResourceId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(generateSealedPdfResourceId()).not.toBe(id);
  });

  it.each(contexts)(
    "recovers $purpose independently and rejects every other purpose with the same IDs",
    async (context) => {
      const profile = generateSealedKeyParameters();
      const sender = { ...context };
      const recipient = {
        ...context,
        resourceId: context.resourceId.toUpperCase(),
      };
      const framed = Uint8Array.from([1, ...pdf, 2]);
      const pending = sealSharedPdf(
        passphrase,
        profile,
        sender,
        framed.subarray(1, -1),
      );
      framed.fill(0);
      sender.revision++;
      const payload = await pending;
      expect(Object.keys(payload).sort()).toEqual([
        "ciphertext",
        "nonce",
        "version",
      ]);
      expect(payload.version).toBe(2);

      await expect(
        openSharedPdf(passphrase, { ...profile }, recipient, payload),
      ).resolves.toEqual(pdf);

      for (const other of contexts) {
        if (other.purpose === context.purpose) continue;
        await expect(
          openSharedPdf(passphrase, profile, other, payload),
        ).rejects.toThrow(openError);
      }
    },
  );

  it("matches the independent Web Crypto encoding", async () => {
    const utf8 = new TextEncoder();
    const identity =
      "aaaaaaaa-0000-4000-8000-000000000001:" +
      "aaaaaaaa-0000-4000-8000-000000000002:7:" +
      "aaaaaaaa-0000-4000-8000-000000000003";
    const salt = Uint8Array.from([
      ...utf8.encode(`opencharter:sealed-envelope:kdf:2:${identity}:`),
      ...Array.from({ length: 16 }, (_, index) => index),
    ]);
    const additionalData = utf8.encode(
      `opencharter:sealed-envelope:payload:2:${identity}:final-output:` +
        "aaaaaaaa-0000-4000-8000-000000000004:" +
        "aaaaaaaa-0000-4000-8000-000000000005:2:" +
        "aaaaaaaa-0000-4000-8000-000000000006:" +
        "aaaaaaaa-0000-4000-8000-000000000007:" +
        "aaaaaaaa-0000-4000-8000-000000000008",
    );
    const material = await crypto.subtle.importKey(
      "raw",
      utf8.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600_000 },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const algorithm = { name: "AES-GCM", additionalData, tagLength: 128 };
    const payload = await sealSharedPdf(passphrase, parameters, released, pdf);
    const plaintext = await crypto.subtle.decrypt(
      { ...algorithm, iv: payload.nonce },
      key,
      payload.ciphertext,
    );
    expect(new Uint8Array(plaintext)).toEqual(pdf);

    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { ...algorithm, iv: nonce },
      key,
      pdf,
    );
    await expect(
      openSharedPdf(passphrase, parameters, released, {
        version: 2,
        nonce,
        ciphertext: new Uint8Array(ciphertext),
      }),
    ).resolves.toEqual(pdf);
  });

  it("rejects changes to each binding or recovery secret", async () => {
    const payload = await sealSharedPdf(passphrase, parameters, released, pdf);
    const changedBindings = [
      { companyId: changedId },
      { envelopeId: changedId },
      { revision: base.revision + 1 },
      { reviewRevisionId: changedId },
      { resourceId: changedId },
      { documentId: changedId },
      { documentSlot: base.documentSlot + 1 },
      { sourceVersionId: changedId },
      { finalizationId: changedId },
      { issuanceReceiptId: changedId },
    ];
    for (const changed of changedBindings) {
      await expect(
        openSharedPdf(
          passphrase,
          parameters,
          { ...released, ...changed },
          payload,
        ),
      ).rejects.toThrow(openError);
    }
    await expect(
      openSharedPdf(passphrase + "!", parameters, released, payload),
    ).rejects.toThrow(openError);
    await expect(
      openSharedPdf(
        passphrase,
        { ...parameters, salt: "01" + parameters.salt.slice(2) },
        released,
        payload,
      ),
    ).rejects.toThrow(openError);
  });

  it.each(["document", "field-submission", "final-output"])(
    "preserves profile 1 %s and rejects conversion by version relabeling",
    async (purpose) => {
      const { companyId, envelopeId, revision, resourceId } = base;
      const legacy = { companyId, envelopeId, revision, resourceId, purpose };
      const oldPayload = await sealEnvelopePayload(
        passphrase,
        parameters,
        legacy,
        pdf,
      );
      const current = purpose === "final-output" ? released : original;
      const newPayload = await sealSharedPdf(
        passphrase,
        parameters,
        current,
        pdf,
      );

      await expect(
        openEnvelopePayload(passphrase, parameters, legacy, oldPayload),
      ).resolves.toEqual(pdf);
      for (const payload of [oldPayload, { ...oldPayload, version: 2 }]) {
        await expect(
          openSharedPdf(passphrase, parameters, current, payload),
        ).rejects.toThrow(openError);
      }
      for (const payload of [newPayload, { ...newPayload, version: 1 }]) {
        await expect(
          openEnvelopePayload(passphrase, parameters, legacy, payload),
        ).rejects.toThrow("Unable to open envelope payload.");
      }
    },
  );

  it("rejects private and malformed input before key import", async () => {
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const accessor = vi.fn(() => base.reviewRevisionId);
    const payload = {
      version: 2,
      nonce: new Uint8Array(12),
      ciphertext: new Uint8Array(17),
    };
    const invalidContexts = [
      { ...base, purpose: "field-submission" },
      { ...base, purpose: "private-field-submission" },
      { ...base, purpose: "signing-evidence" },
      { ...original, reviewRevisionId: changedId + ":document" },
      { ...original, revision: 0 },
      { ...original, documentSlot: 9 },
      { ...original, finalizationId },
      { ...candidate, issuanceReceiptId },
      { ...base, purpose: "seal-candidate" },
      { ...candidate, purpose: "final-output" },
      Object.create(original),
      Object.defineProperty({ ...original }, "reviewRevisionId", {
        get: accessor,
      }),
    ];
    for (const invalid of invalidContexts) {
      await expect(
        sealSharedPdf(passphrase, parameters, invalid, pdf),
      ).rejects.toThrow(sealError);
      await expect(
        openSharedPdf(passphrase, parameters, invalid, payload),
      ).rejects.toThrow(openError);
    }
    for (const invalid of [
      { ...payload, nonce: new Uint8Array(11) },
      { ...payload, ciphertext: new Uint8Array(16) },
      { ...payload, purpose: original.purpose },
      { ...payload, version: 1 },
    ]) {
      await expect(
        openSharedPdf(passphrase, parameters, original, invalid),
      ).rejects.toThrow(openError);
    }
    await expect(
      sealSharedPdf(
        passphrase,
        { ...parameters, iterations: 600_001 },
        original,
        pdf,
      ),
    ).rejects.toThrow(sealError);
    expect(accessor).not.toHaveBeenCalled();
    expect(importKey).not.toHaveBeenCalled();
  });

  it.each(contexts)("bounds $purpose bytes", async (context) => {
    const maxBytes = (context.purpose === "document" ? 8 : 16) * 1024 * 1024;
    const bytes = new Uint8Array(maxBytes + 1);
    bytes[maxBytes - 1] = 255;
    const exact = bytes.subarray(0, maxBytes);
    const payload = await sealSharedPdf(passphrase, parameters, context, exact);
    expect(payload.ciphertext.byteLength).toBe(maxBytes + 16);
    const read = await openSharedPdf(passphrase, parameters, context, payload);
    expect(Buffer.compare(read, exact)).toBe(0);

    const importKey = vi.spyOn(crypto.subtle, "importKey");
    await expect(
      sealSharedPdf(passphrase, parameters, context, bytes),
    ).rejects.toThrow(sealError);
    await expect(
      openSharedPdf(passphrase, parameters, context, {
        ...payload,
        ciphertext: new Uint8Array(maxBytes + 17),
      }),
    ).rejects.toThrow(openError);
    expect(importKey).not.toHaveBeenCalled();
  });
});
