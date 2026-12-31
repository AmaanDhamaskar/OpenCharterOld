// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import { readVerifiedReviewProjection } from "../review-commitment.ts";
import {
  isRecord,
  readData,
  reviewProjectionSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import { digestSigningEvent } from "../signing-events.ts";
import { readVerifiedSigningJournal } from "../signing-journal-snapshot.ts";
import type {
  DocumentAuthority,
  DocumentAuthorization,
  DocumentSelector,
} from "./document-contracts.ts";
import { readNoticeReview } from "./notice-review.ts";

export function requireDocument(condition: unknown): asserts condition {
  if (!condition) throw new Error("Guest document unavailable.");
}

export function persistentDocumentAuthority(authority: DocumentAuthority) {
  const { locked, access, ...scope } = authority;
  return {
    ...scope,
    locked: { state: locked.state, durable: locked.durable },
    access: { scope: access.scope, expiresAt: access.expiresAt },
  };
}

export function checkDocumentClock(
  authority: DocumentAuthority,
  selector: DocumentSelector,
  earliest: number,
  now: number,
) {
  const { locked, access } = authority;
  const { slot, session, authorityExpiresAt } = locked.state;
  const deadline = Math.min(
    selector.workloadExpiresAt,
    selector.requestExpiresAt,
    authorityExpiresAt,
    session.expiresAt,
  );
  requireDocument(
    locked.checkedAt >= earliest &&
      Date.parse(access.checkedAt) >= locked.checkedAt &&
      Date.parse(access.checkedAt) <= now &&
      now < deadline &&
      now < Date.parse(access.expiresAt) &&
      slot.operationId !== selector.operationId &&
      slot.anchor.flowId === selector.flowId &&
      slot.anchor.keyGeneration === selector.proofKeyGeneration &&
      session.keyVersion === selector.credentialKeyVersion &&
      session.id === selector.sessionId &&
      authorityExpiresAt <= selector.workloadExpiresAt &&
      access.scope.companyId === selector.companyId &&
      access.scope.purpose === selector.purpose &&
      same(slot.source.challenge.scope, access.scope),
  );
  return deadline;
}

export function checkDocumentAuthorization(
  input: DocumentAuthorization,
  selector: DocumentSelector,
  loginRole: string,
) {
  const { authority, disclosure, review } = input;
  const { access, locked, receipt, selection, journal } = authority;
  const checked = readNoticeReview(review, locked, access.checkedAt, {
    ...authority.review,
    journal: { count: journal.count, head: journal.head },
  });
  requireDocument(
    checked &&
      isRecord(review.review) &&
      same(access, checked.current.access) &&
      same(journal, {
        companyId: checked.reviewed.companyId,
        envelopeId: checked.reviewed.envelopeId,
        ...checked.journal,
      }) &&
      checked.stage === authority.stageResult,
  );
  const { reviewed } = checked;
  const verified = readVerifiedReviewProjection(
    review.review,
    review.storedReview,
  );
  requireDocument(verified.success);
  const { assignment, link } = verified.projection;
  const assigned = assignment.assignments.find(
    (row) => row.assignmentId === reviewed.assignmentId,
  );
  const grant = reviewed.documents[selector.selection.ordinal - 1];
  const document =
    grant &&
    assignment.documents.find(
      (row) =>
        row.documentId === grant.documentId &&
        row.documentVersionId === grant.documentVersionId,
    );
  const { slot, session, authorityExpiresAt } = locked.state;
  requireDocument(
    assigned &&
      grant &&
      document &&
      assigned.role === (selector.purpose === "sign" ? "signer" : "viewer") &&
      same(authority.recipient, {
        assignmentId: assigned.assignmentId,
        principalId: assigned.principalId,
        contactVersionId: assigned.contactVersionId,
        role: assigned.role,
        verificationOperationId: slot.operationId,
      }) &&
      same(
        authority.link,
        link.kind === "none"
          ? { kind: "none" }
          : {
              kind: "governance-consent",
              approvalRevisionId: link.binding.approvalRevisionId,
            },
      ) &&
      (selector.selection.command === "preview" ||
        grant.access === "preview-and-download"),
  );

  // T79 already checked frame digests, format, bounds and slot identity.
  // Keep only its measured, ordered metadata outside the verification call.
  const rows = reviewProjectionSchema.shape.artifacts.parse(
    snapshot(readData(review.review, "artifacts")),
  );
  const source = reviewed.mode === "sealed" ? "document" : "input-pdf";
  const artifacts = assignment.documents.flatMap((doc) =>
    ([source, "normalized-pdf"] as const).map((artifactPurpose) => {
      const row = rows.find(
        (entry) =>
          entry.documentSlot === doc.documentSlot &&
          entry.artifactPurpose === artifactPurpose,
      );
      requireDocument(row);
      return {
        documentSlot: row.documentSlot,
        documentId: row.documentId,
        documentVersionId: row.documentVersionId,
        pageCount: doc.pageCount,
        artifactPurpose,
        resourceId: row.resourceId,
        ciphertextVersionId: row.ciphertextVersionId,
        frameBytes: row.frame.byteLength,
        frameSha256: Buffer.from(row.frameSha256).toString("hex"),
        keyVersion: row.keyVersion,
        sealedUploadId: row.sealedUploadId,
      };
    }),
  );
  const rendition = artifacts.find(
    (entry) =>
      entry.documentSlot === document.documentSlot &&
      entry.artifactPurpose === "normalized-pdf",
  );
  requireDocument(rendition);
  requireDocument(
    same(selection, {
      ...selector.selection,
      document: { ...grant, slot: document.documentSlot },
      rendition: {
        artifactPurpose: "normalized-pdf",
        resourceId: rendition.resourceId,
        ciphertextVersionId: rendition.ciphertextVersionId,
        frameSha256: rendition.frameSha256,
        keyVersion: rendition.keyVersion,
      },
    }),
  );

  // Verify the independently read T224 audit against the authenticated chain
  // and the live T233 projection. Its delivery deadline is historical.
  const chain = readVerifiedSigningJournal(review.checkpoint, review.events);
  const disclosureCount = disclosure.journal.count;
  const prefix = chain?.events[disclosureCount - 1];
  const recordedAt = Date.parse(disclosure.recordedAt);
  requireDocument(
    chain &&
      prefix &&
      digestSigningEvent(prefix) === disclosure.journal.head &&
      Date.parse(prefix.occurredAt) <= recordedAt &&
      same(receipt, {
        operationId: disclosure.operationId,
        verifiers: disclosure.verifiers,
      }) &&
      disclosure.operationId !== slot.operationId &&
      disclosure.operationId !== selector.operationId &&
      disclosure.companyId === reviewed.companyId &&
      disclosure.envelopeId === reviewed.envelopeId &&
      disclosure.reviewRevisionId === reviewed.reviewRevisionId &&
      disclosure.reviewRevisionNumber === reviewed.reviewRevisionNumber &&
      disclosure.assignmentId === reviewed.assignmentId &&
      disclosure.purpose === reviewed.purpose &&
      disclosure.mode === reviewed.mode &&
      disclosure.commitment === reviewed.commitment &&
      disclosure.expiresAt === reviewed.expiresAt &&
      same(disclosure.policies, reviewed.policies) &&
      disclosure.transaction.loginRole === loginRole &&
      disclosure.servicePrincipalId === selector.servicePrincipalId &&
      disclosure.flowId === selector.flowId &&
      disclosure.sessionId === selector.sessionId &&
      disclosure.authorityExpiresAt === authorityExpiresAt &&
      disclosure.sessionExpiresAt === session.expiresAt &&
      disclosure.checkedAt <= disclosure.recordedAt &&
      disclosure.recordedAt <= access.checkedAt &&
      recordedAt <
        Math.min(
          disclosure.responseExpiresAt,
          disclosure.workloadExpiresAt,
          authorityExpiresAt,
          session.expiresAt,
        ),
  );
  return { current: checked.current, artifacts, rendition, chain, assignment };
}
