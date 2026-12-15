import "server-only";

import {
  buildOcfIndex,
  decodeProposalJsonBytes,
} from "@opencharter/equity/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerWithEvidence,
} from "./ledger-read";

type BoundLedger = Awaited<
  ReturnType<typeof readBoundEquityLedgerWithEvidence>
>;
type Selection = BoundLedger["selection"];
type Snapshot = BoundLedger["snapshot"];
type Evidence = Snapshot["postedEvidence"][number];
type Index = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];
type RecordAtCutoff = NonNullable<ReturnType<Index["objectById"]>>;

const action = "request_grant_signature";
const decisions = z.tuple([z.enum(["confirm", "decline"])]);
const namedParty = z.object({
  legal_name: z.string().refine((name) => name.trim().length > 0),
});
const recipientContact = z.object({
  emails: z.tuple([z.object({ email_address: z.email().max(254) })]),
});
const institutionContact = recipientContact.extend({ name: namedParty });

export function isOriginalGrantType(record: RecordAtCutoff) {
  return (
    record.object_type === "TX_EQUITY_COMPENSATION_ISSUANCE" ||
    record.object_type === "TX_PLAN_SECURITY_ISSUANCE" ||
    (record.object_type === "TX_STOCK_ISSUANCE" &&
      record.issuance_type === "RSA")
  );
}

function signer(holder: RecordAtCutoff, legalName: string) {
  if (holder.stakeholder_type === "INDIVIDUAL") {
    const contact = recipientContact.safeParse(holder.contact_info);
    return contact.success
      ? {
          stakeholderId: holder.id,
          legalName,
          email: contact.data.emails[0].email_address,
        }
      : null;
  }
  const contact = institutionContact.safeParse(holder.primary_contact);
  return contact.success
    ? {
        stakeholderId: holder.id,
        legalName: contact.data.name.legal_name,
        email: contact.data.emails[0].email_address,
      }
    : null;
}

function transactionSource(
  byTransaction: ReadonlyMap<string, Evidence>,
  record: RecordAtCutoff,
) {
  const source = byTransaction.get(record.id);
  return source ? { record, ...source } : null;
}

const vestingEvents = new Set([
  "TX_VESTING_START",
  "TX_VESTING_EVENT",
  "TX_VESTING_ACCELERATION",
]);

function assemblePacket(snapshot: Snapshot, rowId: string, asOf: string) {
  const row = snapshot.objects.find(({ id }) => id === rowId);
  if (!row) return null;
  const index = buildOcfIndex(
    snapshot.objects.map(({ payload }) => payload),
    asOf,
  );
  if (!index.ok) return null;
  const { value } = index;
  const record = value.objectById(row.ocf_id);
  if (!record || !isOriginalGrantType(record)) return null;
  const securityId = record.security_id;
  if (typeof securityId !== "string") return null;
  const grant = value.securityById(securityId)?.issuance;
  if (
    !grant ||
    grant.id !== record.id ||
    value.resultParentBySecurityId(securityId)
  )
    return null;

  const holder = value.objectById(grant.stakeholder_id);
  const holderName = namedParty.safeParse(holder?.name);
  const issuer = value.issuer;
  const issuerName = namedParty.safeParse(issuer);
  if (!holder || !holderName.success || !issuer || !issuerName.success)
    return null;

  const byTransaction = new Map(
    snapshot.postedEvidence.map((source) => [source.transaction_id, source]),
  );
  const issuance = transactionSource(byTransaction, grant);
  if (!issuance || issuance.transaction_row_id !== rowId) return null;

  const events = value.transactions
    .filter(
      (event) =>
        event.security_id === securityId &&
        vestingEvents.has(event.object_type),
    )
    .map((event) => transactionSource(byTransaction, event));
  if (events.some((event) => event === null)) return null;

  const referenced = (id: unknown) =>
    typeof id === "string" ? (value.objectById(id) ?? null) : null;
  const legalName = holderName.data.legal_name;
  return {
    schemaVersion: 1,
    action,
    companyId: snapshot.companyId,
    revision: snapshot.revision,
    asOf,
    issuer: { id: issuer.id, legalName: issuerName.data.legal_name },
    holder: { id: holder.id, legalName },
    recipient: signer(holder, legalName),
    issuance,
    plan: referenced(grant.stock_plan_id),
    stockClass: referenced(grant.stock_class_id),
    terms: referenced(grant.vesting_template_id ?? grant.vesting_terms_id),
    events: events.filter((event) => event !== null),
    restrictedStock: grant.issuance_type === "RSA",
  } as const;
}

export type GrantPacket = NonNullable<ReturnType<typeof assemblePacket>>;

type ReviewBinding = Readonly<{
  rowId: string;
  packetSha256: string;
  selection: Selection;
}>;

export type GrantSignatureHandoff = Readonly<{
  action: typeof action;
  idempotencyKey: string;
  review: ReviewBinding;
  packet: GrantPacket;
  recipient: NonNullable<GrantPacket["recipient"]>;
  document: NonNullable<Evidence["instrument"]>;
  corporateConsent: NonNullable<Evidence["consent"]>;
}>;

export type GrantPacketDecision =
  | "declined"
  | "denied"
  | "changed"
  | "incomplete"
  | "signing_unavailable";

function packetDigest(packet: GrantPacket) {
  const json = JSON.stringify(packet, (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value))
      return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(fields)
        .sort()
        .map((key) => [key, fields[key]]),
    );
  });
  return createHash("sha256").update(json, "utf8").digest("hex");
}

export function grantSignatureHandoff(
  request: GrantSignatureHandoff,
): "signing_unavailable" {
  void request;
  // M4 supplies durable signature approval and an atomic authority check.
  return "signing_unavailable";
}

export async function readGrantPacket(companyId: string, rowId: string) {
  if (!z.guid().safeParse(rowId).success) return null;
  const user = await getSessionUser();
  if (user?.is_anonymous !== false) return null;
  const read = await readBoundEquityLedgerWithEvidence(
    { mode: "initial", companyId, userId: user.id },
    decodeProposalJsonBytes,
  ).catch((error: unknown) => {
    if (error instanceof EquityLedgerReadError) return null;
    throw error;
  });

  if (!read || read.selection.role !== "admin") return null;
  const { snapshot, selection } = read;
  const packet = assemblePacket(snapshot, rowId, today());
  if (!packet) return null;
  return {
    packet,
    binding: { rowId, selection, packetSha256: packetDigest(packet) },
  };
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export async function considerGrantPacket(
  binding: ReviewBinding,
  form: FormData,
): Promise<GrantPacketDecision> {
  const decision = decisions.safeParse(form.getAll("decision"));
  if (!decision.success || binding.selection.role !== "admin")
    return "denied";
  try {
    const { snapshot, selection } = await readBoundEquityLedgerWithEvidence(
      { mode: "continuation", selection: binding.selection },
      decodeProposalJsonBytes,
    );
    if (selection.role !== "admin") return "denied";
    const packet = assemblePacket(snapshot, binding.rowId, today());
    if (!packet || packetDigest(packet) !== binding.packetSha256)
      return "changed";
    if (decision.data[0] === "decline") return "declined";

    const { recipient, issuance } = packet;
    if (!recipient || !issuance.instrument || !issuance.consent)
      return "incomplete";
    return grantSignatureHandoff({
      action,
      idempotencyKey: binding.packetSha256,
      review: binding,
      packet,
      recipient,
      document: issuance.instrument,
      corporateConsent: issuance.consent,
    });
  } catch (error) {
    if (!(error instanceof EquityLedgerReadError)) throw error;
    return error.code === "changed" ? "changed" : "denied";
  }
}
