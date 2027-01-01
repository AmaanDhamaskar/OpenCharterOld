// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  authority,
  expiry,
  fixture,
  id,
  instant,
  type Fixture,
} from "./review-commitment.fixture.ts";

const issuerId = "LUMEN.Issuer";
const stakeholderId = "LUMEN.Holder";
export const defaultOcfIds = {
  transactionId: "LUMEN.Transaction",
  securityId: "LUMEN.Security",
  issuerId,
  stakeholderId,
};
export const packetSha256 = "a1".repeat(32);
export const nativeSourceSha256 = "b2".repeat(32);
export const revision = "9007199254740993";
export const kinds = ["posted-equity-grant", "pending-equity-grant"] as const;
export type Kind = (typeof kinds)[number];
export type Routing = "parallel" | "serial";

export function setRouting(
  assignment: Fixture["assignment"],
  recipientIds: string[],
) {
  assignment.review.plan.routing = { kind: "serial", recipientIds };
  for (const row of assignment.assignments) {
    row.routing = "serial";
    row.serialSlot = recipientIds.indexOf(row.assignmentId) + 1;
  }
}

export function grantFixture(
  kind: Kind,
  routing: Routing = "parallel",
  recipientCount = 2,
  includeConsent = kind === "pending-equity-grant",
) {
  const posted = kind === "posted-equity-grant";
  const base = fixture(
    "standard",
    "signing",
    includeConsent ? 2 : 1,
    recipientCount,
  );
  const { assignment } = base;
  const firstField = assignment.fields[0];
  for (const [index, field] of assignment.fields.entries()) {
    const planField = assignment.review.plan.fields[index];
    const x = 100 * (index % 32);
    const y = 100 * Math.floor(index / 32);
    Object.assign(field, {
      documentId: firstField.documentId,
      documentVersionId: firstField.documentVersionId,
      pageCount: firstField.pageCount,
      x,
      y,
    });
    planField.documentId = firstField.documentId;
    Object.assign(planField.rect, { x, y });
  }
  if (routing === "serial") {
    setRouting(
      assignment,
      assignment.assignments.map(({ assignmentId }) => assignmentId).reverse(),
    );
  }

  const sources = {
    instrument: { documentId: id(40), documentVersionId: id(50) },
    corporateConsent: {
      documentId: id(includeConsent ? 41 : 140),
      documentVersionId: id(includeConsent ? 51 : 141),
    },
  };
  const common = {
    scope: { ...assignment.context },
    ledgerRevision: revision,
    cutoff: instant,
    sourceReviewer: authority(130),
    ...defaultOcfIds,
    stakeholderRowId: id(142),
    sources,
  };
  const selectedOrigin = posted
    ? {
        kind,
        binding: {
          ...common,
          issuanceRowId: id(143),
          postingId: id(144),
          packet: {
            schemaVersion: 1,
            action: "request_grant_signature",
            sha256: packetSha256,
          },
        },
      }
    : {
        kind,
        binding: {
          ...common,
          grantId: id(145),
          grantRevisionId: id(146),
          grantRevisionNumber: 7,
          nativeSourceSha256,
        },
      };
  base.linkInventory.links.push({ kind, originId: id(posted ? 143 : 146) });
  const parties = assignment.assignments.map((row, index) => ({
    role: index === 0 ? "holder" : "issuer",
    partyId: index === 0 ? stakeholderId : issuerId,
    personId: id(200 + index),
    organizationId: index === 0 ? null : id(211),
    authority: {
      kind: index === 0 ? "self" : "appointment",
      recordId: index === 0 ? null : id(220 + index),
      version: index === 0 ? null : instant,
      evidenceDocumentId: index === 0 ? null : id(230 + index),
      evidenceVersionId: index === 0 ? null : id(240 + index),
    },
    contactRecordId: id(250 + index),
    contactRevisionId: id(260 + index),
    contactEvidenceVersionId: id(270 + index),
    assignmentId: row.assignmentId,
    deliveryContactVersionId: row.contactVersionId,
    requiresInstrumentSignature: true,
  }));
  const coverageScope = {
    ...common.scope,
    cutoff: instant,
    issuerId,
    stakeholderId,
  };
  const references = [
    { kind: "instrument", ...sources.instrument },
    { kind: "corporate-consent", ...sources.corporateConsent },
  ];
  const link = {
    ...structuredClone(selectedOrigin),
    coverage: {
      selected: {
        ...coverageScope,
        sources: references.map((row, index) => ({
          ...row,
          documentSlot: !includeConsent && index === 1 ? null : index + 1,
        })),
        parties: structuredClone(parties),
      },
      authoritative: {
        ...coverageScope,
        sources: references.map((row) => ({
          ...row,
          companyId: common.scope.companyId,
          privileged: false,
        })),
        parties: parties.map((party, index) => ({
          ...party,
          companyId: common.scope.companyId,
          principalId: assignment.assignments[index].principalId,
          mailboxBindingId: id(280 + index),
          instrument: { ...sources.instrument },
          expiresAt: index === 0 ? null : expiry,
        })),
      },
    },
  };
  return { input: { ...base, link }, selectedOrigin };
}
