// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { verifyConsentCommitment } from "./consent-commitment.ts";
import type { readReviewAssignmentProjection } from "./review-assignment-commitment.ts";
import {
  sameScope,
  type ApprovalIdentity,
  type Artifact,
  type Projection,
} from "./review-commitment-projections.ts";

type Assignments = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>["assignments"];

export function sameApproval(left: ApprovalIdentity, right: ApprovalIdentity) {
  return (
    left.companyId === right.companyId &&
    left.approvalId === right.approvalId &&
    left.subjectId === right.subjectId &&
    left.approvalRevisionId === right.approvalRevisionId &&
    left.approvalRevisionNumber === right.approvalRevisionNumber
  );
}

export function authorityTuple(authority: Projection["terms"]["reviewer"]) {
  return [
    authority.userId,
    authority.membershipId,
    authority.membershipUpdatedAt,
  ];
}

export function reviewLinkTuple(
  { terms, link }: Pick<Projection, "terms" | "link">,
  assignments: Assignments,
  originals: readonly Artifact[],
) {
  if (link.kind === "none") {
    return terms.consentApprovalRevisionId === null ? [link.kind] : undefined;
  }

  const { binding, approval, requirements, sources, contacts } = link;
  const [firstDirector, secondDirector] = binding.directors;
  if (
    terms.purpose !== "signing" ||
    !sameScope(binding, terms) ||
    terms.consentApprovalRevisionId !== binding.approvalRevisionId ||
    !sameApproval(binding, approval) ||
    !sameApproval(binding, requirements) ||
    requirements.sourceMode !== terms.mode ||
    requirements.sourceCount !== originals.length ||
    sources.length !== originals.length ||
    assignments.length !== 2 ||
    firstDirector.assignmentId === secondDirector.assignmentId ||
    firstDirector.contactRecordId === secondDirector.contactRecordId ||
    firstDirector.contactRevisionId === secondDirector.contactRevisionId
  ) {
    return undefined;
  }

  const contactIds = new Set(
    binding.directors.flatMap((director) => [
      director.contactRecordId,
      director.contactRevisionId,
    ]),
  );
  const directorTuples = [];
  for (const [index, director] of binding.directors.entries()) {
    const requirement = requirements.requiredDirectors[index];
    const contact = contacts.find((row) => row.personId === director.personId);
    const assignment = assignments.find(
      (row) => row.assignmentId === director.assignmentId,
    );
    if (
      requirement.personId !== director.personId ||
      contact?.companyId !== terms.companyId ||
      contact.contactRecordId !== director.contactRecordId ||
      contact.contactRevisionId !== director.contactRevisionId ||
      contact.evidenceVersionId !== director.evidenceVersionId ||
      contact.contactRecordId === contact.contactRevisionId ||
      assignment?.role !== "signer" ||
      assignment.contactVersionId !== director.deliveryContactVersionId ||
      contactIds.has(director.deliveryContactVersionId)
    ) {
      return undefined;
    }
    directorTuples.push([
      director.personId,
      requirement.appointmentId,
      requirement.appointmentUpdatedAt,
      director.contactRecordId,
      director.contactRevisionId,
      director.evidenceVersionId,
      director.assignmentId,
      director.deliveryContactVersionId,
    ]);
  }

  const consentSources = [];
  for (const source of sources) {
    const original = originals.find(
      (row) => row.documentId === source.documentId,
    );
    if (
      source.companyId !== binding.companyId ||
      source.approvalRevisionId !== binding.approvalRevisionId ||
      source.sourceMode !== requirements.sourceMode ||
      original?.documentVersionId !== source.documentVersionId
    ) {
      return undefined;
    }

    const identity = {
      documentId: source.documentId,
      documentVersionId: source.documentVersionId,
    };
    if (source.sourceMode === "sealed") {
      if (
        source.sealedUploadId !== original.sealedUploadId ||
        source.sealedArtifactVersionId !== original.ciphertextVersionId ||
        !timingSafeEqual(source.sealedContentBinding, original.frameSha256)
      ) {
        return undefined;
      }
      consentSources.push({
        ...identity,
        sourceMode: source.sourceMode,
        sealedUploadId: source.sealedUploadId,
        sealedArtifactVersionId: source.sealedArtifactVersionId,
        sealedContentBinding: source.sealedContentBinding,
      });
    } else {
      consentSources.push({ ...identity, sourceMode: source.sourceMode });
    }
  }

  const verified = verifyConsentCommitment(
    { ...requirements, sources: consentSources },
    approval.contentCommitment,
  );
  if (!verified.success) {
    return undefined;
  }
  return [
    link.kind,
    binding.approvalId,
    binding.subjectId,
    binding.approvalRevisionId,
    binding.approvalRevisionNumber,
    authorityTuple(binding.reviewer),
    authorityTuple(approval.author),
    Buffer.from(approval.contentCommitment).toString("hex"),
    directorTuples,
  ];
}
