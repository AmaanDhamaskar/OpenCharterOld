// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";

export const MAX_DOCUMENT_PAYLOAD_BYTES = 8 * 1024 * 1024;

const formatVersion = 1;
const domain = "opencharter:document-payload";
const payloadCipher = createPayloadCipher(
  domain,
  formatVersion,
  MAX_DOCUMENT_PAYLOAD_BYTES,
);

const idSchema = z.guid().toLowerCase();
const purposeSchema = z.enum(["original", "pdf", "text", "suggestions"]);
const documentIdentity = {
  companyId: idSchema,
  documentId: idSchema,
  versionId: idSchema,
};
const documentContextSchema = z.strictObject({
  ...documentIdentity,
  purpose: purposeSchema,
});
const decisionContextSchema = z.strictObject({
  ...documentIdentity,
  purpose: z.literal("decision"),
  decisionId: idSchema,
  proposalIndex: z.int().min(0).max(127),
  action: z.enum(["confirm", "correct", "dismiss"]),
  actorId: idSchema,
});
const contextSchema = z.discriminatedUnion("purpose", [
  documentContextSchema,
  decisionContextSchema,
]);

export type DocumentEncryptionContext = Readonly<
  z.input<typeof documentContextSchema>
>;
export type DocumentDecisionEncryptionContext = Readonly<
  z.input<typeof decisionContextSchema>
>;
export type DocumentPayloadPurpose = z.infer<typeof purposeSchema>;
export type SealedDocumentPayload = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;

type PayloadContext =
  DocumentEncryptionContext | DocumentDecisionEncryptionContext;

function associatedData(context: PayloadContext): Buffer {
  const parsed = contextSchema.parse(context);
  const fields = Reflect.ownKeys(context);
  // Require every field to be owned by the context and count hidden extra fields.
  if (
    fields.length !== Object.keys(parsed).length ||
    fields.some((field) => !Object.hasOwn(parsed, field))
  ) {
    throw new Error("Invalid document payload context.");
  }

  const { companyId, documentId, versionId, purpose } = parsed;
  const base = `${domain}:${formatVersion}:${companyId}:${documentId}:${versionId}:${purpose}`;
  if (purpose === "decision") {
    const { decisionId, proposalIndex, action, actorId } = parsed;
    return Buffer.from(
      `${base}:${decisionId}:${proposalIndex}:${action}:${actorId}`,
      "utf8",
    );
  }
  return Buffer.from(base, "utf8");
}

export function sealDocumentPayload(
  companyKey: Uint8Array,
  context: PayloadContext,
  plaintext: Uint8Array,
): SealedDocumentPayload {
  try {
    return payloadCipher.seal(companyKey, associatedData(context), plaintext);
  } catch {
    throw new Error("Unable to seal document payload.");
  }
}

export function openDocumentPayload(
  companyKey: Uint8Array,
  context: PayloadContext,
  envelope: unknown,
): Buffer {
  try {
    return payloadCipher.open(companyKey, associatedData(context), envelope);
  } catch {
    throw new Error("Unable to open document payload.");
  }
}
