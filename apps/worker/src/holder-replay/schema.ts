import { z } from "zod";

export const pageSize = 250;
const rowLimit = 5_000;
export const ledgerByteLimit = 16 * 1024 * 1024;

const id = z.guid().refine((value) => value === value.toLowerCase());
const timestampFormat =
  /^(?!0000-)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u;
const timestamp = z.iso.datetime({ offset: true }).regex(timestampFormat);
const revision = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})(?![\s\S])/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");

export const holderSelection = z.strictObject({
  company_id: id,
  actor_id: id,
  membership_id: id,
  membership_updated_at: timestamp,
});
export type HolderSelection = z.infer<typeof holderSelection>;

export const callerClaims = z.object({
  sub: id,
  is_anonymous: z.literal(false).optional(),
});

const assignment = z.strictObject({
  company_id: id,
  mapping_id: id,
  recipient_id: id,
  recipient_membership_id: id,
  recipient_membership_updated_at: timestamp,
  stakeholder_id: id,
  recipient_verified: z.boolean(),
});

const adminMapping = z.strictObject({
  mapping: assignment.nullable(),
  revision,
});
const adminLookup = adminMapping.refine(
  ({ mapping, revision }) => mapping === null || revision !== "0",
);
export const mappingResponse = z.union([adminLookup, assignment.nullable()]);

const payload = z.strictObject({
  ledger_revision: revision.refine((value) => value !== "0"),
  position: z.int().positive().max(rowLimit),
  payload: z.unknown(),
});
export const replayPage = z.strictObject({
  company_id: id,
  recipient_id: id,
  membership_id: id,
  membership_updated_at: timestamp,
  mapping_id: id,
  stakeholder_id: id,
  stakeholder_ocf_id: z.string().min(1),
  ledger_revision: payload.shape.ledger_revision,
  row_count: z.int().positive().max(rowLimit),
  offset: z.int().nonnegative().max(rowLimit - 1),
  objects: z.array(payload).min(1).max(pageSize),
});
