// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  generateSealedKeyParameters,
  openEnvelopePayload,
  sealEnvelopePayload,
  type SealedEnvelopeContext,
  type SealedEnvelopePayload,
} from "./payloads.ts";

const passphrase = "Fictional passphrase for sealed envelope tests";
const parameters = {
  version: 1,
  iterations: 600_000,
  salt: "000102030405060708090a0b0c0d0e0f",
};
const context = {
  companyId: "aaaaaaaa-0000-4000-8000-000000000001",
  envelopeId: "bbbbbbbb-0000-4000-8000-000000000002",
  revision: 7,
  resourceId: "cccccccc-0000-4000-8000-000000000003",
  purpose: "document",
} satisfies SealedEnvelopeContext;
const anotherId = "dddddddd-0000-4000-8000-000000000004";
const utf8 = new TextEncoder();
const message = new Uint8Array([0, 255, 13, 42]);
const openError = "Unable to open envelope payload.";
const sealError = "Unable to seal envelope payload.";
const maxPayloadBytes = 16 * 1024 * 1024;
let sealed: SealedEnvelopePayload;

beforeAll(async () => {
  sealed = await sealEnvelopePayload(passphrase, parameters, context, message);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function aadForFixture() {
  return utf8.encode(
    "opencharter:sealed-envelope:payload:1:" +
      "aaaaaaaa-0000-4000-8000-000000000001:" +
      "bbbbbbbb-0000-4000-8000-000000000002:" +
      "7:document:cccccccc-0000-4000-8000-000000000003",
  );
}

describe("sealed envelope payloads", () => {
  it.each(["document", "field-submission", "final-output"])(
    "reopens %s with independently supplied key parameters and context",
    async (purpose) => {
      const sender = { ...context, purpose };
      const recipient = {
        resourceId: sender.resourceId.toUpperCase(),
        revision: sender.revision,
        purpose,
        envelopeId: sender.envelopeId.toUpperCase(),
        companyId: sender.companyId.toUpperCase(),
      };
      const publicParameters = generateSealedKeyParameters();
      const input = new Uint8Array([11, ...message, 22]);
      const pending = sealEnvelopePayload(
        passphrase,
        publicParameters,
        sender,
        input.subarray(1, 5),
      );
      input.fill(0);
      sender.revision++;
      const { version, nonce, ciphertext } = await pending;

      const opening = openEnvelopePayload(
        passphrase,
        JSON.parse(JSON.stringify(publicParameters)),
        recipient,
        { version, nonce, ciphertext },
      );
      nonce.fill(0);
      ciphertext.fill(0);
      recipient.revision++;
      await expect(opening).resolves.toEqual(message);
    },
  );

  it("preserves exact UTF-8 in both Web Crypto directions", async () => {
    const recoveryPassphrase = "\t Cafe\u0301 sealed recovery \u{1F512} \n";
    // Use the specified UTF-8 bytes for the whitespace and Unicode code points.
    const recoveryBytes = Uint8Array.from([
      0x09,
      0x20,
      ...utf8.encode("Cafe"),
      0xcc,
      0x81,
      ...utf8.encode(" sealed recovery "),
      0xf0,
      0x9f,
      0x94,
      0x92,
      0x20,
      0x0a,
    ]);
    const prefix = utf8.encode(
      "opencharter:sealed-envelope:kdf:1:" +
        "aaaaaaaa-0000-4000-8000-000000000001:" +
        "bbbbbbbb-0000-4000-8000-000000000002:7:",
    );
    const salt = Uint8Array.from([
      ...prefix,
      ...Array.from({ length: 16 }, (_, index) => index),
    ]);
    const material = await crypto.subtle.importKey(
      "raw",
      recoveryBytes,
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
    const algorithm = {
      name: "AES-GCM",
      additionalData: aadForFixture(),
      tagLength: 128,
    };

    const senderPayload = await sealEnvelopePayload(
      recoveryPassphrase,
      parameters,
      context,
      message,
    );
    const plaintext = await crypto.subtle.decrypt(
      { ...algorithm, iv: senderPayload.nonce },
      key,
      senderPayload.ciphertext,
    );
    expect(new Uint8Array(plaintext)).toEqual(message);

    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { ...algorithm, iv: nonce },
      key,
      message,
    );
    await expect(
      openEnvelopePayload(recoveryPassphrase, parameters, context, {
        version: 1,
        nonce,
        ciphertext: new Uint8Array(ciphertext),
      }),
    ).resolves.toEqual(message);
  });

  it("uses fresh salts, fresh nonces and non-extractable keys", async () => {
    const first = generateSealedKeyParameters();
    const second = generateSealedKeyParameters();
    expect(first.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(second.salt).not.toBe(first.salt);
    const derive = vi.spyOn(crypto.subtle, "deriveKey");
    const next = await sealEnvelopePayload(
      passphrase,
      parameters,
      context,
      message,
    );
    expect(next.nonce).toHaveLength(12);
    expect(next.nonce).not.toEqual(sealed.nonce);
    expect(next.ciphertext).not.toEqual(sealed.ciphertext);
    const result = derive.mock.results[0];
    if (result?.type !== "return") {
      throw new Error("The platform did not return a derived key.");
    }
    const key = await result.value;
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toEqual({ name: "AES-GCM", length: 256 });
    expect(key.usages).toEqual(["encrypt"]);
    const exported = await crypto.subtle.exportKey("raw", key).then(
      () => true,
      () => false,
    );
    expect(exported).toBe(false);
  });

  it.each([
    { companyId: anotherId },
    { envelopeId: anotherId },
    { revision: 8 },
    { resourceId: anotherId },
    { purpose: "field-submission" },
    { purpose: "final-output" },
  ])("rejects replay with a changed binding %j", async (change) => {
    await expect(
      openEnvelopePayload(
        passphrase,
        parameters,
        { ...context, ...change },
        sealed,
      ),
    ).rejects.toThrow(openError);
  });

  it("rejects a wrong passphrase, salt, nonce, ciphertext or tag", async () => {
    const ciphertext = sealed.ciphertext.slice();
    ciphertext[0] ^= 1;
    const tagChanged = sealed.ciphertext.slice();
    tagChanged[tagChanged.length - 1] ^= 1;
    const nonce = sealed.nonce.slice();
    nonce[0] ^= 1;
    const changedSalt = {
      ...parameters,
      salt: "ff" + parameters.salt.slice(2),
    };
    await Promise.all([
      expect(
        openEnvelopePayload(passphrase + "!", parameters, context, sealed),
      ).rejects.toThrow(openError),
      expect(
        openEnvelopePayload(passphrase, changedSalt, context, sealed),
      ).rejects.toThrow(openError),
      ...[{ nonce }, { ciphertext }, { ciphertext: tagChanged }].map((change) =>
        expect(
          openEnvelopePayload(passphrase, parameters, context, {
            ...sealed,
            ...change,
          }),
        ).rejects.toThrow(openError),
      ),
    ]);
  });

  it("cannot be opened with deployment keys", async () => {
    const masterKey = crypto.getRandomValues(new Uint8Array(32));
    const companyKey = crypto.getRandomValues(new Uint8Array(32));
    for (const deploymentKey of [masterKey, companyKey]) {
      const key = await crypto.subtle.importKey(
        "raw",
        deploymentKey,
        "AES-GCM",
        false,
        ["decrypt"],
      );
      const recovered = await crypto.subtle
        .decrypt(
          {
            name: "AES-GCM",
            iv: sealed.nonce,
            additionalData: aadForFixture(),
            tagLength: 128,
          },
          key,
          sealed.ciphertext,
        )
        .then(
          () => true,
          () => false,
        );
      expect(recovered).toBe(false);
    }
  });

  it("rejects invalid parameters and bindings before key import", async () => {
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const attempts = [
      { ...parameters, version: 2 },
      { ...parameters, iterations: 599_999 },
      { ...parameters, iterations: 600_001 },
      { ...parameters, iterations: Number.MAX_SAFE_INTEGER },
      { ...parameters, salt: parameters.salt.toUpperCase() },
      { ...parameters, salt: parameters.salt.slice(1) + "\n" },
      { ...parameters, salt: parameters.salt.repeat(2) },
      { ...parameters, name: "PBKDF2" },
    ];
    for (const invalid of attempts) {
      await expect(
        openEnvelopePayload(passphrase, invalid, context, sealed),
      ).rejects.toThrow(openError);
    }
    for (const invalid of [
      { ...context, revision: 0 },
      { ...context, revision: 1.5 },
      { ...context, revision: 2_147_483_648 },
      { ...context, purpose: "preview" },
      { ...context, companyId: context.envelopeId + "\n" },
      { ...context, resourceId: anotherId + ":document" },
      { ...context, extra: true },
      Object.create(context),
    ]) {
      await expect(
        openEnvelopePayload(passphrase, parameters, invalid, sealed),
      ).rejects.toThrow(openError);
    }

    const accessor = vi.fn(() => context.revision);
    const invalidContext = Object.defineProperty({ ...context }, "revision", {
      get: accessor,
    });
    await expect(
      openEnvelopePayload(passphrase, parameters, invalidContext, sealed),
    ).rejects.toThrow(openError);
    expect(accessor.mock.calls.length).toBe(0);
    expect(importKey.mock.calls.length).toBe(0);
  });

  it("rejects invalid passphrases before key import", async () => {
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    for (const invalid of [
      undefined,
      123,
      "too short",
      "a".repeat(1_025),
      "é".repeat(513),
      passphrase + "\uD800",
    ]) {
      await expect(
        sealEnvelopePayload(invalid, parameters, context, message),
      ).rejects.toThrow(sealError);
    }
    expect(importKey.mock.calls.length).toBe(0);
  });

  it("rejects bad byte views before key import", async () => {
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const detached = new Uint8Array(20);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const resizable = Reflect.construct(ArrayBuffer, [
      32,
      { maxByteLength: 64 },
    ]) as ArrayBuffer;
    const outOfBounds = new Uint8Array(resizable, 8, 20);
    Reflect.apply(Reflect.get(ArrayBuffer.prototype, "resize"), resizable, [0]);
    const oversized = new Uint8Array(maxPayloadBytes + 17);
    Object.defineProperty(oversized, "byteLength", { value: 20 });

    const invalidViews = [
      detached,
      outOfBounds,
      new Uint8Array(new SharedArrayBuffer(20)),
      new Uint8ClampedArray(20),
      new DataView(new ArrayBuffer(20)),
      Object.create(Uint8Array.prototype),
      oversized,
      [],
    ];
    for (const invalid of [...invalidViews, new Uint8Array(0)]) {
      await expect(
        sealEnvelopePayload(passphrase, parameters, context, invalid),
      ).rejects.toThrow(sealError);
    }
    for (const invalid of [
      ...invalidViews.map((ciphertext) => ({ ...sealed, ciphertext })),
      { ...sealed, ciphertext: new Uint8Array(16) },
      { ...sealed, nonce: new Uint8Array(11) },
      { ...sealed, nonce: new Uint8Array(13) },
      { ...sealed, version: 2 },
      { ...sealed, tag: new Uint8Array(16) },
      { version: 1, nonce: sealed.nonce },
      null,
    ]) {
      await expect(
        openEnvelopePayload(passphrase, parameters, context, invalid),
      ).rejects.toThrow(openError);
    }
    expect(importKey.mock.calls.length).toBe(0);
  });

  it("uses only browser-safe production capabilities", () => {
    const modules = [
      {
        path: "./payloads.ts",
        imports: [
          'import { z } from "zod";',
          'import { boundedBytes, recordData } from "./browser-data.ts";',
          [
            "import {",
            "  sharedPdfPayloadLimits,",
            "  sharedPdfVersion,",
            '} from "./shared-pdf-profile.ts";',
          ].join("\n"),
        ],
      },
      { path: "./browser-data.ts", imports: [] },
      { path: "./shared-pdf-profile.ts", imports: [] },
      {
        path: "./shared-pdf-frame.ts",
        imports: [
          'import { pdfProcessingLimits } from "../pdf/limits.ts";',
          'import { boundedBytes, recordData } from "./browser-data.ts";',
          [
            "import type {",
            "  SealedSharedPdfContext,",
            "  SealedSharedPdfPayload,",
            '} from "./payloads.ts";',
          ].join("\n"),
          [
            "import {",
            "  sharedPdfPayloadLimits,",
            "  sharedPdfVersion,",
            '} from "./shared-pdf-profile.ts";',
          ].join("\n"),
        ],
      },
      {
        path: "./private-submissions.ts",
        imports: [
          'import { z } from "zod";',
          'import { parseEnvelopePlan } from "../envelope-plan.ts";',
          'import { validateFieldSubmission } from "../field-submissions.ts";',
          'import { boundedBytes, recordData } from "./browser-data.ts";',
        ],
      },
    ];

    for (const { path, imports } of modules) {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      const sourceImports = source.match(/^import\s[\s\S]*?;$/gm) ?? [];
      expect(sourceImports, path).toEqual(imports);
      expect(source, path).not.toMatch(
        /\b(?:node:|require|process|Buffer|Worker|console|localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket|navigator|import\s*\()/,
      );
    }
  });
});
