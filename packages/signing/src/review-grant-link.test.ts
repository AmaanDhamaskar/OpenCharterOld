// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { createStandardSigningPreviewDraft } from "./pdf/standard-signing-preview-authority.ts";
import { deriveRecipientStage } from "./recipient-stage.ts";
import {
  authority,
  digest,
  expiry,
  fixture,
  id,
  instant,
  linkedFixture,
  type Fixture,
} from "./review-commitment.fixture.ts";
import {
  computeReviewCommitment,
  verifyReviewCommitment,
} from "./review-commitment.ts";

const invalid = { success: false, code: "invalid_input" };
const mismatch = { success: false, code: "commitment_mismatch" };
const success = { success: true };
const issuerId = "LUMEN.Issuer";
const stakeholderId = "LUMEN.Holder";
const defaultOcfIds = {
  transactionId: "LUMEN.Transaction",
  securityId: "LUMEN.Security",
  issuerId,
  stakeholderId,
};
const packetSha256 = "a1".repeat(32);
const nativeSourceSha256 = "b2".repeat(32);
const revision = "9007199254740993";
const kinds = ["posted-equity-grant", "pending-equity-grant"] as const;
type Kind = (typeof kinds)[number];
type Routing = "parallel" | "serial";

function setRouting(assignment: Fixture["assignment"], recipientIds: string[]) {
  assignment.review.plan.routing = { kind: "serial", recipientIds };
  for (const row of assignment.assignments) {
    row.routing = "serial";
    row.serialSlot = recipientIds.indexOf(row.assignmentId) + 1;
  }
}

function grantFixture(kind: Kind, routing: Routing = "parallel") {
  const posted = kind === "posted-equity-grant";
  const base = fixture("standard", "signing", posted ? 1 : 2);
  const { assignment } = base;
  const [holder, issuer] = assignment.assignments;
  const [firstField, secondField] = assignment.fields;
  const secondPlanField = assignment.review.plan.fields[1];
  Object.assign(secondField, {
    documentId: firstField.documentId,
    documentVersionId: firstField.documentVersionId,
    pageCount: firstField.pageCount,
    x: 100,
  });
  secondPlanField.documentId = firstField.documentId;
  secondPlanField.rect.x = 100;
  if (routing === "serial") {
    setRouting(assignment, [issuer.assignmentId, holder.assignmentId]);
  }

  const sources = {
    instrument: { documentId: id(40), documentVersionId: id(50) },
    corporateConsent: {
      documentId: id(posted ? 140 : 41),
      documentVersionId: id(posted ? 141 : 51),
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
  const parties = [holder, issuer].map((row, index) => ({
    role: index === 0 ? "holder" : "issuer",
    partyId: index === 0 ? stakeholderId : issuerId,
    personId: id(200 + index),
    organizationId: index === 0 ? null : id(211),
    authority: {
      kind: index === 0 ? "self" : "appointment",
      recordId: index === 0 ? null : id(221),
      version: index === 0 ? null : instant,
      evidenceDocumentId: index === 0 ? null : id(231),
      evidenceVersionId: index === 0 ? null : id(241),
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
          documentSlot: posted && index === 1 ? null : index + 1,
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

function hashVector(vector: unknown) {
  return digest(Buffer.from(JSON.stringify(vector), "utf8"));
}

function wireVector(kind: Kind, routing: Routing, ocfIds = defaultOcfIds) {
  const posted = kind === "posted-equity-grant";
  const serial = routing === "serial";
  const context = [id(1), id(2), id(3), 4, "signing", "standard"];
  const nonce = "AAAAAAAAAAAAAAAA";
  const tag = "AAAAAAAAAAAAAAAAAAAAAA";
  const contact = [1, nonce, "AA", tag];
  const signer = (index: number, slot: number | null) => [
    slot,
    id(10 + index),
    "signer",
    id(20 + index),
    id(30 + index),
    contact,
  ];
  const docs = [[1, id(40), id(50), 1]];
  if (!posted) docs.push([2, id(41), id(51), 2]);
  const assignmentCommitment = hashVector([
    "opencharter.signing.review-assignments",
    1,
    context,
    routing,
    docs,
    serial ? [signer(1, 1), signer(0, 2)] : [signer(0, null), signer(1, null)],
    [id(10), id(11)].flatMap((assignmentId) =>
      docs.map(([, documentId, versionId]) => [
        assignmentId,
        documentId,
        versionId,
        "preview-and-download",
      ]),
    ),
    [
      [
        1,
        id(60),
        id(10),
        id(40),
        id(50),
        "signer",
        "signature",
        1,
        1,
        0,
        0,
        70,
        70,
      ],
      [
        2,
        id(61),
        id(11),
        id(40),
        id(50),
        "signer",
        "signature",
        1,
        1,
        100,
        0,
        70,
        70,
      ],
    ],
  ]).toString("hex");

  const instrument = ["instrument", id(40), id(50), 1];
  const consent = posted
    ? ["corporate-consent", id(140), id(141), null]
    : ["corporate-consent", id(41), id(51), 2];
  const parties = [
    [
      "holder",
      ocfIds.stakeholderId,
      id(200),
      null,
      "self",
      null,
      null,
      null,
      null,
      id(250),
      id(260),
      id(270),
      id(10),
      id(30),
      true,
    ],
    [
      "issuer",
      ocfIds.issuerId,
      id(201),
      id(211),
      "appointment",
      id(221),
      instant,
      id(231),
      id(241),
      id(251),
      id(261),
      id(271),
      id(11),
      id(31),
      true,
    ],
  ];
  const originIds = [
    ocfIds.transactionId,
    ocfIds.securityId,
    ocfIds.issuerId,
    id(142),
    ocfIds.stakeholderId,
  ];
  const link = [
    kind,
    revision,
    instant,
    [id(130), id(131), instant],
    ...(posted ? [id(143), id(144)] : [id(145), id(146), 7]),
    ...originIds,
    posted ? [1, "request_grant_signature", packetSha256] : nativeSourceSha256,
    [instrument, consent],
    parties,
  ];

  function artifact(kind: string, offset: number) {
    const bytes = Buffer.concat([
      Buffer.from("4f43535001", "hex"),
      Buffer.alloc(29, offset),
    ]);
    return [
      kind,
      id(70 + offset),
      id(80 + offset),
      9,
      null,
      34,
      digest(bytes).toString("hex"),
    ];
  }

  return hashVector([
    "opencharter.signing.review",
    2,
    context,
    ["standard", 9, 1, nonce, "A".repeat(43), tag],
    [[id(100), id(101), instant], expiry, 1, 1, 1, 3, 30, null],
    assignmentCommitment,
    docs.map((row, index) => [
      ...row,
      artifact("input-pdf", 2 * index),
      artifact("normalized-pdf", 2 * index + 1),
    ]),
    link,
  ]);
}

function fromVector(
  input: ReturnType<typeof grantFixture>["input"],
  vector: Uint8Array,
) {
  const { review } = input;
  return {
    companyId: review.companyId,
    envelopeId: review.envelopeId,
    reviewRevisionId: review.reviewRevisionId,
    reviewRevisionNumber: review.reviewRevisionNumber,
    mode: review.mode,
    reviewCommitment: vector,
  };
}

type GrantFixture = ReturnType<typeof grantFixture>;
type IssuerParty =
  GrantFixture["input"]["link"]["coverage"]["selected"]["parties"][number];

function changePartyId(
  { input, selectedOrigin }: GrantFixture,
  key: "issuerId" | "stakeholderId",
  nextId: string,
) {
  input.link.binding[key] = nextId;
  selectedOrigin.binding[key] = nextId;
  for (const coverage of [
    input.link.coverage.selected,
    input.link.coverage.authoritative,
  ]) {
    coverage[key] = nextId;
    coverage.parties[key === "stakeholderId" ? 0 : 1].partyId = nextId;
  }
}

function changeIssuer(
  { input }: GrantFixture,
  update: (party: IssuerParty) => void,
) {
  update(input.link.coverage.selected.parties[1]);
  update(input.link.coverage.authoritative.parties[1]);
}

function changeSource(
  { input, selectedOrigin }: GrantFixture,
  name: "instrument" | "corporateConsent",
  key: "documentId" | "documentVersionId",
  nextId: string,
) {
  const { assignment, artifacts, link } = input;
  const { review } = assignment;
  const sourceIndex = name === "instrument" ? 0 : 1;
  const { documentId } = link.binding.sources[name];
  const selected = link.coverage.selected.sources[sourceIndex];
  link.binding.sources[name][key] = nextId;
  selectedOrigin.binding.sources[name][key] = nextId;
  selected[key] = nextId;
  link.coverage.authoritative.sources[sourceIndex][key] = nextId;
  if (name === "instrument") {
    for (const party of link.coverage.authoritative.parties) {
      party.instrument[key] = nextId;
    }
  }
  if (selected.documentSlot === null) return;

  for (const row of [
    ...artifacts,
    ...assignment.documents,
    ...assignment.fields,
    ...assignment.grants,
    ...review.reviewedDocuments,
    ...review.grants,
  ]) {
    if (row.documentId === documentId) row[key] = nextId;
  }
  if (key === "documentId") {
    for (const item of review.plan.documents) {
      if (item.id === documentId) item.id = nextId;
    }
    for (const field of review.plan.fields) {
      if (field.documentId === documentId) field.documentId = nextId;
    }
  }
}

const coherentChanges: Record<string, (fixture: GrantFixture) => void> = {
  cutoff({ input, selectedOrigin }) {
    for (const row of [
      input.link.binding,
      selectedOrigin.binding,
      input.link.coverage.authoritative,
      input.link.coverage.selected,
    ]) {
      row.cutoff = instant.replace("456", "455");
    }
  },
  "issuer OCF ID"(review) {
    changePartyId(review, "issuerId", "LUMEN.ReplacedIssuer");
  },
  "holder OCF ID"(review) {
    changePartyId(review, "stakeholderId", "LUMEN.ReplacedHolder");
  },
  "additional signer role and OCF ID"(review) {
    changeIssuer(review, (party) => {
      party.role = "other";
      party.partyId = "LUMEN.Witness";
    });
  },
  "signer person"(review) {
    changeIssuer(review, (party) => {
      party.personId = id(901);
    });
  },
  "signer organization"(review) {
    changeIssuer(review, (party) => {
      party.organizationId = id(901);
    });
  },
  "authority kind"(review) {
    changeIssuer(review, (party) => {
      party.authority.kind = "delegation";
    });
  },
  "authority record"(review) {
    changeIssuer(review, (party) => {
      party.authority.recordId = id(901);
    });
  },
  "authority version"(review) {
    changeIssuer(review, (party) => {
      party.authority.version = instant.replace("456", "455");
    });
  },
  "authority evidence document"(review) {
    changeIssuer(review, (party) => {
      party.authority.evidenceDocumentId = id(901);
    });
  },
  "authority evidence version"(review) {
    changeIssuer(review, (party) => {
      party.authority.evidenceVersionId = id(901);
    });
  },
  "contact record"(review) {
    changeIssuer(review, (party) => {
      party.contactRecordId = id(901);
    });
  },
  "contact revision"(review) {
    changeIssuer(review, (party) => {
      party.contactRevisionId = id(901);
    });
  },
  "contact evidence version"(review) {
    changeIssuer(review, (party) => {
      party.contactEvidenceVersionId = id(901);
    });
  },
  assignment(review) {
    const { assignment } = review.input;
    const nextId = id(901);
    const previousId = assignment.assignments[1].assignmentId;
    assignment.assignments[1].assignmentId = nextId;
    assignment.review.plan.recipients[1].id = nextId;
    for (const row of [...assignment.fields, ...assignment.grants]) {
      if (row.assignmentId === previousId) row.assignmentId = nextId;
    }
    for (const row of [
      ...assignment.review.plan.fields,
      ...assignment.review.grants,
    ]) {
      if (row.recipientId === previousId) row.recipientId = nextId;
    }
    changeIssuer(review, (party) => {
      party.assignmentId = nextId;
    });
  },
  "delivery contact version"(review) {
    review.input.assignment.assignments[1].contactVersionId = id(901);
    changeIssuer(review, (party) => {
      party.deliveryContactVersionId = id(901);
    });
  },
  "instrument signature requirement"(review) {
    changeIssuer(review, (party) => {
      party.requiresInstrumentSignature = false;
    });
  },
  "instrument document"(review) {
    changeSource(review, "instrument", "documentId", id(901));
  },
  "instrument version"(review) {
    changeSource(review, "instrument", "documentVersionId", id(901));
  },
  "corporate consent document"(review) {
    changeSource(review, "corporateConsent", "documentId", id(901));
  },
  "corporate consent version"(review) {
    changeSource(review, "corporateConsent", "documentVersionId", id(901));
  },
  "original artifact bytes"({ input }) {
    const original = input.artifacts[0];
    original.frame[20] ^= 1;
    original.frameSha256 = digest(original.frame);
  },
};

describe.each(kinds)("%s signing review", (kind) => {
  it.each(["parallel", "serial"] as const)(
    "matches the independently assembled %s v2 vector",
    (routing) => {
      const { input, selectedOrigin } = grantFixture(kind, routing);
      const vector = wireVector(kind, routing);
      const stored = fromVector(input, vector);
      expect(computeReviewCommitment(input, selectedOrigin)).toEqual({
        success: true,
        commitment: vector,
      });
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        success,
      );

      input.link.coverage.selected.parties.reverse();
      input.link.coverage.authoritative.parties.reverse();
      input.link.coverage.selected.sources.reverse();
      input.link.coverage.authoritative.sources.reverse();
      input.assignment.assignments.reverse();
      input.assignment.documents.reverse();
      input.artifacts.reverse();
      selectedOrigin.binding.cutoff = instant.replace("Z", "+00:00");
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        success,
      );
    },
  );

  it("binds OCF IDs that share text with row and person UUIDs", () => {
    const review = grantFixture(kind);
    const { input, selectedOrigin } = review;
    const ocfIds = {
      ...defaultOcfIds,
      securityId: selectedOrigin.binding.stakeholderRowId,
      issuerId: id(201),
      stakeholderId: input.linkInventory.links[0].originId,
    };
    input.link.binding.securityId = ocfIds.securityId;
    selectedOrigin.binding.securityId = ocfIds.securityId;
    changePartyId(review, "issuerId", ocfIds.issuerId);
    changePartyId(review, "stakeholderId", ocfIds.stakeholderId);

    const stored = fromVector(input, wireVector(kind, "parallel", ocfIds));
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      success,
    );

    selectedOrigin.binding.securityId = defaultOcfIds.securityId;
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
    input.link.binding.securityId = defaultOcfIds.securityId;
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      mismatch,
    );
  });

  it.each(["securityId", "issuerId", "stakeholderId"] as const)(
    "rejects an OCF transaction ID colliding with %s",
    (key) => {
      const { input, selectedOrigin } = grantFixture(kind);
      const duplicateId = input.link.binding[key];
      input.link.binding.transactionId = duplicateId;
      selectedOrigin.binding.transactionId = duplicateId;
      expect(computeReviewCommitment(input, selectedOrigin)).toEqual(invalid);
    },
  );

  it("binds exact ledger and origin coordinates at both projections", () => {
    const changes = [
      { ledgerRevision: "9007199254740994" },
      { sourceReviewer: { ...authority(130), membershipUpdatedAt: expiry } },
      { sourceReviewer: { ...authority(130), userId: id(901) } },
      { sourceReviewer: { ...authority(130), membershipId: id(901) } },
      { transactionId: "LUMEN.ReplacedTransaction" },
      { securityId: "LUMEN.ReplacedSecurity" },
      { stakeholderRowId: id(901) },
      ...(kind === kinds[0]
        ? [
            { issuanceRowId: id(901) },
            { postingId: id(901) },
            {
              packet: {
                schemaVersion: 1,
                action: "request_grant_signature",
                sha256: "01".repeat(32),
              },
            },
          ]
        : [
            { grantId: id(901) },
            { grantRevisionId: id(901) },
            { grantRevisionNumber: 8 },
            { nativeSourceSha256: "01".repeat(32) },
          ]),
    ];
    for (const change of changes) {
      const { input, selectedOrigin } = grantFixture(kind);
      const stored = fromVector(input, wireVector(kind, "parallel"));
      Object.assign(input.link.binding, change);
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        invalid,
      );
      Object.assign(selectedOrigin.binding, change);
      if ("issuanceRowId" in change || "grantRevisionId" in change) {
        input.linkInventory.links[0].originId = id(901);
      }
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        mismatch,
      );
    }
  });

  it.each(Object.entries(coherentChanges))(
    "rejects a coherent change to %s against the original T04 digest",
    (_, mutate) => {
      const review = grantFixture(kind);
      const { input, selectedOrigin } = review;
      const stored = fromVector(input, wireVector(kind, "parallel"));
      mutate(review);
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        mismatch,
      );
    },
  );

  it("binds the encrypted delivery contact and serial signer order", () => {
    const { input, selectedOrigin } = grantFixture(kind, "serial");
    const stored = fromVector(input, wireVector(kind, "serial"));
    const [holder, issuer] = input.assignment.assignments;
    const delivery = holder.wrappedDeliveryContact;
    delivery.ciphertext = "AQ";
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      mismatch,
    );
    delivery.ciphertext = "AA";

    setRouting(input.assignment, [holder.assignmentId, issuer.assignmentId]);
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      mismatch,
    );
    input.link.coverage.authoritative.parties[0].companyId = id(901);
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
  });

  it("requires the exact scoped inventory and independent origin", () => {
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    const linkInventory = input.linkInventory;
    const links = linkInventory.links;
    for (const invalidLinks of [
      [],
      [...links, ...links],
      [...links, { kind: "governance-consent", originId: id(122) }],
      [{ ...links[0], originId: id(900) }],
      [{ ...links[0], kind: "unknown" }],
    ]) {
      expect(
        verifyReviewCommitment(
          {
            ...input,
            linkInventory: { ...linkInventory, links: invalidLinks },
          },
          stored,
          selectedOrigin,
        ),
      ).toEqual(invalid);
    }
    expect(
      verifyReviewCommitment(
        { ...input, linkInventory: { ...linkInventory, companyId: id(900) } },
        stored,
        selectedOrigin,
      ),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(
        { ...input, linkInventory: undefined },
        stored,
        selectedOrigin,
      ),
    ).toEqual(invalid);
    expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, stored, {
        ...selectedOrigin,
        binding: {
          ...selectedOrigin.binding,
          scope: { ...selectedOrigin.binding.scope, companyId: id(900) },
        },
      }),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, stored, {
        ...selectedOrigin,
        binding: { ...selectedOrigin.binding, cutoff: expiry },
      }),
    ).toEqual(invalid);
  });

  it("rejects unrelated modes, a Governance term and the other origin", () => {
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    for (const other of [
      fixture("sealed"),
      fixture("standard", "secure-send"),
    ]) {
      expect(
        computeReviewCommitment(
          { ...input, ...other, link: input.link },
          selectedOrigin,
        ),
      ).toEqual(invalid);
    }
    input.terms.consentApprovalRevisionId = id(122);
    expect(computeReviewCommitment(input, selectedOrigin)).toEqual(invalid);
    input.terms.consentApprovalRevisionId = null;
    const otherKind = kind === kinds[0] ? kinds[1] : kinds[0];
    expect(
      verifyReviewCommitment(
        input,
        stored,
        grantFixture(otherKind).selectedOrigin,
      ),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(
        input,
        { ...stored, reviewRevisionId: id(901) },
        selectedOrigin,
      ),
    ).toEqual(invalid);
  });

  it("checks origin provenance against both coverage projections", () => {
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    for (const projection of [
      input.link.coverage.selected,
      input.link.coverage.authoritative,
    ]) {
      projection.sources[1].documentVersionId = id(901);
    }
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
  });

  it("requires the correct artifacts and signer on the instrument slot", () => {
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    const [instrument] = input.link.coverage.selected.sources;
    instrument.documentSlot = 2;
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
    instrument.documentSlot = 1;

    const rendition = input.artifacts[1];
    rendition.documentVersionId = id(901);
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
    rendition.documentVersionId = id(50);

    rendition.frame[20] ^= 1;
    rendition.frameSha256 = digest(rendition.frame);
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      mismatch,
    );
    input.link.coverage.authoritative.parties[0].assignmentId = id(11);
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
  });

  it("requires grant verification and gates existing operations", () => {
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    const unlinked = {
      ...input,
      linkInventory: { ...input.linkInventory, links: [] },
      link: { kind: "none" },
    };
    expect(verifyReviewCommitment(unlinked, stored)).toEqual(mismatch);
    expect(verifyReviewCommitment(unlinked, stored, selectedOrigin)).toEqual(
      invalid,
    );
    expect(verifyReviewCommitment(linkedFixture("standard"), stored)).toEqual(
      mismatch,
    );

    const history = { journalCount: 0, signatures: [] };
    expect(deriveRecipientStage(input, stored, history)).toEqual({
      success: false,
      code: "invalid_review",
    });
    const { assignmentId, principalId, contactVersionId } =
      input.assignment.assignments[0];
    const authority = Object.freeze({
      role: "signer" as const,
      sessionId: id(900),
      assignmentId,
      principalId,
      contactVersionId,
      companyId: stored.companyId,
      envelopeId: stored.envelopeId,
      reviewRevisionId: stored.reviewRevisionId,
      reviewCommitment: Buffer.from(stored.reviewCommitment).toString("hex"),
      journalHead: "0".repeat(64),
      journalCount: 0,
      deadline: 1,
    });
    expect(
      createStandardSigningPreviewDraft(authority, {
        reviewInput: input,
        storedReview: stored,
      }),
    ).toBeUndefined();
  });
});

it("requires distinct posted issuance and holder rows in the OCF table", () => {
  const kind = "posted-equity-grant";
  const { input, selectedOrigin } = grantFixture(kind);
  const stored = fromVector(input, wireVector(kind, "parallel"));
  // A posting row and its issuance row belong to different tables.
  Object.assign(input.link.binding, { postingId: id(143) });
  Object.assign(selectedOrigin.binding, { postingId: id(143) });
  expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
    mismatch,
  );

  input.link.binding.stakeholderRowId = id(143);
  selectedOrigin.binding.stakeholderRowId = id(143);
  expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
    invalid,
  );
});

describe("grant review source bounds", () => {
  it.each([257, 16_384])("binds posted OCF IDs of length %i", (length) => {
    const kind = "posted-equity-grant";
    const review = grantFixture(kind);
    const { input, selectedOrigin } = review;
    const ocfIds = {
      transactionId: "T".repeat(length),
      securityId: "S".repeat(length),
      issuerId: "I".repeat(length),
      stakeholderId: "H".repeat(length),
    };
    Object.assign(input.link.binding, ocfIds);
    Object.assign(selectedOrigin.binding, ocfIds);
    changePartyId(review, "issuerId", ocfIds.issuerId);
    changePartyId(review, "stakeholderId", ocfIds.stakeholderId);
    const stored = fromVector(input, wireVector(kind, "parallel", ocfIds));
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      success,
    );
  });

  it.each([{ schemaVersion: 2 }, { action: "send_grant" }])(
    "rejects unsupported packet metadata %j",
    (change) => {
      const kind = "posted-equity-grant";
      const { input, selectedOrigin } = grantFixture(kind);
      const stored = fromVector(input, wireVector(kind, "parallel"));
      for (const { binding } of [input.link, selectedOrigin]) {
        if (!("packet" in binding)) throw new Error("Expected a posted grant.");
        Object.assign(binding.packet, change);
      }
      expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
        invalid,
      );
    },
  );

  it("rejects a posted OCF identity beyond the M2 limit", () => {
    const kind = "posted-equity-grant";
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    const longId = "S".repeat(16_385);
    input.link.binding.securityId = longId;
    selectedOrigin.binding.securityId = longId;
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      invalid,
    );
  });

  it("binds a coherent change to both pending source slots", () => {
    const kind = "pending-equity-grant";
    const { input, selectedOrigin } = grantFixture(kind);
    const stored = fromVector(input, wireVector(kind, "parallel"));
    input.assignment.review.plan.documents.reverse();
    for (const row of [...input.assignment.documents, ...input.artifacts]) {
      row.documentSlot = 3 - row.documentSlot;
    }
    for (const source of input.link.coverage.selected.sources) {
      if (source.documentSlot !== null) {
        source.documentSlot = 3 - source.documentSlot;
      }
    }
    expect(verifyReviewCommitment(input, stored, selectedOrigin)).toEqual(
      mismatch,
    );
  });
});
