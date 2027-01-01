import "server-only";

import { workspaceScopesSchema } from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { OCF_VALIDATION_LIMITS } from "@opencharter/equity/validation";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { getSessionUser } from "../auth/session";
import { vaultTimestampSchema } from "../vault/browse-inputs";
import { evidenceIdSchema } from "./evidence-picker-catalog";
import {
  assembleGrantPacket,
  grantPacketDigest,
  type GrantSignatureHandoff,
} from "./grant-packet";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerWithEvidence,
} from "./ledger-read";

const id = evidenceIdSchema;
const ocfId = z.string().min(1).max(OCF_VALIDATION_LIMITS.stringLength);
const revision = z
  .string()
  .regex(/^[1-9]\d{0,18}$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const selection = z.strictObject({
  companyId: id,
  userId: id,
  membershipId: id,
  membershipUpdatedAt: z
    .string()
    .refine((value) => vaultTimestampSchema.safeParse(value).success),
  role: z.literal("admin"),
  workspaceScopes: workspaceScopesSchema,
  revision,
});
const review = z.strictObject({
  rowId: id,
  packetSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  selection,
});
const posting = z.strictObject({
  companyId: id,
  issuanceRowId: id,
  postingId: id,
  issuancePostingId: id,
  postedRevision: revision,
  transactionId: ocfId,
  securityId: ocfId,
});
const document = z.strictObject({
  document_id: id,
  document_version_id: id,
});
const source = document.extend({
  companyId: id,
  workspaceScope: z.literal("equity"),
  privileged: z.literal(false),
});
const authority = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("self"), organizationId: z.null() }),
  z.strictObject({
    kind: z.enum(["appointment", "delegation"]),
    organizationId: id,
    recordId: id,
    version: vaultTimestampSchema,
    evidenceDocumentId: id,
    evidenceVersionId: id,
    expiresAt: vaultTimestampSchema.nullable(),
  }),
]);
const holder = z.strictObject({
  companyId: id,
  stakeholderRowId: id,
  stakeholderId: ocfId,
  personId: id,
  legalName: z.string().min(1).max(OCF_VALIDATION_LIMITS.stringLength),
  email: z.email().max(254),
  instrument: document,
  contactRecordId: id,
  contactRevisionId: id,
  contactEvidenceVersionId: id,
  mailboxBindingId: id,
  authority,
});
const observations = z.strictObject({
  cutoff: vaultTimestampSchema,
  selection,
  posting,
  sources: z.tuple([
    source.extend({ kind: z.literal("instrument") }),
    source.extend({ kind: z.literal("corporate-consent") }),
  ]),
  originalHolder: holder,
  currentHolder: holder,
});

type Confirmation = Readonly<{
  cutoff: string;
  request: GrantSignatureHandoff;
}>;
type Failure =
  | "denied"
  | "changed"
  | "invalid_evidence"
  | "invalid_party"
  | "unavailable";

function fail(code: Failure) {
  return { ok: false, code } as const;
}

type Document = z.output<typeof document>;

function sameDocument(left: Document, right: Document) {
  return (
    left.document_id === right.document_id &&
    left.document_version_id === right.document_version_id
  );
}

function sourceBinding(source: Document) {
  return {
    documentId: source.document_id,
    documentVersionId: source.document_version_id,
  };
}

/** Reopen a trusted M2 confirmation with independent private observations. */
export async function resolvePostedGrantSigningSource(
  confirmation: Confirmation,
  independentObservations: unknown,
) {
  try {
    const { request } = confirmation;
    const confirmed = review.safeParse(request.review);
    const cutoff = vaultTimestampSchema.safeParse(confirmation.cutoff);
    const observed = observations.safeParse(independentObservations);
    if (!confirmed.success) return fail("denied");
    if (!cutoff.success || !observed.success) return fail("unavailable");

    const { rowId, packetSha256, selection } = confirmed.data;
    const { companyId, userId, revision } = selection;
    const asOf = cutoff.data.slice(0, 10);
    const current = observed.data;
    if (
      request.action !== "request_grant_signature" ||
      request.idempotencyKey !== packetSha256 ||
      current.cutoff !== cutoff.data ||
      request.packet.asOf !== asOf ||
      !isDeepStrictEqual(current.selection, selection)
    ) {
      return fail("changed");
    }

    const user = await getSessionUser();
    if (user?.is_anonymous !== false || user.id !== userId)
      return fail("denied");
    const read = await readBoundEquityLedgerWithEvidence(
      { mode: "continuation", selection },
      decodeProposalJsonBytes,
    );
    const { snapshot } = read;
    if (
      !isDeepStrictEqual(read.selection, selection) ||
      snapshot.companyId !== companyId ||
      snapshot.revision !== revision
    ) {
      return fail("changed");
    }

    const packet = assembleGrantPacket(snapshot, rowId, asOf);
    if (
      !packet ||
      grantPacketDigest(packet) !== packetSha256 ||
      grantPacketDigest(request.packet) !== packetSha256
    ) {
      return fail("changed");
    }

    const { issuance, recipient } = packet;
    const transactionId = issuance.record.id;
    const { security_id: securityId } = issuance.record;
    const issuerId = packet.issuer.id;
    const stakeholderId = packet.holder.id;
    const ocfIds = [transactionId, securityId, issuerId, stakeholderId];
    const row = snapshot.objects.find(({ id }) => id === rowId);
    const issuer = snapshot.objects.find(({ ocf_id }) => ocf_id === issuerId);
    const stakeholder = snapshot.objects.find(
      ({ ocf_id }) => ocf_id === stakeholderId,
    );
    const posted = current.posting;
    if (
      typeof securityId !== "string" ||
      new Set(ocfIds).size !== ocfIds.length ||
      !row ||
      row.ocf_id !== transactionId ||
      row.object_type !== issuance.record.object_type ||
      issuer?.object_type !== "ISSUER" ||
      stakeholder?.object_type !== "STAKEHOLDER" ||
      new Set([row.id, issuer.id, stakeholder.id]).size !== 3 ||
      [row, issuer, stakeholder].some(
        ({ company_id }) => company_id !== companyId,
      ) ||
      posted.companyId !== companyId ||
      posted.issuanceRowId !== row.id ||
      posted.issuancePostingId !== posted.postingId ||
      posted.postedRevision !== row.ledger_revision ||
      BigInt(posted.postedRevision) > BigInt(revision) ||
      posted.transactionId !== transactionId ||
      posted.securityId !== securityId
    ) {
      return fail("changed");
    }

    const [instrument, consent] = current.sources;
    if (
      !issuance.instrument ||
      !issuance.consent ||
      instrument.companyId !== companyId ||
      consent.companyId !== companyId ||
      instrument.document_id === consent.document_id ||
      instrument.document_version_id === consent.document_version_id ||
      !sameDocument(issuance.instrument, instrument) ||
      !sameDocument(issuance.consent, consent) ||
      !isDeepStrictEqual(request.document, issuance.instrument) ||
      !isDeepStrictEqual(request.corporateConsent, issuance.consent)
    ) {
      return fail("invalid_evidence");
    }

    const { legalName, email, ...holderBinding } = current.currentHolder;
    const { authority } = holderBinding;
    if (
      !recipient ||
      !isDeepStrictEqual(request.recipient, recipient) ||
      !isDeepStrictEqual(current.originalHolder, current.currentHolder) ||
      holderBinding.companyId !== companyId ||
      holderBinding.stakeholderRowId !== stakeholder.id ||
      holderBinding.stakeholderId !== stakeholderId ||
      !sameDocument(holderBinding.instrument, instrument) ||
      legalName !== recipient.legalName ||
      email !== recipient.email ||
      (authority.kind === "self") !==
        (stakeholder.payload.stakeholder_type === "INDIVIDUAL") ||
      (authority.kind !== "self" &&
        authority.expiresAt !== null &&
        authority.expiresAt <= cutoff.data)
    ) {
      return fail("invalid_party");
    }

    return {
      ok: true,
      value: {
        kind: "posted-equity-grant",
        companyId,
        holder: holderBinding,
        binding: {
          ledgerRevision: revision,
          cutoff: cutoff.data,
          sourceReviewer: {
            userId,
            membershipId: selection.membershipId,
            membershipUpdatedAt: selection.membershipUpdatedAt,
          },
          issuanceRowId: row.id,
          postingId: posted.postingId,
          transactionId,
          securityId,
          issuerId,
          stakeholderRowId: stakeholder.id,
          stakeholderId,
          packet: {
            schemaVersion: packet.schemaVersion,
            action: packet.action,
            sha256: packetSha256,
          },
          sources: {
            instrument: sourceBinding(instrument),
            corporateConsent: sourceBinding(consent),
          },
        },
      },
    } as const;
  } catch (error) {
    if (error instanceof EquityLedgerReadError) {
      if (error.code === "changed") return fail("changed");
      if (error.code === "forbidden" || error.code === "unauthenticated")
        return fail("denied");
    }
    return fail("unavailable");
  }
}
