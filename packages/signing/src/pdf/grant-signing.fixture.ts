// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import type { grantJournalFixture } from "../grant-recipient-journal-progress.fixture.ts";
import {
  defaultOcfIds,
  grantFixture,
  type Kind,
} from "../review-grant-link.fixture.ts";
import type { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";

type Journal = ReturnType<typeof grantJournalFixture>;
type Signature = ReturnType<Journal["sign"]>["signature"];
type Fixture = Awaited<ReturnType<typeof standardDrawingFixture>>;
type StandardReviewInput = Fixture["input"]["reviewInput"];

export function protectGrantDraft(
  signature: Signature,
  draft: unknown,
  keyVersion: number,
  key: Uint8Array,
) {
  const { companyId, envelopeId, reviewRevisionId, evidenceId, ...signer } =
    signature;
  const plaintext = Buffer.from(JSON.stringify(draft), "utf8");
  try {
    return {
      companyId,
      envelopeId,
      assignmentId: signer.assignmentId,
      receiptId: signer.receiptId,
      evidenceId,
      keyVersion,
      wrappedFields: sealEnvelopePayload(
        key,
        {
          companyId,
          envelopeId,
          reviewRevisionId,
          resourceId: evidenceId,
          keyVersion,
          mode: "standard",
          purpose: "entered-fields",
        },
        plaintext,
      ),
    };
  } finally {
    plaintext.fill(0);
  }
}

export function reviewWithGrantOrigin(
  base: StandardReviewInput,
  kind: Kind,
  ocfIds = defaultOcfIds,
) {
  const {
    input: { link, linkInventory },
    selectedOrigin,
  } = grantFixture(kind, "parallel", 2, true);
  const { context, assignments, documents } = base.assignment;
  const sources = documents.map(({ documentId, documentVersionId }) => ({
    documentId,
    documentVersionId,
  }));
  const origin = {
    ...selectedOrigin,
    binding: {
      ...selectedOrigin.binding,
      ...ocfIds,
      scope: context,
      sources: { instrument: sources[0], corporateConsent: sources[1] },
    },
  };
  const { selected, authoritative } = link.coverage;
  const { issuerId, stakeholderId } = ocfIds;
  const parties = selected.parties.map((party, index) => ({
    ...party,
    partyId: party.role === "holder" ? stakeholderId : issuerId,
    assignmentId: assignments[index].assignmentId,
    deliveryContactVersionId: assignments[index].contactVersionId,
  }));
  const linked = {
    ...base,
    linkInventory: {
      ...base.linkInventory,
      links: [linkInventory.links[0]],
    },
    link: {
      ...origin,
      coverage: {
        selected: {
          ...selected,
          ...context,
          issuerId,
          stakeholderId,
          sources: selected.sources.map((source, index) => ({
            ...source,
            ...sources[index],
          })),
          parties,
        },
        authoritative: {
          ...authoritative,
          ...context,
          issuerId,
          stakeholderId,
          sources: authoritative.sources.map((source, index) => ({
            ...source,
            ...sources[index],
            companyId: context.companyId,
          })),
          parties: authoritative.parties.map((party, index) => ({
            ...party,
            ...parties[index],
            companyId: context.companyId,
            principalId: assignments[index].principalId,
            instrument: sources[0],
          })),
        },
      },
    },
  };
  return { linked, origin };
}
