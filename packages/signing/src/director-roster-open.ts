// SPDX-License-Identifier: AGPL-3.0-or-later

import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  openDirectorContact,
  type DirectorContactContext,
} from "./director-contact.ts";
import {
  checkDirectorRoster,
  directorAppointmentSchema,
  directorCivilDateSchema,
} from "./director-roster.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import {
  governanceConsentLinkSchema,
  historicalContactSchema,
  isRecord,
  reviewInstantSchema,
  sameScope,
  snapshot,
  storedReviewSchema,
} from "./review-commitment-projections.ts";
import { readVerifiedReviewProjection } from "./review-commitment.ts";
import { authorityTuple, sameApproval } from "./review-consent-link.ts";
import {
  openSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const { companyId: id } = storedReviewSchema.shape;
const { approval, sources } = governanceConsentLinkSchema.shape;
const directorSchema = z.strictObject({
  appointment: directorAppointmentSchema.extend({
    updated_at: reviewInstantSchema,
  }),
  contact: historicalContactSchema.extend({
    keyVersion: z.int().positive(),
    wrappedContact: z.unknown(),
  }),
  evidence: z.strictObject({
    companyId: id,
    evidenceVersionId: id,
    state: z.literal("eligible"),
  }),
});
const deliverySchema = z.strictObject({
  assignmentId: id,
  principalId: id,
  contactVersionId: id,
  serialSlot: z.int().min(1).max(2).nullable(),
  wrappedDeliveryContact: z.unknown(),
});
const reviewIdentity = storedReviewSchema.omit({ reviewCommitment: true });
const liveSchema = z.strictObject({
  asOf: directorCivilDateSchema,
  approval,
  directors: z.tuple([directorSchema, directorSchema]),
  sources: z
    .array(
      z.strictObject({
        source: sources.element,
        state: z.literal("eligible"),
      }),
    )
    .min(1)
    .max(pdfProcessingLimits.documents),
  delivery: reviewIdentity.extend({
    purpose: z.literal("signing"),
    assignments: z.tuple([deliverySchema, deliverySchema]),
  }),
});

type Live = z.output<typeof liveSchema>;
type ConsentLink = z.output<typeof governanceConsentLinkSchema>;
type VerifiedReview = Extract<
  ReturnType<typeof readVerifiedReviewProjection>,
  { success: true }
>["projection"];

/** Resolve borrowed keys under the private service's existing custody rules. */
type CompanyKeys = Readonly<{
  directorContact(context: DirectorContactContext): Uint8Array | undefined;
  deliveryContact(context: SigningMetadataContext): Uint8Array | undefined;
}>;

const invalid = Object.freeze({
  success: false,
  code: "director_roster_unavailable",
} as const);
const success = Object.freeze({ success: true } as const);

function sameSource(
  left: ConsentLink["sources"][number],
  right: ConsentLink["sources"][number],
): boolean {
  if (
    left.companyId !== right.companyId ||
    left.approvalRevisionId !== right.approvalRevisionId ||
    left.documentId !== right.documentId ||
    left.documentVersionId !== right.documentVersionId
  ) {
    return false;
  }
  return left.sourceMode === "standard"
    ? right.sourceMode === "standard"
    : right.sourceMode === "sealed" &&
        left.sealedUploadId === right.sealedUploadId &&
        left.sealedArtifactVersionId === right.sealedArtifactVersionId &&
        timingSafeEqual(left.sealedContentBinding, right.sealedContentBinding);
}

function matchesLiveApproval(
  { approval, sources }: Live,
  link: ConsentLink,
): boolean {
  const reviewed = link.approval;
  const author = authorityTuple(reviewed.author);
  const sameAuthor = authorityTuple(approval.author).every(
    (value, index) => value === author[index],
  );
  if (
    !sameApproval(approval, reviewed) ||
    !sameAuthor ||
    !timingSafeEqual(approval.contentCommitment, reviewed.contentCommitment) ||
    sources.length !== link.sources.length
  ) {
    return false;
  }
  const liveSources = new Map(
    sources.map(({ source }) => [source.documentId, source]),
  );
  return link.sources.every((reviewed) => {
    const live = liveSources.get(reviewed.documentId);
    return live !== undefined && sameSource(live, reviewed);
  });
}

function openDelivery(
  scope: Live["delivery"],
  proposed: Live["delivery"]["assignments"][number],
  reviewed: VerifiedReview["assignment"]["assignments"][number],
  keys: CompanyKeys,
) {
  const actual = proposed.wrappedDeliveryContact;
  const expected = reviewed.wrappedDeliveryContact;
  if (
    proposed.principalId !== reviewed.principalId ||
    proposed.contactVersionId !== reviewed.contactVersionId ||
    proposed.serialSlot !== reviewed.serialSlot ||
    !isRecord(actual) ||
    actual.formatVersion !== expected.formatVersion ||
    actual.nonce !== expected.nonce.toString("base64url") ||
    actual.ciphertext !== expected.ciphertext.toString("base64url") ||
    actual.tag !== expected.tag.toString("base64url")
  ) {
    return undefined;
  }
  const context = Object.freeze({
    companyId: scope.companyId,
    envelopeId: scope.envelopeId,
    reviewRevisionId: scope.reviewRevisionId,
    mode: scope.mode,
    assignmentId: proposed.assignmentId,
    resourceId: proposed.contactVersionId,
    purpose: "delivery-contact",
  } as const);
  const key = keys.deliveryContact(context);
  if (key) {
    const metadata = openSigningMetadata(key, context, actual);
    if (metadata.purpose === "delivery-contact") {
      return {
        assignmentId: proposed.assignmentId,
        deliveryContactVersionId: proposed.contactVersionId,
        serialSlot: proposed.serialSlot,
        email: metadata.email,
      };
    }
  }
  return undefined;
}

function openCurrentDirector(
  companyId: string,
  { appointment, contact, evidence }: Live["directors"][number],
  keys: CompanyKeys,
) {
  if (
    appointment.company_id !== companyId ||
    contact.companyId !== companyId ||
    contact.personId !== appointment.person_id ||
    evidence.companyId !== companyId ||
    evidence.evidenceVersionId !== contact.evidenceVersionId
  ) {
    return undefined;
  }
  const context = Object.freeze({
    companyId,
    personId: appointment.person_id,
    contactRecordId: contact.contactRecordId,
    contactRevisionId: contact.contactRevisionId,
    evidenceVersionId: evidence.evidenceVersionId,
    keyVersion: contact.keyVersion,
  });
  const key = keys.directorContact(context);
  return key
    ? {
        appointment,
        contact: openDirectorContact(key, context, contact.wrappedContact),
      }
    : undefined;
}

/** Check both protected bindings under the caller's authorized locked read. */
export function checkProtectedDirectorRoster(
  reviewInput: unknown,
  storedReview: unknown,
  liveInput: unknown,
  keys: CompanyKeys,
): typeof success | typeof invalid {
  try {
    const verified = readVerifiedReviewProjection(reviewInput, storedReview);
    if (
      !verified.success ||
      verified.projection.link.kind !== "governance-consent"
    ) {
      return invalid;
    }

    const { assignment, link } = verified.projection;
    const live = liveSchema.parse(
      snapshot(liveInput, 0, { remainingVisits: 512, maxStringLength: 512 }),
    );
    const { delivery } = live;
    const [first, second] = delivery.assignments;
    if (
      !matchesLiveApproval(live, link) ||
      !sameScope(delivery, assignment.context) ||
      first.assignmentId === second.assignmentId
    ) {
      return invalid;
    }

    const signers = new Map<
      string,
      NonNullable<ReturnType<typeof openDelivery>>
    >();
    for (const proposed of delivery.assignments) {
      const reviewed = assignment.assignments.find(
        ({ assignmentId }) => proposed.assignmentId === assignmentId,
      );
      const signer =
        reviewed && openDelivery(delivery, proposed, reviewed, keys);
      if (!signer) {
        return invalid;
      }
      signers.set(proposed.assignmentId, signer);
    }

    const currentDirectors = live.directors.map((row) =>
      openCurrentDirector(assignment.context.companyId, row, keys),
    );
    const requiredDirectors = link.requirements.requiredDirectors;
    const directorAssignments = link.binding.directors.map(
      (director, index) => ({
        ...requiredDirectors[index],
        ...director,
        email: signers.get(director.assignmentId)?.email,
      }),
    );
    const roster = checkDirectorRoster({
      asOf: live.asOf,
      approval: {
        companyId: live.approval.companyId,
        approvalId: live.approval.approvalId,
        subjectId: live.approval.subjectId,
        approvalRevisionId: live.approval.approvalRevisionId,
        status: live.approval.state,
        requiredDirectors,
        documents: live.sources.map(({ source }) => ({
          documentId: source.documentId,
          documentVersionId: source.documentVersionId,
        })),
      },
      currentDirectors,
      review: {
        companyId: link.binding.companyId,
        approvalId: link.binding.approvalId,
        subjectId: link.binding.subjectId,
        approvalRevisionId: link.binding.approvalRevisionId,
        envelopeId: link.binding.envelopeId,
        reviewRevisionId: link.binding.reviewRevisionId,
        directorAssignments,
        grantReview: assignment.grantReview,
      },
      proposedAssignments: {
        companyId: delivery.companyId,
        envelopeId: delivery.envelopeId,
        reviewRevisionId: delivery.reviewRevisionId,
        mode: delivery.mode,
        signers: [...signers.values()],
      },
    });
    return roster.success ? success : invalid;
  } catch {
    return invalid;
  }
}
