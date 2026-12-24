import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  manifestSchema,
  maxPageSize,
  maxSequence,
  preparedSchema,
  receiptSchema,
  rowSchema,
} from "../journal/schema.ts";

const cursor = z.int().min(0).max(maxSequence);
const event = preparedSchema.shape;
// Match T08's byte encoding while leaving authentication to the adapter.
const canonicalBase64Url = z
  .string()
  .refine(
    (value) => Buffer.from(value, "base64url").toString("base64url") === value,
  );
const envelope = event.envelope.extend({
  ciphertext: event.envelope.shape.ciphertext.pipe(canonicalBase64Url),
  tag: event.envelope.shape.tag.pipe(canonicalBase64Url),
});

export const jobJournalOperation = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("read"),
    args: z.strictObject({
      p_after_sequence: cursor,
      p_limit: z.int().min(1).max(maxPageSize),
    }),
  }),
  z.strictObject({
    operation: z.literal("manifest"),
    args: z
      .strictObject({
        p_after_sequence: cursor,
        p_through_sequence: cursor.nullable(),
        p_limit: z.int().min(1).max(100),
      })
      .refine(({ p_after_sequence, p_through_sequence }) =>
        p_through_sequence === null
          ? p_after_sequence === 0
          : p_through_sequence >= p_after_sequence,
      ),
  }),
  z.strictObject({
    operation: z.literal("append"),
    args: z.strictObject({
      p_sequence: event.sequence,
      p_payload_id: event.payloadId,
      p_purpose: event.purpose,
      p_envelope: envelope,
    }),
  }),
]);

export type JobJournalOperation = z.output<typeof jobJournalOperation>;
export type JobJournalRequest = (
  operation: JobJournalOperation,
  signal: AbortSignal,
  ciphertextAllowance?: number,
) => Promise<{ rows: unknown[]; bodyBytes: number }>;

const manifestReply = z.tuple([manifestSchema]);
const eventReply = z.tuple([receiptSchema]);
const eventsReply = z.array(rowSchema.extend({ envelope })).max(maxPageSize);

export function checkJobJournalReply(
  request: JobJournalOperation,
  rows: unknown[],
  companyId: string,
  runId: string,
  privateValues: readonly string[],
) {
  const isBound = (row: { company_id: string; run_id: string }) =>
    row.company_id === companyId && row.run_id === runId;

  switch (request.operation) {
    case "append": {
      const [event] = eventReply.parse(rows);
      if (
        !isBound(event) ||
        event.sequence !== request.args.p_sequence ||
        event.payload_id !== request.args.p_payload_id ||
        event.purpose !== request.args.p_purpose
      ) {
        throw new Error();
      }
      break;
    }
    case "manifest": {
      const [page] = manifestReply.parse(rows);
      const after = request.args.p_after_sequence;
      const head =
        request.args.p_through_sequence ?? page.committed_last_sequence;
      const last = Math.min(after + request.args.p_limit, head);
      if (
        !isBound(page) ||
        page.run_status !== "running" ||
        page.committed_last_sequence < head ||
        page.through_sequence !== head ||
        page.entries.length !== last - after ||
        page.next_after_sequence !== (last < head ? last : null) ||
        page.entries.some(
          ({ sequence }, index) => sequence !== after + index + 1,
        )
      ) {
        throw new Error();
      }
      break;
    }
    case "read": {
      const events = eventsReply.parse(rows);
      let previous = request.args.p_after_sequence;
      if (events.length > request.args.p_limit) throw new Error();
      for (const event of events) {
        if (!isBound(event) || event.sequence <= previous) throw new Error();
        previous = event.sequence;
      }
      break;
    }
  }

  // After strict decoding, escapes cannot hide private values in JSON strings.
  const data = JSON.stringify(rows);
  if (privateValues.some((value) => data.includes(value))) throw new Error();
}
