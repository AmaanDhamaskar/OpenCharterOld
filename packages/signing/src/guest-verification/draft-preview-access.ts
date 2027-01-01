// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { z } from "zod";
import { closed } from "../guest-browser/contracts.ts";
import type { DraftContext } from "../guest-proofs/draft-context.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  isRecord,
  projectionSchema,
  readData,
  snapshot,
} from "../review-commitment-projections.ts";
import {
  preparationAudit,
  preparedDocument,
  releaseAudit,
} from "./document-contracts.ts";
import type { DraftReadSelector } from "./field-plan-contracts.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";

const preparation = closed({
  ...preparationAudit.out.pick({
    selector: true,
    transaction: true,
    recipient: true,
    stageResult: true,
    commitment: true,
    reviewRevisionId: true,
    reviewRevisionNumber: true,
    envelopeId: true,
    mode: true,
    disclosureOperationId: true,
    reviewExpiresAt: true,
    preparedAt: true,
  }).shape,
  result: closed(preparedDocument.out.omit({ artifacts: true }).shape),
});

const committedPreviews = z
  .array(
    closed({
      preparation,
      release: closed(releaseAudit.out.omit({ checkedAt: true }).shape),
    }),
  )
  .min(1)
  .max(pdfProcessingLimits.documents);

/** Check the committed T241 guest transfers for the assigned documents. */
export function readAssignedPreviewAccess(
  input: unknown,
  context: DraftContext,
  scope: DraftReadSelector,
) {
  const evidence = committedPreviews.parse(input);
  const { consent, disclosure, documents, events, journal, reviewInput } =
    context;
  requireFieldPlan(
    evidence.length === documents.length && isRecord(reviewInput),
  );
  const artifacts = projectionSchema.shape.artifacts.parse(
    snapshot(readData(reviewInput, "artifacts")),
  );
  const used = new Set<string>();

  for (const [index, entry] of evidence.entries()) {
    const { preparation: prepared, release } = entry;
    const { selector, transaction, recipient, result } = prepared;
    const { document, rendition, ordinal, command } = result.selection;
    const assigned = documents[index];
    const grant = consent.assignedDocuments[index];
    const artifact = artifacts.find(
      ({ documentSlot, artifactPurpose }) =>
        documentSlot === assigned.documentSlot &&
        artifactPurpose === "normalized-pdf",
    );
    requireFieldPlan(
      selector.companyId === scope.companyId &&
        selector.flowId === scope.flowId &&
        selector.sessionId === scope.sessionId &&
        selector.servicePrincipalId === scope.servicePrincipalId &&
        selector.origin === scope.origin &&
        selector.proofKeyGeneration === scope.proofKeyGeneration &&
        selector.credentialKeyVersion === scope.credentialKeyVersion &&
        selector.purpose === "sign" &&
        selector.selection.command === "preview" &&
        selector.selection.ordinal === ordinal &&
        command === "preview" &&
        ordinal === index + 1 &&
        transaction.loginRole === consent.transaction.loginRole &&
        recipient.role === "signer" &&
        recipient.assignmentId === consent.assignmentId &&
        recipient.principalId === consent.signerPrincipalId &&
        recipient.contactVersionId === consent.contactVersionId &&
        recipient.verificationOperationId === consent.verificationOperationId &&
        prepared.stageResult === "individual-signing" &&
        prepared.mode === "standard" &&
        prepared.envelopeId === consent.envelopeId &&
        prepared.reviewRevisionId === consent.reviewRevisionId &&
        prepared.reviewRevisionNumber === consent.reviewRevisionNumber &&
        prepared.commitment === consent.reviewCommitment &&
        prepared.reviewExpiresAt === consent.reviewExpiresAt &&
        prepared.disclosureOperationId === disclosure.operationId &&
        document.slot === assigned.documentSlot &&
        document.documentId === grant.documentId &&
        document.documentVersionId === grant.documentVersionId &&
        document.access === grant.access &&
        artifact &&
        rendition.resourceId === artifact.resourceId &&
        rendition.ciphertextVersionId === artifact.ciphertextVersionId &&
        rendition.frameSha256 ===
          Buffer.from(artifact.frameSha256).toString("hex") &&
        rendition.keyVersion === artifact.keyVersion,
    );

    const before = result.journal;
    const after = release.journal;
    const beforeRow = readData(events, String(before.count - 1));
    const afterRow = readData(events, String(after.count - 1));
    const event = isRecord(afterRow) ? readData(afterRow, "event") : undefined;
    const acceptedAt = Date.parse(release.acceptedAt);
    requireFieldPlan(
      result.operationId === selector.operationId &&
        release.operationId === selector.operationId &&
        release.preparationId === result.preparationId &&
        release.releaseId !== result.preparationId &&
        release.releaseId !== result.operationId &&
        release.companyId === consent.companyId &&
        release.envelopeId === consent.envelopeId &&
        release.transactionId !== transaction.xid &&
        release.transactionId !== disclosure.transaction.xid &&
        release.output.kind === "rendered-preview" &&
        !used.has(release.releaseId) &&
        Date.parse(disclosure.recordedAt) <= Date.parse(prepared.preparedAt) &&
        Date.parse(prepared.preparedAt) <= acceptedAt &&
        acceptedAt <
          Math.min(
            result.deadline,
            selector.requestExpiresAt,
            selector.workloadExpiresAt,
            context.locked.state.session.expiresAt,
          ) &&
        before.companyId === consent.companyId &&
        before.envelopeId === consent.envelopeId &&
        before.count >= disclosure.journal.count &&
        after.companyId === before.companyId &&
        after.envelopeId === before.envelopeId &&
        after.count === before.count + 1 &&
        after.count <= journal.count &&
        isRecord(beforeRow) &&
        readData(beforeRow, "digest") === before.head &&
        isRecord(afterRow) &&
        readData(afterRow, "digest") === after.head &&
        isRecord(event) &&
        readData(event, "type") === "viewed" &&
        readData(event, "principalKind") === "recipient" &&
        readData(event, "principalId") === consent.assignmentId &&
        readData(event, "reviewRevisionId") === consent.reviewRevisionId &&
        readData(event, "sourceCommitment") === consent.reviewCommitment &&
        readData(event, "previousDigest") === before.head &&
        readData(event, "evidenceId") === release.releaseId,
    );
    const occurredAt = readData(event, "occurredAt");
    requireFieldPlan(
      typeof occurredAt === "string" &&
        acceptedAt <= Date.parse(occurredAt) &&
        Date.parse(occurredAt) <= context.checkedAt,
    );
    used.add(release.releaseId);
  }
  return evidence;
}
