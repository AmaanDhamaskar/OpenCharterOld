// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { Cipheriv, Decipheriv, randomUUID } from "node:crypto";
import { types } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  openDirectorContact,
  sealDirectorContact,
} from "./director-contact.ts";
import {
  openGrantContact,
  sealGrantContact,
  type GrantContactContext,
} from "./grant-contact.ts";
import { createPayloadCipher } from "./payload-cipher.ts";
import {
  openSigningMetadata,
  sealSigningMetadata,
} from "./signing-metadata.ts";

const directorContext = {
  companyId: randomUUID(),
  personId: randomUUID(),
  contactRecordId: randomUUID(),
  contactRevisionId: randomUUID(),
  evidenceVersionId: randomUUID(),
  keyVersion: 1,
};
const context: GrantContactContext = {
  ...directorContext,
  mailboxBindingId: randomUUID(),
};
const email = "Signer+Award@dept.Example.invalid";
const sealError = /^Unable to seal grant contact\.$/;
const openError = /^Unable to open grant contact\.$/;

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
  const domain = "opencharter:grant-contact";
  const cipher = createPayloadCipher(domain, 1, 255);
  const {
    companyId,
    personId,
    mailboxBindingId,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
    keyVersion,
  } = context;
  const aad = Buffer.from(
    `${domain}:1:${purpose}:${companyId}:${personId}:${mailboxBindingId}:${contactRecordId}:${contactRevisionId}:${evidenceVersionId}:${keyVersion}`,
  );
  return cipher.seal(companyKey, aad, mailbox);
}

describe("authoritative grant contacts", () => {
  let companyKey: Buffer;

  beforeEach(() => {
    companyKey = generateCompanyKey();
  });

  afterEach(() => {
    companyKey.fill(0);
  });

  it("preserves exact spelling and returns immutable snapshots", () => {
    const input = { ...context };
    const sealed = sealGrantContact(companyKey, input, email);
    const stored: unknown = JSON.parse(JSON.stringify(sealed));
    const contact = openGrantContact(companyKey, input, stored);

    expect(sealed.formatVersion).toBe(1);
    expect(Object.keys(sealed).sort()).toEqual([
      "ciphertext",
      "formatVersion",
      "nonce",
      "tag",
    ]);
    expect(sealed.nonce).not.toBe(
      sealGrantContact(companyKey, input, email).nonce,
    );
    input.mailboxBindingId = randomUUID();
    expect(contact).toEqual({ ...context, email });
    expect(Object.isFrozen(contact)).toBe(true);
    expect(Object.isFrozen(sealed)).toBe(true);
  });

  it("accepts all three mailbox length limits", () => {
    const maximum = `${"a".repeat(64)}@b-${"b".repeat(61)}.${"c".repeat(63)}.${"d".repeat(51)}.e.invalid`;
    expect(maximum.length).toBe(254);
    const sealed = sealGrantContact(companyKey, context, maximum);
    expect(openGrantContact(companyKey, context, sealed).email).toBe(maximum);
  });

  it("authenticates every context field and the company key", () => {
    const sealed = sealGrantContact(companyKey, context, email);
    const ids = [
      "companyId",
      "personId",
      "mailboxBindingId",
      "contactRecordId",
      "contactRevisionId",
      "evidenceVersionId",
    ] as const;
    for (const id of ids) {
      const expected = { ...context, [id]: randomUUID() };
      expect(() => openGrantContact(companyKey, expected, sealed)).toThrow(
        openError,
      );
    }
    expect(() =>
      openGrantContact(companyKey, { ...context, keyVersion: 2 }, sealed),
    ).toThrow(openError);

    const otherKey = generateCompanyKey();
    try {
      expect(() => openGrantContact(otherKey, context, sealed)).toThrow(
        openError,
      );
    } finally {
      otherKey.fill(0);
    }
    const shortKey = new Uint8Array(31);
    expect(() => sealGrantContact(shortKey, context, email)).toThrow(sealError);
    expect(() => openGrantContact(shortKey, context, sealed)).toThrow(
      openError,
    );
  });

  it("rejects unsafe records without invoking getters or traps", () => {
    const sealed = sealGrantContact(companyKey, context, email);
    const getter = vi.fn(() => {
      throw new Error(email);
    });
    const withGetter = Object.defineProperty({ ...context }, "personId", {
      get: getter,
    });
    const withInheritedFields: unknown = Object.create(context);

    for (const invalid of [
      directorContext,
      withGetter,
      withInheritedFields,
      { ...context, keyVersion: 0 },
      { ...context, keyVersion: 1.5 },
      { ...context, keyVersion: "1" },
      { ...context, keyVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...context, personId: `${context.personId}\n` },
      { ...context, [Symbol()]: email },
      { ...context, extra: email },
    ]) {
      const input = invalid as GrantContactContext;
      expect(() => sealGrantContact(companyKey, input, email)).toThrow(
        sealError,
      );
      expect(() => openGrantContact(companyKey, input, sealed)).toThrow(
        openError,
      );
    }

    const unsafe = [
      new Proxy(sealed, { ownKeys: getter, get: getter }),
      Object.defineProperty({ ...sealed }, "tag", { get: getter }),
      Object.defineProperty({ ...sealed }, "tag", { enumerable: false }),
    ];
    for (const envelope of unsafe) {
      expect(() => openGrantContact(companyKey, context, envelope)).toThrow(
        openError,
      );
    }
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "A Signer <signer@example.invalid>",
    "first@example.invalid,second@example.invalid",
    "signer@example.invalid\n",
    "signér@example.invalid",
    "signer@-dept.example.invalid",
    `signer@${"a".repeat(64)}.example.invalid`,
    `${"a".repeat(65)}@example.invalid`,
    `${"a".repeat(64)}@b-${"b".repeat(61)}.${"c".repeat(63)}.${"d".repeat(52)}.e.invalid`,
  ])("rejects malformed or oversized mailboxes on seal and open", (invalid) => {
    expect(() => sealGrantContact(companyKey, context, invalid)).toThrow(
      sealError,
    );
    const raw = Buffer.from(invalid);
    try {
      const sealed = sealRawMailbox(companyKey, raw);
      expect(() => openGrantContact(companyKey, context, sealed)).toThrow(
        openError,
      );
    } finally {
      raw.fill(0);
    }
  });

  it("rejects malformed wrappers, wrong versions and tampering", () => {
    const sealed = sealGrantContact(companyKey, context, email);
    const tampered = (["nonce", "ciphertext", "tag"] as const).map((field) => {
      const bytes = Buffer.from(sealed[field], "base64url");
      bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
      return { ...sealed, [field]: bytes.toString("base64url") };
    });
    for (const envelope of [
      ...tampered,
      null,
      [],
      { ...sealed, formatVersion: 2 },
      { ...sealed, nonce: sealed.nonce.slice(1) },
      { ...sealed, ciphertext: sealed.ciphertext + "=" },
      { ...sealed, ciphertext: "A".repeat(341) },
      { ...sealed, tag: "" },
      { ...sealed, extra: email },
    ]) {
      expect(() => openGrantContact(companyKey, context, envelope)).toThrow(
        openError,
      );
    }
  });

  it("separates grant, director and reviewed delivery contacts", () => {
    const deliveryContext = {
      companyId: context.companyId,
      envelopeId: randomUUID(),
      reviewRevisionId: randomUUID(),
      mode: "standard",
      assignmentId: randomUUID(),
      resourceId: randomUUID(),
      purpose: "delivery-contact",
    } as const;
    const grant = sealGrantContact(companyKey, context, email);
    const director = sealDirectorContact(companyKey, directorContext, email);
    const delivery = sealSigningMetadata(companyKey, deliveryContext, {
      purpose: "delivery-contact",
      email,
    });
    for (const envelope of [director, delivery]) {
      expect(() => openGrantContact(companyKey, context, envelope)).toThrow(
        openError,
      );
    }
    expect(() =>
      openDirectorContact(companyKey, directorContext, grant),
    ).toThrow(/^Unable to open director contact\.$/);
    expect(() =>
      openSigningMetadata(companyKey, deliveryContext, grant),
    ).toThrow(/^Unable to open signing metadata\.$/);

    const raw = Buffer.from(email);
    try {
      const otherPurpose = sealRawMailbox(companyKey, raw, "delivery-contact");
      expect(() => openGrantContact(companyKey, context, otherPurpose)).toThrow(
        openError,
      );
    } finally {
      raw.fill(0);
    }
  });

  it("clears owned seal buffers on success and cipher failure", () => {
    using update = vi.spyOn(Cipheriv.prototype, "update");

    sealGrantContact(companyKey, context, email);
    update.mockImplementationOnce(() => {
      throw new Error(email);
    });
    expect(() => sealGrantContact(companyKey, context, email)).toThrow(
      sealError,
    );

    expect(update.mock.calls).toHaveLength(2);
    expect(update.mock.calls.every(([bytes]) => hasClearedBytes(bytes))).toBe(
      true,
    );
    expect(companyKey.some((byte) => byte !== 0)).toBe(true);
  });

  it("clears decoded and provisional plaintext on success and denial", () => {
    const sealed = sealGrantContact(companyKey, context, email);
    const raw = Buffer.from(email);
    // This byte would become 'S' if an ASCII decoder masked its high bit.
    raw.writeUInt8(0xd3, 0);
    const invalid = sealRawMailbox(companyKey, raw);
    raw.fill(0);

    const invalidTag = {
      ...sealed,
      tag: Buffer.alloc(16).toString("base64url"),
    };
    using toString = vi.spyOn(Buffer.prototype, "toString");
    using update = vi.spyOn(Decipheriv.prototype, "update");

    openGrantContact(companyKey, context, sealed);
    expect(() => openGrantContact(companyKey, context, invalid)).toThrow(
      openError,
    );
    expect(() => openGrantContact(companyKey, context, invalidTag)).toThrow(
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
