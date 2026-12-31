// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import {
  assertDistinctDirectorContacts,
  assertReviewedDirectorContact,
  type AuthenticatedDirectorContact,
} from "./director-contact.ts";
import { envelopePlanLimits } from "./envelope-plan.ts";
import type { readRecipientJournalProgressSnapshot } from "./recipient-journal-progress.ts";
import {
  readData,
  reviewSequenceSchema,
  reviewUuidSchema,
  snapshot,
} from "./review-commitment-projections.ts";
import { signingMailboxSchema } from "./signing-mailbox.ts";
import {
  openSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const eventFields = {
  companyId: reviewUuidSchema,
  envelopeId: reviewUuidSchema,
  reviewRevisionId: reviewUuidSchema,
  assignmentId: reviewUuidSchema,
  evidenceId: reviewUuidSchema,
  sequence: reviewSequenceSchema,
};
const signerFields = {
  ...eventFields,
  signerPrincipalId: reviewUuidSchema,
  contactVersionId: reviewUuidSchema,
};
const consentRecord = z.strictObject({
  ...signerFields,
  receiptId: reviewUuidSchema,
  verificationOperationId: reviewUuidSchema,
});
const mailboxRecord = z.strictObject({
  ...signerFields,
  operationId: reviewUuidSchema,
  purpose: z.literal("sign"),
  outcome: z.literal("session_created"),
  email: signingMailboxSchema,
});
const addressRecord = z.strictObject({
  ...eventFields,
  mode: z.literal("standard"),
  wrappedAddress: z.strictObject({
    formatVersion: z.literal(1),
    nonce: z.string().length(16),
    ciphertext: z.string().min(2).max(512),
    tag: z.string().length(22),
  }),
});
const signerEvidence = z.strictObject({
  verification: mailboxRecord,
  address: addressRecord,
});

type Progress = Extract<
  ReturnType<typeof readRecipientJournalProgressSnapshot>,
  { success: true }
>;

type ConsentReceiptSelection = Omit<
  z.output<typeof consentRecord>,
  "verificationOperationId"
>;

export type CompletionSignerReaders = Readonly<{
  consentReceipt(selection: Readonly<ConsentReceiptSelection>): unknown;
  metadataKey(context: SigningMetadataContext): Uint8Array | undefined;
  directorContact(
    context: Omit<AuthenticatedDirectorContact, "keyVersion" | "email">,
  ): AuthenticatedDirectorContact | undefined;
}>;

function inScope(
  checked: Progress,
  record: Pick<
    z.output<typeof consentRecord>,
    "companyId" | "envelopeId" | "reviewRevisionId" | "assignmentId"
  >,
  assignmentId: string,
) {
  const { companyId, envelopeId, reviewRevisionId } =
    checked.review.assignment.context;
  return (
    record.companyId === companyId &&
    record.envelopeId === envelopeId &&
    record.reviewRevisionId === reviewRevisionId &&
    record.assignmentId === assignmentId
  );
}

function bindDirector(
  link: Progress["review"]["link"],
  companyId: string,
  assignmentId: string,
  email: string,
  readers: CompletionSignerReaders,
  opened: AuthenticatedDirectorContact[],
) {
  if (link.kind === "none") return null;

  const index = link.binding.directors.findIndex(
    (director) => director.assignmentId === assignmentId,
  );
  const director = link.binding.directors[index];
  const requirement = link.requirements.requiredDirectors[index];
  if (!director || !requirement) {
    throw new Error("Invalid completion evidence.");
  }
  const { personId, contactRecordId, contactRevisionId, evidenceVersionId } =
    director;
  const expected = Object.freeze({
    companyId,
    personId,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
  });
  const contact = readers.directorContact(expected);
  if (!contact) throw new Error("Invalid completion evidence.");

  assertReviewedDirectorContact(contact, { ...expected, email });
  for (const prior of opened) assertDistinctDirectorContacts(prior, contact);
  opened.push(contact);
  return Object.freeze({
    personId,
    appointmentId: requirement.appointmentId,
    appointmentUpdatedAt: requirement.appointmentUpdatedAt,
    contactRecordId,
    contactRevisionId,
    evidenceVersionId,
  });
}

export function readCompletionSigners(
  checked: Progress,
  input: unknown,
  readers: CompletionSignerReaders,
) {
  const { signatures, review: scope } = checked.progress;
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length > envelopePlanLimits.recipients ||
    input.length !== signatures.length ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    return undefined;
  }
  const evidence = new Map<string, z.output<typeof signerEvidence>>();
  for (let index = 0; index < input.length; index++) {
    const row = signerEvidence.parse(
      snapshot(readData(input, String(index)), 0, {
        remainingVisits: 32,
        maxStringLength: 512,
      }),
    );
    if (evidence.has(row.address.assignmentId)) return undefined;
    evidence.set(row.address.assignmentId, row);
  }

  const reviewed = new Map(
    checked.review.assignment.assignments.map((row) => [row.assignmentId, row]),
  );
  const usedVerification = new Set<string>();
  const directors: AuthenticatedDirectorContact[] = [];
  const signers = [];
  for (const { assignmentId, consent, signature } of signatures) {
    const found = evidence.get(assignmentId);
    const assignment = reviewed.get(assignmentId);
    if (!found || !assignment || assignment.role !== "signer") return undefined;

    const { address, verification } = found;
    const verified = checked.events[verification.sequence - 1];
    if (
      !inScope(checked, address, assignmentId) ||
      address.sequence !== signature.sequence ||
      address.evidenceId !== signature.evidenceId ||
      !inScope(checked, verification, assignmentId) ||
      verification.signerPrincipalId !== assignment.principalId ||
      verification.contactVersionId !== assignment.contactVersionId ||
      verification.sequence >= consent.sequence ||
      usedVerification.has(verification.operationId) ||
      verified?.type !== "verified" ||
      verified.reviewRevisionId !== scope.reviewRevisionId ||
      verified.principalKind !== "recipient" ||
      verified.principalId !== assignmentId ||
      verified.evidenceId !== verification.evidenceId ||
      verified.sourceCommitment !== scope.reviewCommitment
    ) {
      return undefined;
    }
    // Resolve T234 from the matched consent. Compare its stored operation
    // with the company-qualified T112 receipt key from T198.
    const selectedConsent = Object.freeze({
      companyId: assignment.companyId,
      envelopeId: assignment.envelopeId,
      reviewRevisionId: assignment.reviewRevisionId,
      assignmentId,
      signerPrincipalId: assignment.principalId,
      contactVersionId: assignment.contactVersionId,
      receiptId: consent.receiptId,
      evidenceId: consent.evidenceId,
      sequence: consent.sequence,
    });
    const recordedConsent = consentRecord.parse(
      snapshot(readers.consentReceipt(selectedConsent)),
    );
    if (
      !inScope(checked, recordedConsent, assignmentId) ||
      recordedConsent.signerPrincipalId !== selectedConsent.signerPrincipalId ||
      recordedConsent.contactVersionId !== selectedConsent.contactVersionId ||
      recordedConsent.receiptId !== consent.receiptId ||
      recordedConsent.evidenceId !== consent.evidenceId ||
      recordedConsent.sequence !== consent.sequence ||
      recordedConsent.verificationOperationId !== verification.operationId
    ) {
      return undefined;
    }
    usedVerification.add(verification.operationId);

    const metadataScope = {
      companyId: assignment.companyId,
      envelopeId: assignment.envelopeId,
      reviewRevisionId: assignment.reviewRevisionId,
      mode: "standard",
      assignmentId,
    } as const;
    const deliveryContext = Object.freeze({
      ...metadataScope,
      resourceId: assignment.contactVersionId,
      purpose: "delivery-contact",
    } as const);
    const addressContext = Object.freeze({
      ...metadataScope,
      resourceId: signature.evidenceId,
      purpose: "signing-evidence",
    } as const);
    const deliveryKey = readers.metadataKey(deliveryContext);
    const addressKey = readers.metadataKey(addressContext);
    if (!deliveryKey || !addressKey) return undefined;

    const contact = assignment.wrappedDeliveryContact;
    const delivery = openSigningMetadata(deliveryKey, deliveryContext, {
      formatVersion: contact.formatVersion,
      nonce: contact.nonce.toString("base64url"),
      ciphertext: contact.ciphertext.toString("base64url"),
      tag: contact.tag.toString("base64url"),
    });
    const observed = openSigningMetadata(
      addressKey,
      addressContext,
      address.wrappedAddress,
    );
    if (
      delivery.purpose !== "delivery-contact" ||
      observed.purpose !== "signing-evidence" ||
      delivery.email !== verification.email
    ) {
      return undefined;
    }

    const director = bindDirector(
      checked.review.link,
      metadataScope.companyId,
      assignmentId,
      delivery.email,
      readers,
      directors,
    );
    signers.push(
      Object.freeze({
        assignmentId,
        signerPrincipalId: assignment.principalId,
        contactVersionId: assignment.contactVersionId,
        email: delivery.email,
        director,
        verification: Object.freeze({
          sequence: verification.sequence,
          operationId: verification.operationId,
          evidenceId: verification.evidenceId,
          occurredAt: verified.occurredAt,
        }),
        consent,
        signature,
        addressSource: observed.addressSource,
        ipAddress: observed.ipAddress,
      }),
    );
  }
  return Object.freeze(signers);
}
