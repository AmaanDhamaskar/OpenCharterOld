// SPDX-License-Identifier: AGPL-3.0-or-later

import { openGrantContact, type GrantContactContext } from "./grant-contact.ts";
import { readLiveGrantRoster } from "./grant-roster-projections.ts";
import { readVerifiedGrantReviewProjection } from "./review-commitment.ts";
import {
  openSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

type Live = ReturnType<typeof readLiveGrantRoster>;
type LiveParty = Live["parties"][number];
type VerifiedReview = Extract<
  ReturnType<typeof readVerifiedGrantReviewProjection>,
  { success: true }
>["projection"];
type ReviewedParty = VerifiedReview["link"]["coverage"]["roster"][number];
type Scope = VerifiedReview["assignment"]["context"];
type Assignment = VerifiedReview["assignment"]["assignments"][number];

/** Resolve borrowed keys under the private service's custody rules. */
type CompanyKeys = Readonly<{
  grantContact(context: GrantContactContext): Uint8Array | undefined;
  deliveryContact(context: SigningMetadataContext): Uint8Array | undefined;
}>;

const unavailable = Object.freeze({
  success: false,
  code: "grant_roster_unavailable",
} as const);
const success = Object.freeze({ success: true } as const);

function sameDocument(
  left: { documentId: string; documentVersionId: string },
  right: typeof left,
) {
  return (
    left.documentId === right.documentId &&
    left.documentVersionId === right.documentVersionId
  );
}

function matchesCurrentAuthority(
  {
    party,
    person,
    organization,
    authority,
    authorityEvidence,
    requirement,
  }: LiveParty,
  reviewed: ReviewedParty,
  asOf: string,
) {
  const { personId, organizationId, expiresAt } = reviewed;
  const { kind, recordId, version, evidenceDocumentId, evidenceVersionId } =
    reviewed.authority;
  const { companyId, role, partyId, instrument } = requirement;
  if (
    party.companyId !== companyId ||
    party.role !== role ||
    party.partyId !== partyId ||
    party.organizationId !== organizationId ||
    person.companyId !== companyId ||
    person.personId !== personId ||
    (expiresAt !== null && asOf >= expiresAt)
  ) {
    return false;
  }
  if (kind === "self") {
    return (
      party.selfPersonId === personId &&
      organization === null &&
      authority === null &&
      authorityEvidence === null
    );
  }
  return (
    party.selfPersonId === null &&
    organization !== null &&
    organization.companyId === companyId &&
    organization.organizationId === organizationId &&
    authority !== null &&
    authorityEvidence !== null &&
    authority.companyId === companyId &&
    authority.kind === kind &&
    authority.recordId === recordId &&
    authority.version === version &&
    authority.evidenceDocumentId === evidenceDocumentId &&
    authority.evidenceVersionId === evidenceVersionId &&
    authority.personId === personId &&
    authority.organizationId === organizationId &&
    authority.role === role &&
    authority.partyId === partyId &&
    sameDocument(authority.instrument, instrument) &&
    authority.validFrom <= asOf &&
    authority.version <= asOf &&
    authority.expiresAt === expiresAt &&
    authorityEvidence.companyId === companyId &&
    authorityEvidence.recordId === authority.recordId &&
    authorityEvidence.version === authority.version &&
    authorityEvidence.evidenceDocumentId === authority.evidenceDocumentId &&
    authorityEvidence.evidenceVersionId === authority.evidenceVersionId
  );
}

function matchesCurrentParty(
  row: LiveParty,
  reviewed: ReviewedParty,
  assignment: Assignment,
  { binding }: VerifiedReview["link"]["origin"],
  asOf: string,
) {
  const { requirement, contact, contactEvidence } = row;
  const { companyId } = binding.scope;
  const {
    role,
    partyId,
    personId,
    organizationId,
    contactRecordId,
    contactRevisionId,
    contactEvidenceVersionId,
    assignmentId,
    deliveryContactVersionId,
    requiresInstrumentSignature,
  } = reviewed;
  return (
    requirement.companyId === companyId &&
    requirement.role === role &&
    requirement.partyId === partyId &&
    requirement.personId === personId &&
    requirement.organizationId === organizationId &&
    requirement.assignmentId === assignmentId &&
    requirement.principalId === assignment.principalId &&
    requirement.requiresInstrumentSignature === requiresInstrumentSignature &&
    assignment.contactVersionId === deliveryContactVersionId &&
    sameDocument(requirement.instrument, binding.sources.instrument) &&
    (role !== "holder" ||
      row.party.stakeholderRowId === binding.stakeholderRowId) &&
    matchesCurrentAuthority(row, reviewed, asOf) &&
    contact.companyId === companyId &&
    contact.personId === personId &&
    contact.mailboxBindingId === reviewed.mailboxBindingId &&
    contact.contactRecordId === contactRecordId &&
    contact.contactRevisionId === contactRevisionId &&
    contact.evidenceVersionId === contactEvidenceVersionId &&
    contactEvidence.companyId === companyId &&
    contactEvidence.personId === personId &&
    contactEvidence.mailboxBindingId === contact.mailboxBindingId &&
    contactEvidence.contactRecordId === contactRecordId &&
    contactEvidence.contactRevisionId === contactRevisionId &&
    contactEvidence.evidenceVersionId === contactEvidenceVersionId
  );
}

function matchesPostedRecipient(
  posted: Live["postedRecipient"],
  origin: VerifiedReview["link"]["origin"],
  rows: readonly LiveParty[],
) {
  if (origin.kind !== "posted-equity-grant") {
    return posted === null;
  }
  const { binding } = origin;
  if (
    posted === null ||
    posted.packetSha256 !== binding.packet.sha256 ||
    posted.holder.companyId !== binding.scope.companyId ||
    posted.holder.stakeholderId !== binding.stakeholderId ||
    posted.holder.stakeholderRowId !== binding.stakeholderRowId
  ) {
    return false;
  }

  const { holder } = posted;
  const row = rows.find(
    ({ requirement }) =>
      requirement.role === "holder" && requirement.personId === holder.personId,
  );
  if (!row || row.person.legalName !== posted.legalName) return false;

  const { authority, contact, requirement } = row;
  if (
    holder.instrument.document_id !== requirement.instrument.documentId ||
    holder.instrument.document_version_id !==
      requirement.instrument.documentVersionId ||
    holder.mailboxBindingId !== contact.mailboxBindingId ||
    holder.contactRecordId !== contact.contactRecordId ||
    holder.contactRevisionId !== contact.contactRevisionId ||
    holder.contactEvidenceVersionId !== contact.evidenceVersionId
  ) {
    return false;
  }

  const selected = holder.authority;
  if (selected.kind === "self") return authority === null;
  return (
    authority !== null &&
    authority.kind === selected.kind &&
    authority.organizationId === selected.organizationId &&
    authority.recordId === selected.recordId &&
    authority.version === selected.version &&
    authority.evidenceDocumentId === selected.evidenceDocumentId &&
    authority.evidenceVersionId === selected.evidenceVersionId &&
    authority.expiresAt === selected.expiresAt
  );
}

function openCurrentMailbox({ contact }: LiveParty, keys: CompanyKeys) {
  const context = Object.freeze({
    companyId: contact.companyId,
    personId: contact.personId,
    mailboxBindingId: contact.mailboxBindingId,
    contactRecordId: contact.contactRecordId,
    contactRevisionId: contact.contactRevisionId,
    evidenceVersionId: contact.evidenceVersionId,
    keyVersion: contact.keyVersion,
  });
  const key = keys.grantContact(context);
  return key
    ? openGrantContact(key, context, contact.wrappedContact).email
    : undefined;
}

function openReviewedDelivery(
  scope: Scope,
  assignment: Assignment,
  keys: CompanyKeys,
) {
  const context = Object.freeze({
    companyId: scope.companyId,
    envelopeId: scope.envelopeId,
    reviewRevisionId: scope.reviewRevisionId,
    mode: scope.mode,
    assignmentId: assignment.assignmentId,
    resourceId: assignment.contactVersionId,
    purpose: "delivery-contact",
  } as const);
  const key = keys.deliveryContact(context);
  if (key) {
    const { formatVersion, nonce, ciphertext, tag } =
      assignment.wrappedDeliveryContact;
    const opened = openSigningMetadata(key, context, {
      formatVersion,
      nonce: nonce.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
      tag: tag.toString("base64url"),
    });
    return opened.purpose === "delivery-contact" ? opened.email : undefined;
  }
  return undefined;
}

/** Check an exact v2 review and independently resolved live tenant records. */
export function checkProtectedGrantRoster(
  reviewInput: unknown,
  storedReview: unknown,
  selectedOrigin: unknown,
  liveInput: unknown,
  keys: CompanyKeys,
): typeof success | typeof unavailable {
  try {
    const verified = readVerifiedGrantReviewProjection(
      reviewInput,
      storedReview,
      selectedOrigin,
    );
    if (!verified.success) return unavailable;

    const { assignment, link } = verified.projection;
    const { origin, coverage } = link;
    const { binding } = origin;
    const { asOf, parties, sources, postedRecipient } =
      readLiveGrantRoster(liveInput);

    const current = new Map(
      parties.map((row) => [row.requirement.assignmentId, row]),
    );
    const assignments = new Map(
      assignment.assignments.map((row) => [row.assignmentId, row]),
    );
    if (
      asOf < binding.cutoff ||
      parties.length !== coverage.parties.length ||
      current.size !== parties.length ||
      !coverage.sources.every(([kind, documentId, documentVersionId]) =>
        sources.some(
          (source) =>
            source.kind === kind &&
            source.companyId === binding.scope.companyId &&
            sameDocument(source, { documentId, documentVersionId }),
        ),
      ) ||
      !matchesPostedRecipient(postedRecipient, origin, parties)
    ) {
      return unavailable;
    }

    const checked = [];
    for (const reviewed of coverage.roster) {
      const { assignmentId } = reviewed;
      const row = current.get(assignmentId);
      const signer = assignments.get(assignmentId);
      if (
        !row ||
        !signer ||
        !matchesCurrentParty(row, reviewed, signer, origin, asOf)
      ) {
        return unavailable;
      }
      checked.push({ row, signer });
    }

    const seen = new Set<string>();
    for (const { row, signer } of checked) {
      const email = openCurrentMailbox(row, keys);
      if (
        email === undefined ||
        email !== openReviewedDelivery(assignment.context, signer, keys) ||
        (postedRecipient?.holder.personId === row.person.personId &&
          postedRecipient.email !== email)
      ) {
        return unavailable;
      }
      const folded = email.toLowerCase();
      if (seen.has(folded)) return unavailable;
      seen.add(folded);
    }
    return success;
  } catch {
    return unavailable;
  }
}
