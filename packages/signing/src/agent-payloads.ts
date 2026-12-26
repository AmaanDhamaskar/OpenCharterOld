// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { z } from "zod";
import { createPayloadCipher } from "./payload-cipher.ts";

export const MAX_AGENT_PAYLOAD_BYTES = 8 * 1024 * 1024;

const formatVersion = 1;
const domain = "opencharter:agent-payload";
const payloadCipher = createPayloadCipher(
  domain,
  formatVersion,
  MAX_AGENT_PAYLOAD_BYTES,
);

const idSchema = z.guid().toLowerCase();
const purposeSchema = z.enum([
  "input",
  "output",
  "tool-request",
  "tool-result",
  "checkpoint",
]);
const contextSchema = z.strictObject({
  companyId: idSchema,
  runId: idSchema,
  payloadId: idSchema,
  purpose: purposeSchema,
});
const contextFields = Object.keys(contextSchema.shape);
const envelopeFields = Object.keys(payloadCipher.envelopeSchema.shape);

export type AgentEncryptionContext = Readonly<z.input<typeof contextSchema>>;
export type AgentPayloadPurpose = z.infer<typeof purposeSchema>;
export type SealedAgentPayload = Readonly<
  z.input<typeof payloadCipher.envelopeSchema>
>;

function readOwnFields(value: unknown, fields: readonly string[]): unknown {
  if (
    typeof value !== "object" ||
    value === null ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    throw new Error("Invalid agent payload fields.");
  }

  // Snapshot own data properties before validation, without invoking getters.
  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Invalid agent payload fields.");
      }
      return [field, descriptor.value];
    }),
  );
}

function associatedData(context: AgentEncryptionContext): Buffer {
  const { companyId, runId, payloadId, purpose } = contextSchema.parse(
    readOwnFields(context, contextFields),
  );
  return Buffer.from(
    `${domain}:${formatVersion}:${companyId}:${runId}:${payloadId}:${purpose}`,
    "utf8",
  );
}

/** Use the company key and identities verified by the authorized server caller. */
export function sealAgentPayload(
  companyKey: Uint8Array,
  context: AgentEncryptionContext,
  plaintext: Uint8Array,
): SealedAgentPayload {
  try {
    return payloadCipher.seal(companyKey, associatedData(context), plaintext);
  } catch {
    throw new Error("Unable to seal agent payload.");
  }
}

/** Provide the expected identities independently of the stored envelope. */
export function openAgentPayload(
  companyKey: Uint8Array,
  context: AgentEncryptionContext,
  envelope: unknown,
): Buffer {
  try {
    return payloadCipher.open(
      companyKey,
      associatedData(context),
      readOwnFields(envelope, envelopeFields),
    );
  } catch {
    throw new Error("Unable to open agent payload.");
  }
}
