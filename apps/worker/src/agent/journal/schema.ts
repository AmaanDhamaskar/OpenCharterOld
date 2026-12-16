import { agentRunRequestSchema, type AgentRunRequest } from "@opencharter/core";
import { MAX_AGENT_PAYLOAD_BYTES } from "@opencharter/signing";
import { z } from "zod";

export const maxSequence = 2_147_483_647;
export const maxPageSize = 4;
export const maxCiphertextChars = Math.ceil((MAX_AGENT_PAYLOAD_BYTES * 4) / 3);
export const sequenceBytes = 4;
export const maxPlaintextBytes = MAX_AGENT_PAYLOAD_BYTES - sequenceBytes;

const id = z.guid().refine((value) => value === value.toLowerCase());
const offsetTimestamp = z.iso.datetime({ offset: true });
const timestamp = offsetTimestamp.refine((value) => !/\.\d{7}/u.test(value));
const sequence = z.int().min(1).max(maxSequence);
const purpose = z.enum([
  "input",
  "output",
  "tool-request",
  "tool-result",
  "checkpoint",
]);

export const sessionSchema = z.strictObject({
  run: agentRunRequestSchema,
  runId: id,
  accessToken: z.string().max(8192),
});
export const claimsSchema = z.object({
  sub: id,
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false),
  session_id: id,
  exp: z.int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
});

const reference = { sequence, payloadId: id, purpose };
export const prepareSchema = z.strictObject({ sequence, purpose });
const eventReference = z.strictObject(reference);
export const pageSchema = z.array(eventReference).min(1).max(maxPageSize);
const envelope = z.strictObject({
  formatVersion: z.literal(1),
  nonce: z.string().length(16).regex(/^[A-Za-z0-9_-]+$/u),
  ciphertext: z.string().max(maxCiphertextChars),
  tag: z.string().length(22).regex(/^[A-Za-z0-9_-]+$/u),
});
export const preparedSchema = z.strictObject({
  ...reference,
  companyId: id,
  runId: id,
  envelope,
});

export const receiptSchema = z.strictObject({
  company_id: id,
  run_id: id,
  actor_id: id,
  sequence,
  payload_id: id,
  purpose,
  created_at: timestamp,
});
export const rowSchema = receiptSchema.extend({ envelope });

export type AgentJournalSession = {
  run: Extract<AgentRunRequest, { kind: "interactive" }>;
  runId: string;
  accessToken: string;
};
export type AgentJournalReference = z.output<typeof pageSchema>[number];
export type PreparedAgentEvent = z.output<typeof preparedSchema>;
export type AgentJournalReceipt = z.output<typeof receiptSchema>;
export type AgentJournalRow = z.output<typeof rowSchema>;
