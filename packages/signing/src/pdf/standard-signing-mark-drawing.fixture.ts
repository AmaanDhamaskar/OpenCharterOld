// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { computeConsentCommitment } from "../consent-commitment.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import {
  digest,
  fixture as commitmentFixture,
  linkedFixture,
} from "../review-commitment.fixture.ts";
import { computeReviewCommitment } from "../review-commitment.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { openStandardReviewRenditionSet } from "./review-rendition-set.ts";
import { readReviewRenditionSlot } from "./review-rendition.ts";
import { freezeDrawingReview } from "./signing-mark-drawing.fixture.ts";
import {
  clearanceBudget,
  drawingDraft,
  fixture as normalizedFixture,
  id,
  raster,
  whiteRender,
} from "./signing-mark-preview.fixture.ts";

type NormalizedFixture = Awaited<ReturnType<typeof normalizedFixture>>;
type Review = NormalizedFixture["review"];

const fixtureKey = new Uint8Array(32).fill(42);
const mode = "standard";
const keyVersion = 9;
const reviewRevisionNumber = 4;
const purpose = "signing";

function encrypt(
  key: Uint8Array,
  scope: NormalizedFixture["reviewScope"],
  resourceId: string,
  purpose: "input-pdf" | "normalized-pdf",
  bytes: Uint8Array,
) {
  const payload = sealEnvelopePayload(
    key,
    { ...scope, resourceId, purpose, mode, keyVersion },
    bytes,
  );
  return encodeStandardPdfFrame(
    payload,
    purpose,
    pdfProcessingLimits.bytesPerSet,
  ).frame;
}

function projectGrants<T extends object>(review: Review, context: T) {
  return review.grants.map(({ recipientId, ...grant }) => ({
    ...context,
    assignmentId: recipientId,
    ...grant,
  }));
}

async function prepareReviewInput(
  request: NormalizedFixture,
  governanceLinked: boolean,
  key: Uint8Array,
  recordIdentity?: (index: number) => string,
) {
  const { review, reviewScope, normalized } = request;
  const { plan } = review;
  const identity = { ...reviewScope, mode, reviewRevisionNumber } as const;
  const context = { ...identity, purpose } as const;
  const template = commitmentFixture();
  const originals = inspectorControlSet({ mode: "sealed" }).bytes;
  const documents = normalized.documents.map((document, index) => ({
    ...context,
    documentSlot: index + 1,
    documentId: document.documentId,
    documentVersionId: document.documentVersionId,
    pageCount: document.pageCount,
  }));
  const artifactPairs = await Promise.all(
    documents.map(async (document, index) => {
      const original = Uint8Array.from(originals[index]);
      const rendition = new Uint8Array(
        await normalized.documents[index].pdf.arrayBuffer(),
      );
      return (["input-pdf", "normalized-pdf"] as const).map(
        (artifactPurpose, kind) => {
          const resourceId = id(200 + 2 * index + kind);
          const bytes = kind === 0 ? original : rendition;
          const frame = encrypt(
            key,
            reviewScope,
            resourceId,
            artifactPurpose,
            bytes,
          );
          return {
            ...context,
            documentId: document.documentId,
            documentVersionId: document.documentVersionId,
            documentSlot: document.documentSlot,
            artifactPurpose,
            resourceId,
            ciphertextVersionId: id(220 + 2 * index + kind),
            sealedUploadId: null,
            keyVersion,
            frame,
            frameSha256: digest(frame),
          };
        },
      );
    }),
  );
  const assignments = plan.recipients.map(
    ({ id: assignmentId, role }, index) => ({
      ...template.assignment.assignments[index],
      ...context,
      assignmentId,
      role,
      routing: plan.routing.kind,
      serialSlot:
        plan.routing.kind === "serial"
          ? plan.routing.recipientIds.indexOf(assignmentId) + 1
          : null,
    }),
  );
  const fields = plan.fields.map((field, index) => {
    const document = documents.find(
      ({ documentId }) => documentId === field.documentId,
    );
    assert(document);
    return {
      ...identity,
      fieldId: field.id,
      fieldSlot: index + 1,
      assignmentId: field.recipientId,
      documentId: field.documentId,
      documentVersionId: document.documentVersionId,
      recipientRole: "signer",
      kind: field.kind,
      pageCount: document.pageCount,
      pageNumber: field.page,
      ...field.rect,
    };
  });
  const governance = governanceLinked
    ? linkedFixture(mode, recordIdentity).link
    : undefined;
  if (governance) {
    const approvalIdentity = { companyId: identity.companyId };
    const { approvalRevisionId } = governance.binding;
    governance.binding = {
      ...governance.binding,
      ...context,
      directors: governance.binding.directors.map((director, index) => ({
        ...director,
        assignmentId: assignments[index].assignmentId,
        deliveryContactVersionId: assignments[index].contactVersionId,
      })),
    };
    governance.contacts = governance.contacts.map((contact) => ({
      ...contact,
      ...approvalIdentity,
    }));
    governance.requirements = {
      ...governance.requirements,
      ...approvalIdentity,
    };
    const sources = documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      sourceMode: "standard" as const,
    }));
    const commitment = computeConsentCommitment({
      ...governance.requirements,
      sources,
    });
    assert(commitment.success);
    governance.approval = {
      ...governance.approval,
      ...approvalIdentity,
      contentCommitment: commitment.commitment,
    };
    governance.sources = sources.map((source) => ({
      ...source,
      ...approvalIdentity,
      approvalRevisionId,
    }));
  }
  const reviewInput = {
    ...template,
    link: governance
      ? { ...governance, kind: "governance-consent" as const }
      : { kind: "none" as const },
    envelope: {
      ...template.envelope,
      companyId: reviewScope.companyId,
      envelopeId: reviewScope.envelopeId,
      mode,
      keyVersion,
      purpose,
    },
    review: { ...identity, sealedKeyParameters: null },
    terms: {
      ...template.terms,
      ...context,
      consentApprovalRevisionId: governance?.binding.approvalRevisionId ?? null,
    },
    linkInventory: {
      ...context,
      links: governance
        ? [
            {
              kind: "governance-consent" as const,
              originId: governance.binding.approvalRevisionId,
            },
          ]
        : [],
    },
    retentionPolicy: {
      companyId: reviewScope.companyId,
      mode,
      purpose,
      version: 3,
      retentionDays: 30,
    },
    artifacts: artifactPairs.flat(),
    assignment: {
      context,
      review,
      assignments,
      documents,
      grants: projectGrants(review, identity),
      fields,
    },
  };
  const renditions = artifactPairs.map(([, rendition]) => rendition);
  const slots = renditions.map(({ frame, frameSha256, ...artifact }, index) =>
    readReviewRenditionSlot({
      ...artifact,
      sealedKeyParameters: null,
      pageCount: documents[index].pageCount,
      frameByteLength: frame.byteLength,
      frameSha256: frameSha256.toString("hex"),
    }),
  );
  return {
    identity,
    reviewInput,
    slots,
    frames: renditions.map(({ frame }) => frame),
  };
}

export async function standardDrawingFixture({
  routing = "parallel",
  reverse = false,
  differentFrame = false,
  blankSecondPage = false,
  signSecondDocument = false,
  openRaster = raster,
  expiresAt,
  governanceLinked = false,
  journalWithSend = false,
  companyId,
  guestPreviews = false,
  envelopeKey: key = fixtureKey,
  recordIdentity,
}: Readonly<{
  routing?: "serial" | "parallel";
  reverse?: boolean;
  differentFrame?: boolean;
  blankSecondPage?: boolean;
  signSecondDocument?: boolean;
  openRaster?: typeof raster;
  expiresAt?: string;
  governanceLinked?: boolean;
  journalWithSend?: boolean;
  companyId?: string;
  guestPreviews?: boolean;
  envelopeKey?: Uint8Array;
  recordIdentity?: (index: number) => string;
}> = {}) {
  const cancellation = createPdfDrawingCancellation();
  const { signal } = cancellation;
  const request = await normalizedFixture(
    "serial",
    (fields) => {
      if (signSecondDocument) {
        const consent = fields.find(({ id: fieldId }) => fieldId === id(32));
        assert(consent);
        consent.kind = "signature";
      }
      if (blankSecondPage) {
        for (let index = fields.length - 1; index >= 0; index--) {
          if (fields[index].page === 2) fields.splice(index, 1);
        }
      }
    },
    signal,
    openRaster,
    (review) => {
      const { plan } = review;
      assert(plan.routing.kind === "serial");
      if (reverse) plan.routing.recipientIds.reverse();
      if (routing === "parallel") plan.routing = { kind: "parallel" };
      if (guestPreviews) {
        review.grants = plan.recipients.flatMap(({ id: recipientId }) =>
          review.reviewedDocuments.map(
            ({ documentId, documentVersionId }, index) => ({
              recipientId,
              documentId,
              documentVersionId,
              access: index === 0 ? "preview-only" : "preview-and-download",
            }),
          ),
        );
      }
      freezeDrawingReview(review);
    },
    companyId,
    recordIdentity,
  );
  const { review, normalized: fresh } = request;
  const { identity, reviewInput, slots, frames } = await prepareReviewInput(
    request,
    governanceLinked,
    key,
    recordIdentity,
  );
  if (expiresAt) reviewInput.terms.expiresAt = expiresAt;
  if (differentFrame) {
    frames[0] = encrypt(
      key,
      request.reviewScope,
      slots[0].resourceId,
      "normalized-pdf",
      new Uint8Array(await fresh.documents[0].pdf.arrayBuffer()),
    );
    slots[0] = readReviewRenditionSlot({
      ...slots[0],
      frameSha256: digest(frames[0]).toString("hex"),
    });
  }
  function reopen(
    signal: AbortSignal,
    openSet = openStandardReviewRenditionSet,
  ) {
    return openSet(
      {
        review,
        verifiedAssignment: {
          context: reviewInput.assignment.context,
          grantReview: review,
        },
        expectedSlots: slots,
        signal,
      },
      async ({ documentSlot }, open) =>
        open({ ...slots[documentSlot - 1] }, frames[documentSlot - 1], key),
    );
  }
  const normalized = await reopen(signal);
  const other = { ...request.assignment, recipientId: request.other };
  function otherDraft(value: string) {
    return drawingDraft(request, other, {
      ...other,
      entries: [{ fieldId: id(31), kind: "signature", value }],
    });
  }

  const drafts = [
    drawingDraft(request, request.assignment, {
      ...request.draft,
      entries: request.draft.entries
        .filter(({ fieldId }) =>
          review.plan.fields.some(({ id }) => id === fieldId),
        )
        .map((entry) =>
          signSecondDocument && entry.fieldId === id(32)
            ? { ...entry, kind: "signature", value: "B" }
            : entry,
        ),
    }),
    otherDraft("B"),
  ];
  const order =
    review.plan.routing.kind === "serial"
      ? review.plan.routing.recipientIds
      : drafts.map(({ recipientId }) => recipientId);
  if (routing === "parallel" && reverse) order.reverse();

  function bindReview(input: typeof reviewInput, submittedDrafts = drafts) {
    const commitment = computeReviewCommitment(input);
    assert(commitment.success);
    const storedReview = Object.freeze({
      ...identity,
      reviewCommitment: commitment.commitment,
    });
    const reviewCommitment = Buffer.from(commitment.commitment).toString("hex");
    const signatures = order.map((assignmentId, index) => {
      const signer = input.assignment.assignments.find(
        (row) => row.assignmentId === assignmentId,
      );
      assert(signer);
      const scope = {
        ...input.assignment.context,
        assignmentId,
        signerPrincipalId: signer.principalId,
        contactVersionId: signer.contactVersionId,
        reviewCommitment,
      };
      const consent = Object.freeze({
        ...scope,
        type: "consented",
        consentVersion: 1,
        receiptId: id(300 + index),
        evidenceId: id(310 + index),
        sequence:
          journalWithSend && routing === "parallel"
            ? index + 2
            : 2 * index + 1 + Number(journalWithSend),
      });
      const signature = Object.freeze({
        ...scope,
        type: "signed",
        receiptId: id(320 + index),
        evidenceId: id(330 + index),
        sequence:
          journalWithSend && routing === "parallel"
            ? index + 4
            : 2 * index + 2 + Number(journalWithSend),
        consentReceiptId: consent.receiptId,
        consentEvidenceId: consent.evidenceId,
      });
      return Object.freeze({ consent, signature });
    });
    const history = Object.freeze({
      journalCount: 4 + Number(journalWithSend),
      signatures: Object.freeze(signatures),
    });
    const submissions = Object.freeze(
      submittedDrafts.map((draft) => {
        const fact = signatures.find(
          ({ signature }) => signature.assignmentId === draft.recipientId,
        );
        assert(fact);
        return Object.freeze({
          signature: Object.freeze({ ...fact.signature }),
          draft,
          fields: Object.freeze(
            sealEnvelopePayload(
              key,
              {
                ...request.reviewScope,
                mode,
                keyVersion,
                purpose: "entered-fields",
                resourceId: fact.signature.evidenceId,
              },
              Buffer.from(JSON.stringify(draft), "utf8"),
            ),
          ),
        });
      }),
    );
    return Object.freeze({
      normalized,
      review,
      signal,
      reviewInput: input,
      storedReview,
      history,
      submissions,
      envelopeKey: key,
    });
  }

  function changedGrant() {
    const grants = review.grants.map((row, index) => ({
      ...row,
      access: index === 0 ? ("preview-only" as const) : row.access,
    }));
    const changed = { ...review, grants };
    return bindReview({
      ...reviewInput,
      assignment: {
        ...reviewInput.assignment,
        review: changed,
        grants: projectGrants(changed, identity),
      },
    });
  }

  async function openIndependent(
    signal: AbortSignal,
    secondDirectorValue?: string,
    openSet = openStandardReviewRenditionSet,
  ) {
    const submittedDrafts =
      secondDirectorValue === undefined
        ? drafts
        : [drafts[0], otherDraft(secondDirectorValue)];
    return Object.freeze({
      ...bindReview(reviewInput, submittedDrafts),
      normalized: await reopen(signal, openSet),
      signal,
    });
  }

  return {
    input: bindReview(reviewInput),
    cancellation,
    keyVersion,
    fresh,
    sourceSet: request.sourceSet,
    changedGrant,
    loadPreviewSlot(documentSlot: number) {
      return {
        slot: slots[documentSlot - 1],
        frame: frames[documentSlot - 1],
        key,
      };
    },
    openIndependent,
    async independent(secondDirectorValue?: string) {
      const owner = createPdfDrawingCancellation();
      return {
        owner,
        input: await openIndependent(owner.signal, secondDirectorValue),
      };
    },
    clearance: {
      budget: clearanceBudget,
      render: async (request: Parameters<typeof whiteRender>[0]) =>
        whiteRender(request),
    },
  };
}
