// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

const version = 1;
const sharedPdfVersion = 2;
const iterations = 600_000;
const saltBytes = 16;
const nonceBytes = 12;
const tagBytes = 16;
const maxPayloadBytes = 16 * 1024 * 1024;
const maxSourcePdfBytes = Math.min(8 * 1024 * 1024, maxPayloadBytes);
const maxOutputPdfBytes = Math.min(16 * 1024 * 1024, maxPayloadBytes);
const minPassphraseBytes = 20;
const maxPassphraseBytes = 1_024;
const utf8 = new TextEncoder();

const idSchema = z.string().length(36).pipe(z.guid().toLowerCase());
const contextSchema = z.strictObject({
  companyId: idSchema,
  envelopeId: idSchema,
  revision: z.int().min(1).max(2_147_483_647),
  resourceId: idSchema,
  purpose: z.enum(["document", "field-submission", "final-output"]),
});
const sharedPdfFields = {
  companyId: idSchema,
  envelopeId: idSchema,
  revision: contextSchema.shape.revision,
  reviewRevisionId: idSchema,
  resourceId: idSchema,
  documentId: idSchema,
  documentSlot: z.int().min(1).max(8),
  sourceVersionId: idSchema,
};
const sharedPdfContextSchema = z.discriminatedUnion("purpose", [
  z.strictObject({
    ...sharedPdfFields,
    purpose: z.enum(["document", "normalized-pdf"]),
  }),
  z.strictObject({
    ...sharedPdfFields,
    purpose: z.literal("seal-candidate"),
    finalizationId: idSchema,
  }),
  z.strictObject({
    ...sharedPdfFields,
    purpose: z.literal("final-output"),
    finalizationId: idSchema,
    issuanceReceiptId: idSchema,
  }),
]);
const parametersSchema = z.strictObject({
  version: z.literal(version),
  iterations: z.literal(iterations),
  salt: z
    .string()
    .length(saltBytes * 2)
    .regex(/^[0-9a-f]{32}$/),
});
const payloadSchema = z.strictObject({
  version: z.unknown(),
  nonce: z.unknown(),
  ciphertext: z.unknown(),
});

export type SealedEnvelopeContext = Readonly<z.input<typeof contextSchema>>;
export type SealedKeyParameters = Readonly<z.output<typeof parametersSchema>>;
type SealedPayload<Version extends number> = Readonly<{
  version: Version;
  nonce: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
}>;

export type SealedEnvelopePayload = SealedPayload<typeof version>;
export type SealedSharedPdfPayload = SealedPayload<typeof sharedPdfVersion>;
export type SealedSharedPdfContext = Readonly<
  z.input<typeof sharedPdfContextSchema>
>;

type PreparedContext<Version extends number> = {
  version: Version;
  salt: Uint8Array<ArrayBuffer>;
  additionalData: Uint8Array<ArrayBuffer>;
  maxBytes: number;
};

/** Allocate an opaque identifier for a new immutable shared PDF artifact. */
export function generateSealedPdfResourceId(): string {
  return crypto.randomUUID();
}

export function generateSealedKeyParameters(): SealedKeyParameters {
  const salt = crypto.getRandomValues(new Uint8Array(saltBytes));
  return {
    version,
    iterations,
    salt: Array.from(salt, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    ),
  };
}

// Validate only own data properties. Snapshot them before invoking Zod.
function recordData(
  input: unknown,
  minimum: number,
  maximum = minimum,
): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid sealed data.");
  }
  const keys = Reflect.ownKeys(input);
  if (keys.length < minimum || keys.length > maximum) {
    throw new Error("Invalid sealed data.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (
        typeof key !== "string" ||
        !descriptor?.enumerable ||
        !Object.hasOwn(descriptor, "value")
      ) {
        throw new Error("Invalid sealed data.");
      }
      return [key, descriptor.value];
    }),
  );
}

function boundedBytes(
  value: unknown,
  minimum: number,
  maximum: number,
): Uint8Array<ArrayBuffer> {
  const prototype = Uint8Array.prototype;
  if (Reflect.get(prototype, Symbol.toStringTag, value) !== "Uint8Array") {
    throw new Error("Invalid sealed byte view.");
  }
  // Native accessors ignore shadowed properties. The iterator method checks
  // detached and out-of-bounds views before they can be mistaken for empty ones.
  prototype.values.call(value);
  const buffer = Reflect.get(prototype, "buffer", value) as ArrayBuffer;
  Reflect.get(ArrayBuffer.prototype, "byteLength", buffer);
  const offset = Reflect.get(prototype, "byteOffset", value) as number;
  const length = Reflect.get(prototype, "byteLength", value) as number;
  if (length < minimum || length > maximum) {
    throw new Error("Invalid sealed byte view.");
  }
  return new Uint8Array(buffer, offset, length);
}

function encodePassphrase(passphrase: unknown): Uint8Array<ArrayBuffer> {
  if (
    typeof passphrase !== "string" ||
    passphrase.length > maxPassphraseBytes ||
    /[\uD800-\uDFFF]/u.test(passphrase)
  ) {
    throw new Error("Invalid sealed passphrase.");
  }
  const bytes = utf8.encode(passphrase);
  if (
    bytes.byteLength < minPassphraseBytes ||
    bytes.byteLength > maxPassphraseBytes
  ) {
    bytes.fill(0);
    throw new Error("Invalid sealed passphrase.");
  }
  return bytes;
}

function scopedSalt(prefixText: string, hex: string): Uint8Array<ArrayBuffer> {
  const prefix = utf8.encode(prefixText);
  const salt = new Uint8Array(prefix.length + saltBytes);
  salt.set(prefix);
  for (let index = 0; index < saltBytes; index++) {
    salt[prefix.length + index] = Number.parseInt(
      hex.slice(index * 2, index * 2 + 2),
      16,
    );
  }
  return salt;
}

function prepareEnvelopeContext(
  parameters: unknown,
  context: unknown,
): PreparedContext<typeof version> {
  const profile = parametersSchema.parse(recordData(parameters, 3));
  const { companyId, envelopeId, revision, resourceId, purpose } =
    contextSchema.parse(recordData(context, 5));
  const identity = `${companyId}:${envelopeId}:${revision}`;
  return {
    version,
    salt: scopedSalt(
      `opencharter:sealed-envelope:kdf:${version}:${identity}:`,
      profile.salt,
    ),
    additionalData: utf8.encode(
      `opencharter:sealed-envelope:payload:${version}:${identity}:${purpose}:${resourceId}`,
    ),
    maxBytes: maxPayloadBytes,
  };
}

function prepareSharedPdfContext(
  parameters: unknown,
  context: unknown,
): PreparedContext<typeof sharedPdfVersion> {
  const profile = parametersSchema.parse(recordData(parameters, 3));
  const binding = sharedPdfContextSchema.parse(recordData(context, 9, 11));
  const {
    companyId,
    envelopeId,
    revision,
    reviewRevisionId,
    purpose,
    resourceId,
    documentId,
    documentSlot,
    sourceVersionId,
  } = binding;
  const identity = `${companyId}:${envelopeId}:${revision}:${reviewRevisionId}`;
  const artifact = `${purpose}:${resourceId}:${documentId}:${documentSlot}:${sourceVersionId}`;
  const attempt =
    "finalizationId" in binding ? `:${binding.finalizationId}` : "";
  const receipt =
    "issuanceReceiptId" in binding ? `:${binding.issuanceReceiptId}` : "";
  return {
    version: sharedPdfVersion,
    salt: scopedSalt(
      `opencharter:sealed-envelope:kdf:${sharedPdfVersion}:${identity}:`,
      profile.salt,
    ),
    additionalData: utf8.encode(
      `opencharter:sealed-envelope:payload:${sharedPdfVersion}:${identity}:${artifact}${attempt}${receipt}`,
    ),
    maxBytes: purpose === "document" ? maxSourcePdfBytes : maxOutputPdfBytes,
  };
}

async function deriveKey(
  secret: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  usage: KeyUsage,
): Promise<CryptoKey> {
  let material: CryptoKey;
  try {
    material = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, [
      "deriveKey",
    ]);
  } finally {
    secret.fill(0);
  }
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

async function sealPayload<Version extends number>(
  passphrase: unknown,
  prepare: () => PreparedContext<Version>,
  plaintext: unknown,
  failure: string,
): Promise<SealedPayload<Version>> {
  let secret: Uint8Array<ArrayBuffer> | undefined;
  let copy: Uint8Array<ArrayBuffer> | undefined;
  try {
    const { version, salt, additionalData, maxBytes } = prepare();
    const bytes = boundedBytes(plaintext, 1, maxBytes);
    secret = encodePassphrase(passphrase);
    // Capture the caller's exact view before the asynchronous key derivation.
    copy = bytes.slice();
    const key = await deriveKey(secret, salt, "encrypt");
    const nonce = crypto.getRandomValues(new Uint8Array(nonceBytes));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData, tagLength: tagBytes * 8 },
      key,
      copy,
    );
    return { version, nonce, ciphertext: new Uint8Array(encrypted) };
  } catch {
    throw new Error(failure);
  } finally {
    secret?.fill(0);
    copy?.fill(0);
  }
}

async function openPayload(
  passphrase: unknown,
  prepare: () => PreparedContext<number>,
  payload: unknown,
  failure: string,
): Promise<Uint8Array<ArrayBuffer>> {
  let secret: Uint8Array<ArrayBuffer> | undefined;
  try {
    const { version, salt, additionalData, maxBytes } = prepare();
    const parsed = payloadSchema.parse(recordData(payload, 3));
    if (parsed.version !== version) {
      throw new Error("Invalid sealed format.");
    }
    const nonce = boundedBytes(parsed.nonce, nonceBytes, nonceBytes);
    const bytes = boundedBytes(
      parsed.ciphertext,
      tagBytes + 1,
      maxBytes + tagBytes,
    );
    secret = encodePassphrase(passphrase);
    const iv = nonce.slice();
    const ciphertext = bytes.slice();
    const key = await deriveKey(secret, salt, "decrypt");
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: tagBytes * 8 },
      key,
      ciphertext,
    );
    return new Uint8Array(plaintext);
  } catch {
    throw new Error(failure);
  } finally {
    secret?.fill(0);
  }
}

/** Profile 1 compatibility primitive. New shared PDFs use sealSharedPdf. */
export function sealEnvelopePayload(
  passphrase: unknown,
  parameters: unknown,
  context: unknown,
  plaintext: unknown,
): Promise<SealedEnvelopePayload> {
  return sealPayload(
    passphrase,
    () => prepareEnvelopeContext(parameters, context),
    plaintext,
    "Unable to seal envelope payload.",
  );
}

export function openEnvelopePayload(
  passphrase: unknown,
  parameters: unknown,
  context: unknown,
  payload: unknown,
): Promise<Uint8Array<ArrayBuffer>> {
  return openPayload(
    passphrase,
    () => prepareEnvelopeContext(parameters, context),
    payload,
    "Unable to open envelope payload.",
  );
}

/** Seal a shared PDF under an independently authorized immutable context. */
export function sealSharedPdf(
  passphrase: unknown,
  parameters: unknown,
  context: unknown,
  plaintext: unknown,
): Promise<SealedSharedPdfPayload> {
  return sealPayload(
    passphrase,
    () => prepareSharedPdfContext(parameters, context),
    plaintext,
    "Unable to seal shared PDF.",
  );
}

/** Open only profile 2 under the caller's expected context. */
export function openSharedPdf(
  passphrase: unknown,
  parameters: unknown,
  context: unknown,
  payload: unknown,
): Promise<Uint8Array<ArrayBuffer>> {
  return openPayload(
    passphrase,
    () => prepareSharedPdfContext(parameters, context),
    payload,
    "Unable to open shared PDF.",
  );
}
