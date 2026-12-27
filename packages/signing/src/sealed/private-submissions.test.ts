// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import {
  generateSealedKeyParameters,
  openEnvelopePayload,
  openSharedPdf,
  sealEnvelopePayload,
  sealSharedPdf,
} from "./payloads.ts";
import {
  generatePrivateCommitmentOpening,
  generateSealedSignerSecret,
  openPrivateCommitmentOpening,
  openPrivateFieldSubmission,
  sealPrivateCommitmentOpening,
  sealPrivateFieldSubmission,
} from "./private-submissions.ts";

function fixtureId(index: number): string {
  return "a4300000-0000-4000-8000-" + index.toString(16).padStart(12, "0");
}

const review = {
  companyId: fixtureId(1),
  envelopeId: fixtureId(2),
  reviewRevisionId: fixtureId(3),
};
const first = {
  ...review,
  revision: 1,
  recipientId: fixtureId(4),
  assemblerId: fixtureId(6),
  submissionId: fixtureId(7),
  resourceId: fixtureId(8),
};
const second = {
  ...first,
  recipientId: fixtureId(5),
  submissionId: fixtureId(9),
  resourceId: fixtureId(10),
};
const openingContext = {
  ...first,
  resourceId: fixtureId(11),
  openingId: fixtureId(12),
};
const documentId = fixtureId(13);
const firstEntries = [
  { fieldId: fixtureId(20), kind: "signature", value: " Synthetic Signer " },
  { fieldId: fixtureId(21), kind: "initials", value: "SS" },
  { fieldId: fixtureId(22), kind: "date", value: "2000-02-29" },
  { fieldId: fixtureId(23), kind: "text", value: " cafe\u0301 " },
  { fieldId: fixtureId(24), kind: "checkbox", value: false },
];
const secondEntry = {
  fieldId: fixtureId(25),
  kind: "signature",
  value: "Another Synthetic Signer",
};
const plan: EnvelopePlan = {
  purpose: "signing",
  recipients: [first, second].map(({ recipientId }) => ({
    id: recipientId,
    role: "signer",
  })),
  routing: { kind: "parallel" },
  documents: [{ id: documentId, pageCount: 1 }],
  fields: (
    ["signature", "initials", "date", "text", "checkbox", "signature"] as const
  ).map((kind, index) => ({
    id: fixtureId(20 + index),
    kind,
    recipientId: index < 5 ? first.recipientId : second.recipientId,
    documentId,
    page: 1,
    rect: { x: 100 * index, y: 100, width: 100, height: 100 },
  })),
};
const firstDraft = {
  ...review,
  recipientId: first.recipientId,
  entries: firstEntries,
};
const secondDraft = {
  ...review,
  recipientId: second.recipientId,
  entries: [secondEntry],
};
const sealError = "Unable to seal private signing data.";
const openError = "Unable to open private signing data.";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sealed signer-private submissions", () => {
  it("opens fields in independent signer and assembler sessions", async () => {
    const firstSecret = generateSealedSignerSecret();
    const secondSecret = generateSealedSignerSecret();
    expect(firstSecret).toHaveLength(32);
    expect(secondSecret).not.toEqual(firstSecret);

    const firstPayload = await sealPrivateFieldSubmission(
      firstSecret,
      first,
      plan,
      { ...firstDraft, entries: firstEntries.slice().reverse() },
    );
    const secondPayload = await sealPrivateFieldSubmission(
      secondSecret,
      second,
      plan,
      secondDraft,
    );
    for (const [secret, context, payload, draft] of [
      [firstSecret, first, firstPayload, firstDraft],
      [secondSecret, second, secondPayload, secondDraft],
    ] as const) {
      await expect(
        openPrivateFieldSubmission(secret, context, plan, payload),
      ).resolves.toEqual(draft);
      // Fresh object and byte views represent the other browser after handoff.
      const assemblerDraft = await openPrivateFieldSubmission(
        secret.slice(),
        structuredClone(context),
        structuredClone(plan),
        structuredClone(payload),
      );
      expect(assemblerDraft).toEqual(draft);
      expect(Object.isFrozen(assemblerDraft)).toBe(true);
      expect(Object.isFrozen(assemblerDraft.entries)).toBe(true);
    }
    await expect(
      openPrivateFieldSubmission(firstSecret, second, plan, secondPayload),
    ).rejects.toThrow(openError);
    await expect(
      openPrivateFieldSubmission(secondSecret, first, plan, firstPayload),
    ).rejects.toThrow(openError);
  });

  it("binds each identity and validates against the pinned plan", async () => {
    const secret = generateSealedSignerSecret();
    const payload = await sealPrivateFieldSubmission(
      secret,
      first,
      plan,
      firstDraft,
    );
    for (const key of [
      "companyId",
      "envelopeId",
      "reviewRevisionId",
      "recipientId",
      "assemblerId",
      "submissionId",
      "resourceId",
    ] as const) {
      await expect(
        openPrivateFieldSubmission(
          secret,
          { ...first, [key]: fixtureId(40) },
          plan,
          payload,
        ),
      ).rejects.toThrow(openError);
    }
    await expect(
      openPrivateFieldSubmission(
        secret,
        { ...first, revision: 2 },
        plan,
        payload,
      ),
    ).rejects.toThrow(openError);
    const changedPlan = {
      ...plan,
      fields: plan.fields.map((field) =>
        field.id === firstEntries[1].fieldId
          ? { ...field, id: fixtureId(40) }
          : field,
      ),
    };
    await expect(
      openPrivateFieldSubmission(secret, first, changedPlan, payload),
    ).rejects.toThrow(openError);
  });

  it("binds openings to purpose, commitment and submission", async () => {
    const secret = generateSealedSignerSecret();
    const opening = generatePrivateCommitmentOpening();
    const payload = await sealPrivateCommitmentOpening(
      secret,
      openingContext,
      opening,
    );
    await expect(
      openPrivateCommitmentOpening(
        secret.slice(),
        openingContext,
        structuredClone(payload),
      ),
    ).resolves.toEqual(opening);
    for (const key of [
      "openingId",
      "submissionId",
      "resourceId",
      "recipientId",
      "assemblerId",
    ] as const) {
      await expect(
        openPrivateCommitmentOpening(
          secret,
          { ...openingContext, [key]: fixtureId(40) },
          payload,
        ),
      ).rejects.toThrow(openError);
    }
    const { openingId, ...fieldContext } = openingContext;
    await expect(
      openPrivateFieldSubmission(secret, fieldContext, plan, payload),
    ).rejects.toThrow(openError);
    const alternateOpening = await sealPrivateCommitmentOpening(
      secret,
      { ...openingContext, openingId: fixtureId(41) },
      opening,
    );
    await expect(
      openPrivateCommitmentOpening(
        secret,
        { ...fieldContext, openingId },
        alternateOpening,
      ),
    ).rejects.toThrow(openError);
  });

  it("isolates private data from shared and legacy profiles", async () => {
    const passphrase = "Synthetic common passphrase data";
    const secret = generateSealedSignerSecret();
    const opening = generatePrivateCommitmentOpening();
    const payload = await sealPrivateFieldSubmission(
      secret,
      first,
      plan,
      firstDraft,
    );
    const protectedOpening = await sealPrivateCommitmentOpening(
      secret,
      openingContext,
      opening,
    );
    const parameters = generateSealedKeyParameters();
    const { companyId, envelopeId, revision, resourceId } = first;
    const legacy = {
      companyId,
      envelopeId,
      revision,
      resourceId,
      purpose: "field-submission",
    };
    const shared = {
      ...review,
      revision,
      resourceId,
      purpose: "document",
      documentId,
      documentSlot: 1,
      sourceVersionId: fixtureId(44),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(firstDraft));
    const legacyPayload = await sealEnvelopePayload(
      passphrase,
      parameters,
      legacy,
      bytes,
    );
    const sharedPayload = await sealSharedPdf(
      passphrase,
      parameters,
      shared,
      bytes,
    );
    const commonBytes = new TextEncoder().encode(passphrase);
    for (const wrongSecret of [passphrase, commonBytes]) {
      await expect(
        openPrivateFieldSubmission(wrongSecret, first, plan, payload),
      ).rejects.toThrow(openError);
      await expect(
        openPrivateCommitmentOpening(
          wrongSecret,
          openingContext,
          protectedOpening,
        ),
      ).rejects.toThrow(openError);
    }
    const { salt, nonce, ciphertext } = payload;
    await expect(
      openEnvelopePayload(passphrase, parameters, legacy, {
        version: 1,
        nonce,
        ciphertext,
      }),
    ).rejects.toThrow("Unable to open envelope payload.");
    await expect(
      openSharedPdf(passphrase, parameters, shared, {
        version: 2,
        nonce,
        ciphertext,
      }),
    ).rejects.toThrow("Unable to open shared PDF.");
    for (const candidate of [legacyPayload, sharedPayload]) {
      await expect(
        openPrivateFieldSubmission(secret, first, plan, { ...candidate, salt }),
      ).rejects.toThrow(openError);
      await expect(
        openPrivateFieldSubmission(secret, first, plan, {
          ...candidate,
          salt,
          version: 3,
        }),
      ).rejects.toThrow(openError);
    }
    expect(Object.keys(payload).sort()).toEqual([
      "ciphertext",
      "nonce",
      "salt",
      "version",
    ]);
  });

  it("generates fresh salt and nonce and rejects tampering", async () => {
    const secret = generateSealedSignerSecret();
    const opening = generatePrivateCommitmentOpening();
    expect(opening).toHaveLength(32);
    const firstPayload = await sealPrivateCommitmentOpening(
      secret,
      openingContext,
      opening,
    );
    const retry = await sealPrivateCommitmentOpening(
      secret,
      openingContext,
      opening,
    );
    expect(firstPayload.salt).toHaveLength(16);
    expect(firstPayload.nonce).toHaveLength(12);
    expect(firstPayload.salt).not.toEqual(retry.salt);
    expect(firstPayload.nonce).not.toEqual(retry.nonce);
    expect(firstPayload.ciphertext).not.toEqual(retry.ciphertext);
    for (const key of ["salt", "nonce", "ciphertext"] as const) {
      const altered = firstPayload[key].slice();
      altered[0] ^= 1;
      await expect(
        openPrivateCommitmentOpening(secret, openingContext, {
          ...firstPayload,
          [key]: altered,
        }),
      ).rejects.toThrow(openError);
    }
  });

  it("rejects malformed inputs before importing a key", async () => {
    const secret = generateSealedSignerSecret();
    const accessor = vi.fn(() => first.assemblerId);
    const malformed = Object.defineProperty({ ...first }, "assemblerId", {
      get: accessor,
    });
    const payload = {
      version: 3,
      salt: new Uint8Array(16),
      nonce: new Uint8Array(12),
      ciphertext: new Uint8Array(17),
    };
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    for (const input of [
      { ...firstDraft, entries: [secondEntry] },
      { ...firstDraft, entries: firstEntries.slice(1) },
      { ...firstDraft, entries: [...firstEntries, firstEntries[0]] },
      {
        ...firstDraft,
        entries: firstEntries.map((entry) =>
          entry.kind === "text" ? { ...entry, value: "x".repeat(1025) } : entry,
        ),
      },
      {
        ...firstDraft,
        entries: Array.from({ length: 1025 }, () => firstEntries[0]),
      },
    ]) {
      await expect(
        sealPrivateFieldSubmission(secret, first, plan, input),
      ).rejects.toThrow(sealError);
    }
    for (const invalid of [
      malformed,
      { ...first, purpose: "document" },
      { ...first, revision: 0 },
    ]) {
      await expect(
        sealPrivateFieldSubmission(secret, invalid, plan, firstDraft),
      ).rejects.toThrow(sealError);
    }
    for (const invalid of [
      { ...payload, salt: new Uint8Array(15) },
      { ...payload, nonce: new Uint8Array(13) },
      { ...payload, ciphertext: new Uint8Array(16) },
      { ...payload, ciphertext: new Uint8Array(4 * 1024 * 1024 + 17) },
      { ...payload, ciphertext: new Uint8Array(new SharedArrayBuffer(17)) },
      { ...payload, expectedContext: first },
    ]) {
      await expect(
        openPrivateFieldSubmission(secret, first, plan, invalid),
      ).rejects.toThrow(openError);
    }
    await expect(
      sealPrivateCommitmentOpening(secret, openingContext, new Uint8Array(33)),
    ).rejects.toThrow(sealError);
    await expect(
      openPrivateCommitmentOpening(secret, openingContext, payload),
    ).rejects.toThrow(openError);
    expect(accessor).not.toHaveBeenCalled();
    expect(importKey).not.toHaveBeenCalled();
  });

  it("snapshots exact byte spans and clears owned copies", async () => {
    const secretBuffer = new Uint8Array(34).fill(9);
    const secret = secretBuffer.subarray(1, 33);
    secret.set(generateSealedSignerSecret());
    const openingBuffer = new Uint8Array(34).fill(7);
    const opening = openingBuffer.subarray(1, 33);
    opening.set(generatePrivateCommitmentOpening());
    const originalSecret = secret.slice();
    const originalOpening = opening.slice();
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const encrypt = vi.spyOn(crypto.subtle, "encrypt");
    const pending = sealPrivateCommitmentOpening(
      secret,
      openingContext,
      opening,
    );
    secret.fill(0);
    opening.fill(0);
    const payload = await pending;
    expect(encrypt.mock.calls[0]?.[2]).toEqual(new Uint8Array(32));
    expect(importKey.mock.calls[0]?.[1]).toEqual(new Uint8Array(32));
    await expect(
      openPrivateCommitmentOpening(originalSecret, openingContext, payload),
    ).resolves.toEqual(originalOpening);
    expect(importKey.mock.calls[1]?.[1]).toEqual(new Uint8Array(32));
    expect(secretBuffer[0]).toBe(9);
    expect(secretBuffer[33]).toBe(9);
    expect(openingBuffer[0]).toBe(7);
    expect(openingBuffer[33]).toBe(7);
  });

  it("clears owned copies when Web Crypto rejects", async () => {
    const secret = generateSealedSignerSecret();
    const opening = generatePrivateCommitmentOpening();
    const original = opening.slice();
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const encrypt = vi.spyOn(crypto.subtle, "encrypt");
    encrypt.mockRejectedValueOnce(new Error("synthetic encrypt failure"));
    await expect(
      sealPrivateCommitmentOpening(secret, openingContext, opening),
    ).rejects.toThrow(sealError);
    expect(encrypt.mock.calls[0]?.[2]).toEqual(new Uint8Array(32));
    expect(importKey.mock.calls[0]?.[1]).toEqual(new Uint8Array(32));
    expect(opening).toEqual(original);
    importKey.mockRejectedValueOnce(new Error("synthetic import failure"));
    await expect(
      sealPrivateCommitmentOpening(secret, openingContext, opening),
    ).rejects.toThrow(sealError);
    expect(importKey.mock.calls[1]?.[1]).toEqual(new Uint8Array(32));
  });

  it("erases draft bytes and rejects noncanonical JSON", async () => {
    const secret = generateSealedSignerSecret();
    const canonical = await sealPrivateFieldSubmission(
      secret,
      first,
      plan,
      firstDraft,
    );
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const decoded: Uint8Array[] = [];
    vi.spyOn(crypto.subtle, "decrypt").mockImplementation(async (...args) => {
      const plaintext = await decrypt(...args);
      decoded.push(new Uint8Array(plaintext));
      return plaintext;
    });
    await expect(
      openPrivateFieldSubmission(secret, first, plan, canonical),
    ).resolves.toEqual(firstDraft);
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    // Authenticate a malformed record to exercise post-decryption validation.
    const noncanonical = new TextEncoder().encode(
      " " + JSON.stringify(firstDraft),
    );
    vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce((params, key) =>
      encrypt(params, key, noncanonical),
    );
    const payload = await sealPrivateFieldSubmission(
      secret,
      first,
      plan,
      firstDraft,
    );
    await expect(
      openPrivateFieldSubmission(secret, first, plan, payload),
    ).rejects.toThrow(openError);
    expect(decoded).toHaveLength(2);
    expect(
      decoded.every(
        (bytes) => bytes.length > 0 && bytes.every((byte) => byte === 0),
      ),
    ).toBe(true);
  });
});
