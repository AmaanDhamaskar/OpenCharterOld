import { z } from "zod";

export const pageSize = 250;
export const rowLimit = 5_000;
const maxOffset = rowLimit - 1;
export const ledgerByteLimit = 16 * 1024 * 1024;

export const id = z.guid().refine((value) => value === value.toLowerCase());
const dateTime = z.iso.datetime({ offset: true });
const timestamp = dateTime.refine((value) => {
  const utcWithSeconds = /T\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u;
  return !value.startsWith("0000-") && utcWithSeconds.test(value);
});
const decimal = z.string().regex(/^(0|[1-9]\d{0,18})(?![\s\S])/u);
const maxRevision = "9223372036854775807";
const revision = decimal.refine((value) => {
  return value.length < 19 || value <= maxRevision;
});

export const holderSelection = z.strictObject({
  company_id: id,
  actor_id: id,
  membership_id: id,
  membership_updated_at: timestamp,
});
export type HolderSelection = z.infer<typeof holderSelection>;

export const holderAsOf = z.iso
  .date()
  .refine((date) => !date.startsWith("0000-"));
export const holderProjectionRequest = holderSelection.extend({
  as_of: holderAsOf,
});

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

const holderLookup = assignment.nullable();
const adminLookup = z.strictObject({ mapping: holderLookup, revision });
export const mappingResponse = z.union([adminLookup, holderLookup]);

const payload = z.strictObject({
  ledger_revision: revision.refine((value) => value !== "0"),
  position: z.int().positive().max(rowLimit),
  payload: z.unknown(),
});
export const holderBinding = z.strictObject({
  company_id: id,
  recipient_id: id,
  membership_id: id,
  membership_updated_at: timestamp,
  mapping_id: id,
  stakeholder_id: id,
});
export const replayPage = holderBinding.extend({
  stakeholder_ocf_id: z.string().min(1),
  ledger_revision: payload.shape.ledger_revision,
  row_count: z.int().positive().max(rowLimit),
  offset: z.int().nonnegative().max(maxOffset),
  objects: z.array(payload).min(1).max(pageSize),
});
