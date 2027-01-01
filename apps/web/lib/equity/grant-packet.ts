import "server-only";

import {
  buildCapTable,
  buildOcfIndex,
  decodeProposalJsonBytes,
} from "@opencharter/equity/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import { equityDashboardDate } from "./dashboard";
import { grantSignatureHandoff } from "./grant-signature-handoff";
import {
  makeOriginalAwardSchedules,
  originalAwardInstallments,
  vestingEvents,
} from "./grants";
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
type Index = Extract<ReturnType<typeof buildOcfIndex>, { ok: true }>["value"];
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

export function assembleGrantPacket(
  snapshot: Snapshot,
  rowId: string,
  asOf: string,
) {
  const row = snapshot.objects.find(({ id }) => id === rowId);
  if (!row) return null;
  const records = snapshot.objects.map(({ payload }) => payload);
  const index = buildOcfIndex(records, asOf);
  if (!index.ok) return null;
  const { value } = index;
  const record = value.objectById(row.ocf_id);
  const securityId = record?.security_id;
  if (typeof securityId !== "string") return null;
  const security = value.securityById(securityId);
  if (
    !security ||
    security.issuance.id !== record?.id ||
    value.resultParentBySecurityId(securityId) ||
    (security.kind !== "compensation" && security.kind !== "stock")
  )
    return null;
  const { issuance: grant, kind } = security;
  let stockInstallments: { date: string; quantity: string }[] | undefined;
  if (kind === "stock") {
    const table = buildCapTable(records, asOf, "include-available-reserves");
    if (!table.ok || !table.value.vesting.ok) return null;
    const original = table.value.vesting.value.originals.find(
      ({ origin, issuance }) =>
        origin.kind === "direct_stock" && issuance.id === grant.id,
    );
    if (!original) return null;
    if (!Array.isArray(grant.vestings) || grant.vestings.length === 0) {
      stockInstallments = original.schedule?.tranches.map(
        ({ date, quantity }) => ({ date, quantity }),
      );
    }
  }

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

  const vestingTransactions = value.transactions.filter(
    (event) =>
      event.security_id === securityId && vestingEvents.has(event.object_type),
  );
  const events = vestingTransactions.map((event) =>
    transactionSource(byTransaction, event),
  );
  if (events.some((event) => event === null)) return null;

  const referenced = (id: unknown) =>
    typeof id === "string" ? (value.objectById(id) ?? null) : null;
  const legalName = holderName.data.legal_name;
  const terms = referenced(grant.vesting_template_id ?? grant.vesting_terms_id);
  const expiresOn =
    kind === "compensation" && typeof grant.expiration_date === "string"
      ? grant.expiration_date
      : undefined;
  const awardInstallments =
    kind === "compensation"
      ? originalAwardInstallments(
          makeOriginalAwardSchedules(
            value,
            new Map([[securityId, vestingTransactions]]),
          ),
          grant,
          asOf,
          expiresOn,
          terms,
        )
      : undefined;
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
    terms,
    expiresOn,
    awardInstallments,
    stockInstallments,
    events: events.filter((event) => event !== null),
    restrictedStock: kind === "stock",
  } as const;
}

export type GrantPacket = NonNullable<ReturnType<typeof assembleGrantPacket>>;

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
  | ReturnType<typeof grantSignatureHandoff>;

export function grantPacketDigest(packet: GrantPacket) {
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
  const { asOf } = equityDashboardDate({});
  const packet = assembleGrantPacket(snapshot, rowId, asOf);
  if (!packet) return null;
  return {
    packet,
    binding: { rowId, selection, packetSha256: grantPacketDigest(packet) },
  };
}

export async function considerGrantPacket(
  binding: ReviewBinding,
  form: unknown,
): Promise<GrantPacketDecision> {
  if (!(form instanceof FormData)) return "denied";
  const decision = decisions.safeParse(form.getAll("decision"));
  if (!decision.success || binding.selection.role !== "admin") return "denied";
  try {
    const { snapshot, selection } = await readBoundEquityLedgerWithEvidence(
      { mode: "continuation", selection: binding.selection },
      decodeProposalJsonBytes,
    );
    if (selection.role !== "admin") return "denied";
    const { asOf } = equityDashboardDate({});
    const packet = assembleGrantPacket(snapshot, binding.rowId, asOf);
    if (!packet || grantPacketDigest(packet) !== binding.packetSha256) {
      return "changed";
    }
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
