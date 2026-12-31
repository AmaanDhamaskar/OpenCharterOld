// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { hexDigest, positive } from "../guest-verification/notice-contracts.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  isRecord,
  projectionSchema,
  readData,
  snapshot,
} from "../review-commitment-projections.ts";
import { closed, flowId, id, time } from "./contracts.ts";
import type { DraftContext } from "./draft-context.ts";

const slot = closed({
  documentSlot: positive.max(pdfProcessingLimits.documents),
  documentId: id,
  documentVersionId: id,
  resourceId: id,
  ciphertextVersionId: id,
  releaseIds: z.array(id).length(2),
  pageDigests: z
    .array(hexDigest)
    .min(1)
    .max(pdfProcessingLimits.pagesPerDocument),
});
const checkedDraft = closed({
  version: flowId,
  sessionId: id,
  assignmentId: id,
  reviewRevisionId: id,
  reviewCommitment: hexDigest,
  expiresAt: time,
  journal: closed({ count: positive, head: hexDigest }),
  values: z
    .array(z.union([z.string().max(1_024), z.boolean()]))
    .min(1)
    .max(envelopePlanLimits.fields),
  slots: z.array(slot).min(1).max(pdfProcessingLimits.documents),
});

/** Read only independently authorized, currently checked T238 scope. */
export function readDraftPreview(context: DraftContext, now: number) {
  const checked = checkedDraft.parse(context.checkedDraft);
  const { documents, consent, reviewInput, journal, events } = context;
  if (
    checked.sessionId !== consent.sessionId ||
    checked.assignmentId !== consent.assignmentId ||
    checked.reviewRevisionId !== consent.reviewRevisionId ||
    checked.reviewCommitment !== consent.reviewCommitment ||
    checked.expiresAt <= now ||
    checked.expiresAt > context.deadline ||
    checked.journal.count < consent.eventSequence ||
    checked.journal.count > journal.count ||
    checked.slots.length !== documents.length ||
    !isRecord(reviewInput)
  ) {
    return undefined;
  }
  const prefix = readData(events, String(checked.journal.count - 1));
  if (
    !isRecord(prefix) ||
    readData(prefix, "digest") !== checked.journal.head
  ) {
    return undefined;
  }

  const artifacts = projectionSchema.shape.artifacts.parse(
    snapshot(readData(reviewInput, "artifacts")),
  );
  const releases = new Set<string>();
  for (const [index, document] of documents.entries()) {
    const scope = checked.slots[index];
    const rendition = artifacts.find(
      ({ artifactPurpose, documentSlot }) =>
        artifactPurpose === "normalized-pdf" &&
        documentSlot === document.documentSlot,
    );
    if (
      scope.documentSlot !== document.documentSlot ||
      scope.documentId !== document.documentId ||
      scope.documentVersionId !== document.documentVersionId ||
      !rendition ||
      scope.resourceId !== rendition.resourceId ||
      scope.ciphertextVersionId !== rendition.ciphertextVersionId ||
      scope.pageDigests.length !== document.pageCount
    ) {
      return undefined;
    }
    for (const release of scope.releaseIds) {
      if (releases.has(release)) return undefined;
      releases.add(release);
    }
  }

  const draft = context.readValues(checked.values);
  if (draft) {
    return {
      version: checked.version,
      expiresAt: checked.expiresAt,
      draft,
      binding: [
        checked.version,
        checked.expiresAt,
        checked.journal,
        checked.slots,
        draft.entries.map(({ fieldId, kind, value }) => [fieldId, kind, value]),
      ],
    };
  }
}
