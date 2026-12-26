// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { Cipheriv, randomUUID } from "node:crypto";
import { types } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  openDocumentPayload,
  sealDocumentPayload,
  type DocumentEncryptionContext,
} from "./document-payloads.ts";
import { generateWrappedEnvelopeKey } from "./envelope-keys.ts";
import { createPayloadCipher } from "./payload-cipher.ts";
import {
  generateSealedKeyParameters,
  openEnvelopePayload,
  sealEnvelopePayload,
  type SealedEnvelopeContext,
} from "./sealed/payloads.ts";
import {
  openSigningMetadata,
  sealSigningMetadata,
  type SigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const context: SigningMetadataContext = {
  companyId: randomUUID(),
  envelopeId: randomUUID(),
  reviewRevisionId: randomUUID(),
  mode: "standard",
  assignmentId: randomUUID(),
  resourceId: randomUUID(),
  purpose: "delivery-contact",
};
const contact = {
  purpose: "delivery-contact",
  email: "Example+recipient@example.invalid",
} as const;
const evidence = {
  purpose: "signing-evidence",
  addressSource: "direct",
  ipAddress: "192.0.2.11",
} as const;
const sealError = /^Unable to seal signing metadata\.$/;
const openError = /^Unable to open signing metadata\.$/;

function hasClearedBytes(value: unknown): boolean {
  return (
    types.isUint8Array(value) &&
    value.length > 0 &&
    value.every((byte) => byte === 0)
  );
}

// Produce authenticated test fixtures that bypass the projection on write.
function sealRawMetadata(companyKey: Uint8Array, json: string) {
  const domain = "opencharter:signing-metadata";
  const cipher = createPayloadCipher(domain, 1, 512);
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    mode,
    assignmentId,
    resourceId,
    purpose,
  } = context;
  const aad = Buffer.from(
    `${domain}:1:${companyId}:${envelopeId}:${reviewRevisionId}:${mode}:${assignmentId}:${resourceId}:${purpose}`,
  );
  const bytes = Buffer.from(json);
  try {
    return cipher.seal(companyKey, aad, bytes);
  } finally {
    bytes.fill(0);
  }
}

describe("private signing metadata", () => {
  let companyKey: Buffer;

  beforeEach(() => {
    companyKey = generateCompanyKey();
  });

  afterEach(() => {
    companyKey.fill(0);
  });

  it.each(["standard", "sealed"] as const)(
    "round-trips bounded contact and signing evidence in %s mode",
    (mode) => {
      const projections: SigningMetadata[] = [
        contact,
        evidence,
        {
          purpose: "signing-evidence",
          addressSource: "trusted-proxy",
          ipAddress: "2001:db8::1",
        },
        {
          purpose: "signing-evidence",
          addressSource: "unavailable",
          ipAddress: null,
        },
      ];
      for (const metadata of projections) {
        const expected = { ...context, mode, purpose: metadata.purpose };
        const sealed = sealSigningMetadata(companyKey, expected, metadata);
        const persisted: unknown = JSON.parse(JSON.stringify(sealed));

        expect(Object.keys(sealed).sort()).toEqual([
          "ciphertext",
          "formatVersion",
          "nonce",
          "tag",
        ]);
        expect(
          JSON.stringify(sealed).includes(contact.email) ||
            JSON.stringify(sealed).includes(evidence.ipAddress),
        ).toBe(false);
        expect(
          JSON.stringify(
            openSigningMetadata(companyKey, expected, persisted),
          ) === JSON.stringify(metadata),
        ).toBe(true);
        expect(
          sealed.nonce !==
            sealSigningMetadata(companyKey, expected, metadata).nonce,
        ).toBe(true);
      }
    },
  );

  it("rejects substitution for every authenticated field and a wrong key", () => {
    const evidenceContext: SigningMetadataContext = {
      ...context,
      purpose: "signing-evidence",
    };
    const sealed = sealSigningMetadata(companyKey, evidenceContext, evidence);
    for (const alternative of [
      { ...evidenceContext, companyId: randomUUID() },
      { ...evidenceContext, envelopeId: randomUUID() },
      { ...evidenceContext, reviewRevisionId: randomUUID() },
      { ...evidenceContext, mode: "sealed" },
      { ...evidenceContext, assignmentId: randomUUID() },
      { ...evidenceContext, resourceId: randomUUID() },
      { ...evidenceContext, purpose: "delivery-contact" },
    ] as const) {
      expect(() =>
        openSigningMetadata(companyKey, alternative, sealed),
      ).toThrow(openError);
    }

    const otherCompanyKey = generateCompanyKey();
    try {
      expect(() =>
        openSigningMetadata(otherCompanyKey, evidenceContext, sealed),
      ).toThrow(openError);
    } finally {
      otherCompanyKey.fill(0);
    }
  });

  it("requires every context field and rejects malformed identities", () => {
    const sealed = sealSigningMetadata(companyKey, context, contact);
    const omittedFields = Object.keys(context).map((field) =>
      Object.fromEntries(
        Object.entries(context).filter(([key]) => key !== field),
      ),
    );
    for (const invalid of [
      ...omittedFields,
      null,
      [],
      { ...context, mode: "other" },
      { ...context, purpose: "analytics" },
      { ...context, reviewRevisionId: 1 },
      { ...context, reviewRevisionId: context.reviewRevisionId + "\n" },
      { ...context, companyId: "a".repeat(100) },
      { ...context, envelopeId: "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF" },
      { ...context, recipientId: context.assignmentId },
      { ...context, [Symbol("extra")]: true },
    ]) {
      expect(() =>
        sealSigningMetadata(
          companyKey,
          invalid as SigningMetadataContext,
          contact,
        ),
      ).toThrow(sealError);
      expect(() =>
        openSigningMetadata(
          companyKey,
          invalid as SigningMetadataContext,
          sealed,
        ),
      ).toThrow(openError);
    }
  });

  it("accepts a mailbox at the local-part, label and total length limits", () => {
    const email = `${"a".repeat(64)}@b-${"b".repeat(61)}.${"c".repeat(63)}.${"d".repeat(51)}.e.invalid`;
    const maximumContact = { ...contact, email };
    expect(email.length).toBe(254);
    const sealed = sealSigningMetadata(companyKey, context, maximumContact);
    const opened = openSigningMetadata(companyKey, context, sealed);
    expect(
      opened.purpose === "delivery-contact" && opened.email === email,
    ).toBe(true);
    expect(() =>
      sealSigningMetadata(companyKey, context, {
        ...contact,
        email: email + "a",
      }),
    ).toThrow(sealError);
  });

  it.each([
    "signer@-dept.example.invalid",
    "signer@dept-.example.invalid",
    `signer@${"a".repeat(64)}.example.invalid`,
  ])("rejects an invalid domain label on write and recovery (%s)", (email) => {
    const invalidContact = { ...contact, email };
    expect(() =>
      sealSigningMetadata(companyKey, context, invalidContact),
    ).toThrow(sealError);
    const authenticated = sealRawMetadata(
      companyKey,
      JSON.stringify(invalidContact),
    );
    expect(() =>
      openSigningMetadata(companyKey, context, authenticated),
    ).toThrow(openError);
  });

  it("rejects unchecked contact fields and general-purpose payloads", () => {
    const inherited = Object.setPrototypeOf(
      { purpose: "delivery-contact" },
      { email: contact.email },
    );
    for (const invalid of [
      null,
      JSON.stringify(contact),
      new Uint8Array(32),
      evidence,
      inherited,
      { purpose: "delivery-contact" },
      { ...contact, email: ["recipient@example.invalid"] },
      { ...contact, email: "name <recipient@example.invalid>" },
      { ...contact, email: "a@example.invalid,b@example.invalid" },
      { ...contact, email: `${contact.email}\n` },
      { ...contact, email: `${"a".repeat(65)}@example.invalid` },
      { ...contact, email: "a".repeat(384) },
      ...[
        "document",
        "fieldValues",
        "passphrase",
        "guestCode",
        "viewerAnalytics",
      ].map((field) => ({ ...contact, [field]: "synthetic" })),
    ]) {
      expect(() => sealSigningMetadata(companyKey, context, invalid)).toThrow(
        sealError,
      );
    }
  });

  it("requires precise IP provenance or an explicit unavailable observation", () => {
    const expected = { ...context, purpose: "signing-evidence" } as const;
    for (const invalid of [
      contact,
      { ...evidence, pageViews: 2 },
      { ...evidence, addressSource: "browser" },
      { ...evidence, addressSource: "unavailable" },
      { ...evidence, addressSource: undefined },
      { ...evidence, ipAddress: null },
      { ...evidence, ipAddress: "192.000.2.11" },
      { ...evidence, ipAddress: "192.0.2.11\n" },
      { ...evidence, ipAddress: "192.0.2.11/24" },
      { ...evidence, ipAddress: "192.0.2.11:443" },
      { ...evidence, ipAddress: "192.0.2.11, 192.0.2.12" },
      { ...evidence, ipAddress: "[2001:db8::1]" },
      { ...evidence, ipAddress: "2001:db8::1%device" },
      { ...evidence, ipAddress: "0".repeat(46) },
      { purpose: "signing-evidence", addressSource: "unavailable" },
    ]) {
      expect(() => sealSigningMetadata(companyKey, expected, invalid)).toThrow(
        sealError,
      );
    }
  });

  it("does not invoke getters or proxy traps in input records", () => {
    const sealed = sealSigningMetadata(companyKey, context, contact);
    const read = vi.fn(() => {
      throw new Error("Unexpected property access.");
    });
    const proxied = new Proxy(contact, { ownKeys: read, get: read });
    const contactGetter = Object.defineProperty({ ...contact }, "email", {
      get: read,
    });
    const contextGetter = Object.defineProperty(
      { ...context },
      "assignmentId",
      {
        get: read,
      },
    );
    const envelopeGetter = Object.defineProperty({ ...sealed }, "ciphertext", {
      get: read,
    });

    expect(() => sealSigningMetadata(companyKey, context, proxied)).toThrow(
      sealError,
    );
    expect(() =>
      sealSigningMetadata(companyKey, context, contactGetter),
    ).toThrow(sealError);
    expect(() =>
      sealSigningMetadata(companyKey, contextGetter, contact),
    ).toThrow(sealError);
    expect(() =>
      openSigningMetadata(companyKey, context, envelopeGetter),
    ).toThrow(openError);
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects malformed, tampered and over-limit ciphertext", () => {
    const sealed = sealSigningMetadata(companyKey, context, contact);
    const { formatVersion, nonce, ciphertext } = sealed;
    const tampered = (["nonce", "tag", "ciphertext"] as const).map((field) => {
      const bytes = Buffer.from(sealed[field], "base64url");
      bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
      return { ...sealed, [field]: bytes.toString("base64url") };
    });

    for (const invalid of [
      ...tampered,
      null,
      JSON.stringify(sealed),
      { formatVersion, nonce, ciphertext },
      { ...sealed, formatVersion: 2 },
      { ...sealed, nonce: sealed.nonce.slice(1) },
      { ...sealed, ciphertext: sealed.ciphertext.slice(1) },
      { ...sealed, ciphertext: sealed.ciphertext + "=" },
      { ...sealed, tag: "" },
      Object.defineProperty({ ...sealed }, "extra", { value: true }),
      sealRawMetadata(companyKey, "x".repeat(385)),
    ]) {
      expect(() => openSigningMetadata(companyKey, context, invalid)).toThrow(
        openError,
      );
    }
  });

  it("validates authenticated data as the expected canonical projection", () => {
    for (const json of [
      "invalid JSON",
      JSON.stringify(evidence),
      JSON.stringify({ ...contact, arbitrary: "synthetic" }),
      JSON.stringify({ ...contact, email: "a".repeat(255) }),
      `{"email":"${contact.email}","purpose":"delivery-contact"}`,
      `{"purpose":"delivery-contact","email":"${contact.email}","email":"${contact.email}"}`,
    ]) {
      expect(() =>
        openSigningMetadata(
          companyKey,
          context,
          sealRawMetadata(companyKey, json),
        ),
      ).toThrow(openError);
    }
  });

  it("separates metadata from other company-key payloads in both directions", () => {
    const documentContext: DocumentEncryptionContext = {
      companyId: context.companyId,
      documentId: context.envelopeId,
      versionId: context.reviewRevisionId,
      purpose: "original",
    };
    const sealedDocument = sealDocumentPayload(
      companyKey,
      documentContext,
      new Uint8Array(32),
    );
    const sealedContact = sealSigningMetadata(companyKey, context, contact);
    const { envelopeKey, wrappedKey } = generateWrappedEnvelopeKey(companyKey, {
      companyId: context.companyId,
      envelopeId: context.envelopeId,
      mode: "standard",
      keyVersion: 1,
    });
    try {
      expect(() =>
        openSigningMetadata(companyKey, context, sealedDocument),
      ).toThrow(openError);
      expect(() =>
        openSigningMetadata(companyKey, context, wrappedKey),
      ).toThrow(openError);
      expect(() =>
        openDocumentPayload(companyKey, documentContext, sealedContact),
      ).toThrow(/^Unable to open document payload\.$/);
    } finally {
      envelopeKey.fill(0);
    }
  });

  it("keeps private routing and evidence outside the sealed content key", async () => {
    const sharedSealedKey = generateCompanyKey();
    const browserContext: SealedEnvelopeContext = {
      companyId: context.companyId,
      envelopeId: context.envelopeId,
      revision: 1,
      resourceId: context.resourceId,
      purpose: "document",
    };
    const passphrase = "synthetic sealed browser fixture";
    const parameters = generateSealedKeyParameters();
    try {
      const sealedDocument = await sealEnvelopePayload(
        passphrase,
        parameters,
        browserContext,
        Uint8Array.of(1),
      );

      for (const metadata of [contact, evidence]) {
        const expected = {
          ...context,
          mode: "sealed",
          purpose: metadata.purpose,
        } as const;
        const sealed = sealSigningMetadata(companyKey, expected, metadata);
        expect(() =>
          openSigningMetadata(sharedSealedKey, expected, sealed),
        ).toThrow(openError);
        expect(() =>
          openSigningMetadata(companyKey, expected, sealedDocument),
        ).toThrow(openError);
        await expect(
          openEnvelopePayload(passphrase, parameters, browserContext, sealed),
        ).rejects.toThrow(/^Unable to open envelope payload\.$/);
      }
    } finally {
      sharedSealedKey.fill(0);
    }
  });

  it("clears its serialized write bytes after success and cipher failure", () => {
    using update = vi.spyOn(Cipheriv.prototype, "update");

    sealSigningMetadata(companyKey, context, contact);
    expect(hasClearedBytes(update.mock.calls[0]?.[0])).toBe(true);

    update.mockImplementationOnce(() => {
      throw new Error("Synthetic cipher error.");
    });
    expect(() => sealSigningMetadata(companyKey, context, contact)).toThrow(
      sealError,
    );
    expect(hasClearedBytes(update.mock.calls[1]?.[0])).toBe(true);
    expect(companyKey.some((byte) => byte !== 0)).toBe(true);
  });

  it("clears authenticated plaintext after successful and failed validation", () => {
    const sealed = sealSigningMetadata(companyKey, context, contact);
    const invalid = sealRawMetadata(companyKey, "invalid JSON");
    using toString = vi.spyOn(Buffer.prototype, "toString");

    openSigningMetadata(companyKey, context, sealed);
    expect(() => openSigningMetadata(companyKey, context, invalid)).toThrow(
      openError,
    );

    const decoded = toString.mock.contexts.filter(
      (_, index) => toString.mock.calls[index][0] === "utf8",
    );
    expect(decoded.length).toBe(2);
    expect(decoded.every(hasClearedBytes)).toBe(true);
  });
});
