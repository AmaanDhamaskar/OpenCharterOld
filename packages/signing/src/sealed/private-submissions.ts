// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { parseEnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { boundedBytes, recordData } from "./browser-data.ts";

const version = 3;
const secretBytes = 32;
const openingBytes = 32;
const saltBytes = 16;
const nonceBytes = 12;
const tagBytes = 16;
const maxSubmissionBytes = 4 * 1024 * 1024;
const sealFailure = "Unable to seal private signing data.";
const openFailure = "Unable to open private signing data.";
const utf8 = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const id = z.string().length(36).pipe(z.guid().toLowerCase());
const contextSchema = z.strictObject({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  revision: z.int().min(1).max(2_147_483_647),
  recipientId: id,
  assemblerId: id,
  submissionId: id,
  resourceId: id,
});
const openingContextSchema = contextSchema.extend({ openingId: id });
const payloadSchema = z.strictObject({
  version: z.literal(version),
  salt: z.unknown(),
  nonce: z.unknown(),
  ciphertext: z.unknown(),
});

type Bytes = Uint8Array<ArrayBuffer>;
export type PrivateSubmissionContext = Readonly<z.input<typeof contextSchema>>;
export type PrivateOpeningContext = Readonly<
  z.input<typeof openingContextSchema>
>;
export type PrivateSigningPayload = Readonly<{
  version: typeof version;
  salt: Bytes;
  nonce: Bytes;
  ciphertext: Bytes;
}>;

/** Create an independent secret for one verified signer assignment. */
export function generateSealedSignerSecret(): Bytes {
  return crypto.getRandomValues(new Uint8Array(secretBytes));
}

/** Create separate blinding material for a private commitment. */
export function generatePrivateCommitmentOpening(): Bytes {
  return crypto.getRandomValues(new Uint8Array(openingBytes));
}

function resourceBinding(
  context: PrivateSubmissionContext,
  purpose: "private-field-submission" | "private-commitment-opening",
): string {
  return [
    context.companyId,
    context.envelopeId,
    context.revision,
    context.reviewRevisionId,
    context.recipientId,
    context.assemblerId,
    context.submissionId,
    purpose,
    context.resourceId,
  ].join(":");
}

function openingBinding(input: unknown): string {
  const context = openingContextSchema.parse(recordData(input, 9));
  return `${resourceBinding(context, "private-commitment-opening")}:${context.openingId}`;
}

function validatedDraft(
  context: PrivateSubmissionContext,
  reviewedPlan: unknown,
  input: unknown,
) {
  const { companyId, envelopeId, reviewRevisionId, recipientId } = context;
  const review = { companyId, envelopeId, reviewRevisionId };
  const result = validateFieldSubmission(
    { ...review, plan: reviewedPlan },
    { ...review, recipientId },
    input,
  );
  if (!result.success) {
    throw new Error("Invalid private field submission.");
  }
  return result.draft;
}

async function deriveKey(
  secret: unknown,
  salt: Bytes,
  binding: string,
  usage: "encrypt" | "decrypt",
): Promise<CryptoKey> {
  const copy = boundedBytes(secret, secretBytes, secretBytes).slice();
  let material: CryptoKey;
  try {
    material = await crypto.subtle.importKey("raw", copy, "HKDF", false, [
      "deriveKey",
    ]);
  } finally {
    copy.fill(0);
  }
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: utf8.encode(`opencharter:sealed-private:kdf:${version}:${binding}`),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

function gcmParameters(iv: Bytes, binding: string): AesGcmParams {
  return {
    name: "AES-GCM",
    iv,
    additionalData: utf8.encode(
      `opencharter:sealed-private:payload:${version}:${binding}`,
    ),
    tagLength: tagBytes * 8,
  };
}

async function sealPayload(
  secret: unknown,
  binding: string,
  plaintext: Bytes,
): Promise<PrivateSigningPayload> {
  try {
    if (plaintext.byteLength < 1 || plaintext.byteLength > maxSubmissionBytes) {
      throw new Error("Invalid private payload length.");
    }
    const salt = crypto.getRandomValues(new Uint8Array(saltBytes));
    const nonce = crypto.getRandomValues(new Uint8Array(nonceBytes));
    const key = await deriveKey(secret, salt, binding, "encrypt");
    const ciphertext = await crypto.subtle.encrypt(
      gcmParameters(nonce, binding),
      key,
      plaintext,
    );
    return { version, salt, nonce, ciphertext: new Uint8Array(ciphertext) };
  } finally {
    plaintext.fill(0);
  }
}

async function openPayload(
  secret: unknown,
  binding: string,
  input: unknown,
  minimum: number,
  maximum: number,
): Promise<Bytes> {
  const payload = payloadSchema.parse(recordData(input, 4));
  const salt = boundedBytes(payload.salt, saltBytes, saltBytes);
  const nonce = boundedBytes(payload.nonce, nonceBytes, nonceBytes);
  const ciphertext = boundedBytes(
    payload.ciphertext,
    minimum + tagBytes,
    maximum + tagBytes,
  );
  const parameters = gcmParameters(nonce.slice(), binding);
  const copy = ciphertext.slice();
  try {
    const key = await deriveKey(secret, salt.slice(), binding, "decrypt");
    return new Uint8Array(await crypto.subtle.decrypt(parameters, key, copy));
  } finally {
    copy.fill(0);
  }
}

/** Seal only the exact reviewed fields for the specified signer. */
export async function sealPrivateFieldSubmission(
  secret: unknown,
  expectedContext: unknown,
  reviewedPlan: unknown,
  input: unknown,
): Promise<PrivateSigningPayload> {
  try {
    const context = contextSchema.parse(recordData(expectedContext, 8));
    const binding = resourceBinding(context, "private-field-submission");
    const draft = validatedDraft(context, reviewedPlan, input);
    const bytes = utf8.encode(JSON.stringify(draft));
    return await sealPayload(secret, binding, bytes);
  } catch {
    throw new Error(sealFailure);
  }
}

/** Authenticate under caller-resolved context and revalidate the opened draft. */
export async function openPrivateFieldSubmission(
  secret: unknown,
  expectedContext: unknown,
  reviewedPlan: unknown,
  payload: unknown,
) {
  let bytes: Bytes | undefined;
  try {
    const context = contextSchema.parse(recordData(expectedContext, 8));
    const binding = resourceBinding(context, "private-field-submission");
    const reviewed = parseEnvelopePlan(reviewedPlan);
    if (!reviewed.success) {
      throw new Error("Invalid private field review.");
    }
    bytes = await openPayload(secret, binding, payload, 1, maxSubmissionBytes);
    const text = decode.decode(bytes);
    const draft = validatedDraft(context, reviewed.plan, JSON.parse(text));
    if (JSON.stringify(draft) !== text) {
      throw new Error("Invalid private field encoding.");
    }
    return draft;
  } catch {
    throw new Error(openFailure);
  } finally {
    bytes?.fill(0);
  }
}

/** Seal one opening for a commitment bound to the immutable submission. */
export async function sealPrivateCommitmentOpening(
  secret: unknown,
  expectedContext: unknown,
  opening: unknown,
): Promise<PrivateSigningPayload> {
  try {
    const binding = openingBinding(expectedContext);
    const bytes = boundedBytes(opening, openingBytes, openingBytes).slice();
    return await sealPayload(secret, binding, bytes);
  } catch {
    throw new Error(sealFailure);
  }
}

/** The caller owns and must clear the returned opening bytes. */
export async function openPrivateCommitmentOpening(
  secret: unknown,
  expectedContext: unknown,
  payload: unknown,
): Promise<Bytes> {
  try {
    const binding = openingBinding(expectedContext);
    return await openPayload(
      secret,
      binding,
      payload,
      openingBytes,
      openingBytes,
    );
  } catch {
    throw new Error(openFailure);
  }
}
