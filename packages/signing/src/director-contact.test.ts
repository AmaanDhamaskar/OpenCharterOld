// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { Cipheriv, Decipheriv, randomUUID } from "node:crypto";
import { types } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  assertDistinctDirectorContacts,
  assertReviewedDirectorContact,
  openDirectorContact,
  sealDirectorContact,
  type DirectorContactContext,
} from "./director-contact.ts";
import { createPayloadCipher } from "./payload-cipher.ts";
import {
  openSigningMetadata,
  sealSigningMetadata,
} from "./signing-metadata.ts";

const identity = {
  companyId: randomUUID(),
  personId: randomUUID(),
  contactRecordId: randomUUID(),
  contactRevisionId: randomUUID(),
  evidenceVersionId: randomUUID(),
};
const context: DirectorContactContext = { ...identity, keyVersion: 1 };
const otherDirector = {
  ...context,
  personId: randomUUID(),
  contactRecordId: randomUUID(),
  contactRevisionId: randomUUID(),
  evidenceVersionId: randomUUID(),
};
const email = "Director+Consent@dept.Example.invalid";
const otherEmail = "Second+Consent@dept.Example.invalid";
const reviewed = { ...identity, email };

const sealError = /^Unable to seal director contact\.$/;
const openError = /^Unable to open director contact\.$/;
const distinctError = /^Unable to verify distinct director contacts\.$/;
const reviewedError = /^Unable to verify reviewed director contact\.$/;

function hasClearedBytes(value: unknown): boolean {
  return (
    types.isUint8Array(value) &&
    value.length > 0 &&
    value.every((byte) => byte === 0)
  );
}

function sealRawMailbox(
  companyKey: Uint8Array,
  mailbox: Uint8Array,
  purpose = "authoritative-mailbox",
) {
  const domain = "opencharter:director-contact";
  const cipher = createPayloadCipher(domain, 1, 255);
  const {
    companyId,
    personId,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
    keyVersion,
  } = context;
  const aad = Buffer.from(
    `${domain}:1:${purpose}:${companyId}:${personId}:${contactRecordId}:${contactRevisionId}:${evidenceVersionId}:${keyVersion}`,
  );
  return cipher.seal(companyKey, aad, mailbox);
}

describe("authoritative director contacts", () => {
  let companyKey: Buffer;

  beforeEach(() => {
    companyKey = generateCompanyKey();
  });

  afterEach(() => {
    companyKey.fill(0);
  });

  function opened(binding: DirectorContactContext = context, mailbox = email) {
    const sealed = sealDirectorContact(companyKey, binding, mailbox);
    return openDirectorContact(companyKey, binding, sealed);
  }

  it("round-trips exact spelling with randomized ciphertext and immutable context", () => {
    const sealed = sealDirectorContact(companyKey, context, email);
    const stored: unknown = JSON.parse(JSON.stringify(sealed));
    const contact = openDirectorContact(companyKey, context, stored);

    expect(Object.keys(sealed).sort()).toEqual([
      "ciphertext",
      "formatVersion",
      "nonce",
      "tag",
    ]);
    expect(sealed.nonce).not.toBe(
      sealDirectorContact(companyKey, context, email).nonce,
    );
    expect(contact).toEqual({ ...context, email });
    expect(Object.isFrozen(contact)).toBe(true);

    const maximum = `${"a".repeat(64)}@b-${"b".repeat(61)}.${"c".repeat(63)}.${"d".repeat(51)}.e.invalid`;
    expect(maximum.length).toBe(254);
    expect(opened(context, maximum).email).toBe(maximum);
  });

  it("rejects a substituted tenant, person, record, revision, evidence or key version", () => {
    const sealed = sealDirectorContact(companyKey, context, email);
    for (const field of Object.keys(identity) as (keyof typeof identity)[]) {
      expect(() =>
        openDirectorContact(
          companyKey,
          { ...context, [field]: randomUUID() },
          sealed,
        ),
      ).toThrow(openError);
    }
    expect(() =>
      openDirectorContact(companyKey, { ...context, keyVersion: 2 }, sealed),
    ).toThrow(openError);
    const sharedSealedKey = generateCompanyKey();
    try {
      expect(() => openDirectorContact(sharedSealedKey, context, sealed)).toThrow(
        openError,
      );
    } finally {
      sharedSealedKey.fill(0);
    }
  });

  it("rejects unsafe context, ciphertext and review records without property access", () => {
    const sealed = sealDirectorContact(companyKey, context, email);
    const contact = openDirectorContact(companyKey, context, sealed);
    const getter = vi.fn(() => {
      throw new Error("Synthetic getter error.");
    });
    const contextGetter = Object.defineProperty({ ...context }, "personId", {
      get: getter,
    });
    const proxy = new Proxy(sealed, { ownKeys: getter, get: getter });
    const reviewGetter = Object.defineProperty({ ...reviewed }, "email", {
      get: getter,
    });

    for (const invalid of [
      identity,
      contextGetter,
      { ...context, keyVersion: 0 },
      { ...context, keyVersion: "1" },
      { ...context, keyVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...context, personId: `${context.personId}\n` },
      { ...context, unexpected: email },
    ]) {
      expect(() =>
        sealDirectorContact(
          companyKey,
          invalid as DirectorContactContext,
          email,
        ),
      ).toThrow(sealError);
      expect(() =>
        openDirectorContact(
          companyKey,
          invalid as DirectorContactContext,
          sealed,
        ),
      ).toThrow(openError);
    }
    expect(() => openDirectorContact(companyKey, context, proxy)).toThrow(
      openError,
    );
    expect(() => assertReviewedDirectorContact(contact, reviewGetter)).toThrow(
      reviewedError,
    );
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "A Director <director@example.invalid>",
    "first@example.invalid,second@example.invalid",
    "director@example.invalid\n",
    "directör@example.invalid",
    "director@-dept.example.invalid",
    "director@dept-.example.invalid",
    `director@${"a".repeat(64)}.example.invalid`,
    `${"a".repeat(65)}@example.invalid`,
    "a".repeat(255),
    JSON.stringify({ email }),
  ])("rejects non-T15 mailbox bytes on seal and open (%s)", (invalid) => {
    expect(() => sealDirectorContact(companyKey, context, invalid)).toThrow(
      sealError,
    );
    const raw = Buffer.from(invalid, "utf8");
    try {
      const sealed = sealRawMailbox(companyKey, raw);
      expect(() => openDirectorContact(companyKey, context, sealed)).toThrow(
        openError,
      );
    } finally {
      raw.fill(0);
    }
  });

  it("rejects non-string contact projections", () => {
    for (const invalid of [[email], { email }, Buffer.from(email), null]) {
      expect(() => sealDirectorContact(companyKey, context, invalid)).toThrow(
        sealError,
      );
    }
  });

  it("rejects tampering, noncanonical encodings and another format version", () => {
    const sealed = sealDirectorContact(companyKey, context, email);
    const tampered = (["nonce", "ciphertext", "tag"] as const).map((field) => {
      const bytes = Buffer.from(sealed[field], "base64url");
      bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
      return { ...sealed, [field]: bytes.toString("base64url") };
    });
    for (const invalid of [
      ...tampered,
      { ...sealed, formatVersion: 2 },
      { ...sealed, nonce: sealed.nonce.slice(1) },
      { ...sealed, ciphertext: sealed.ciphertext + "=" },
      { ...sealed, ciphertext: "A".repeat(100_000) },
      { ...sealed, tag: "" },
      { ...sealed, plaintext: email },
      null,
    ]) {
      expect(() => openDirectorContact(companyKey, context, invalid)).toThrow(
        openError,
      );
    }
  });

  it("rejects another purpose and a reviewed delivery copy under the same key", () => {
    const deliveryContext = {
      companyId: context.companyId,
      envelopeId: randomUUID(),
      reviewRevisionId: randomUUID(),
      mode: "sealed",
      assignmentId: randomUUID(),
      resourceId: randomUUID(),
      purpose: "delivery-contact",
    } as const;
    const delivery = sealSigningMetadata(companyKey, deliveryContext, {
      purpose: "delivery-contact",
      email,
    });
    const authoritative = sealDirectorContact(companyKey, context, email);
    const raw = Buffer.from(email);
    try {
      const otherPurpose = sealRawMailbox(companyKey, raw, "delivery-contact");
      for (const sealed of [delivery, otherPurpose]) {
        expect(() => openDirectorContact(companyKey, context, sealed)).toThrow(
          openError,
        );
      }
    } finally {
      raw.fill(0);
    }
    expect(() =>
      openSigningMetadata(companyKey, deliveryContext, authoritative),
    ).toThrow(/^Unable to open signing metadata\.$/);
  });

  it("compares two authenticated people in one company and rejects case duplicates", () => {
    const first = opened();
    const second = opened(otherDirector, otherEmail);
    expect(() => assertDistinctDirectorContacts(first, second)).not.toThrow();
    for (const invalid of [
      opened(otherDirector, email),
      opened(otherDirector, email.toLowerCase()),
      opened({ ...otherDirector, companyId: randomUUID() }, otherEmail),
      opened({ ...otherDirector, personId: context.personId }, otherEmail),
      opened(
        { ...otherDirector, contactRecordId: context.contactRecordId },
        otherEmail,
      ),
      { ...second },
    ]) {
      expect(() => assertDistinctDirectorContacts(first, invalid)).toThrow(
        distinctError,
      );
    }
  });

  it("requires the exact reviewed contact and delivery spelling", () => {
    const contact = opened();
    expect(() =>
      assertReviewedDirectorContact(contact, reviewed),
    ).not.toThrow();
    expect(() =>
      assertReviewedDirectorContact(
        opened({ ...context, keyVersion: 2 }),
        reviewed,
      ),
    ).not.toThrow();

    for (const changed of [
      opened(context, email.toLowerCase()),
      opened(context, otherEmail),
      opened({ ...context, contactRevisionId: randomUUID() }),
      opened({ ...context, evidenceVersionId: randomUUID() }),
      { ...contact },
    ]) {
      expect(() => assertReviewedDirectorContact(changed, reviewed)).toThrow(
        reviewedError,
      );
    }
    for (const field of Object.keys(identity) as (keyof typeof identity)[]) {
      expect(() =>
        assertReviewedDirectorContact(contact, {
          ...reviewed,
          [field]: randomUUID(),
        }),
      ).toThrow(reviewedError);
    }
  });

  it("clears owned write buffers on success and cipher failure", () => {
    using update = vi.spyOn(Cipheriv.prototype, "update");

    sealDirectorContact(companyKey, context, email);
    expect(hasClearedBytes(update.mock.calls[0]?.[0])).toBe(true);

    update.mockImplementationOnce(() => {
      throw new Error("Synthetic cipher error.");
    });
    expect(() => sealDirectorContact(companyKey, context, email)).toThrow(
      sealError,
    );
    expect(hasClearedBytes(update.mock.calls[1]?.[0])).toBe(true);
    expect(companyKey.some((byte) => byte !== 0)).toBe(true);
  });

  it("clears decoded and provisional read buffers after success and denial", () => {
    const sealed = sealDirectorContact(companyKey, context, email);
    const raw = Buffer.from([0xff]);
    const invalid = sealRawMailbox(companyKey, raw);
    raw.fill(0);

    using toString = vi.spyOn(Buffer.prototype, "toString");
    using update = vi.spyOn(Decipheriv.prototype, "update");

    openDirectorContact(companyKey, context, sealed);
    expect(() => openDirectorContact(companyKey, context, invalid)).toThrow(
      openError,
    );
    const tampered = { ...sealed, tag: Buffer.alloc(16).toString("base64url") };
    expect(() => openDirectorContact(companyKey, context, tampered)).toThrow(
      openError,
    );

    const decoded = toString.mock.contexts.filter(
      (_, index) => toString.mock.calls[index][0] === "latin1",
    );
    expect(decoded).toHaveLength(2);
    expect(decoded.every(hasClearedBytes)).toBe(true);
    expect(update.mock.results).toHaveLength(3);
    expect(
      update.mock.results.every((result) => hasClearedBytes(result.value)),
    ).toBe(true);
  });
});
