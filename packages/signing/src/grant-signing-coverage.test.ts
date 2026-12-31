// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { projectGrantSigningCoverage } from "./grant-signing-coverage.ts";
import {
  expiry,
  fixture,
  id,
  instant,
  storedReview,
  type Fixture,
} from "./review-commitment.fixture.ts";
import { readReviewAssignmentProjection } from "./review-assignment-commitment.ts";

const invalid = { success: false, code: "invalid_input" };
const issuerId = "LUMEN.Issuer";
const stakeholderId = "LUMEN.OriginalHolder";

function retarget(
  assignment: Fixture["assignment"],
  fieldIndex: number,
  documentIndex: number,
) {
  const document = assignment.documents[documentIndex];
  const row = assignment.fields[fieldIndex];
  const field = assignment.review.plan.fields[fieldIndex];
  row.documentId = document.documentId;
  row.documentVersionId = document.documentVersionId;
  row.pageCount = document.pageCount;
  row.x = 100 * fieldIndex;
  field.documentId = row.documentId;
  field.rect.x = row.x;
}

function coverageFixture(
  institutional = false,
  includeConsent = false,
  extraSigner = false,
) {
  const { assignment } = fixture(
    "standard",
    "signing",
    includeConsent ? 3 : 1,
    extraSigner ? 3 : 2,
  );
  const { context, documents, assignments } = assignment;
  const instrument = documents[0];
  const consent = documents[1];
  const consentSlot = includeConsent ? consent.documentSlot : null;
  const sourceReferences = [
    {
      kind: "instrument",
      documentId: instrument.documentId,
      documentVersionId: instrument.documentVersionId,
    },
    {
      kind: "corporate-consent",
      documentId: consent?.documentId ?? id(730),
      documentVersionId: consent?.documentVersionId ?? id(731),
    },
  ];
  const partyBindings = assignments.map((signer, index) => {
    const holder = index === 0;
    const self = holder && !institutional;
    return {
      role: ["holder", "issuer", "other"][index],
      partyId: [stakeholderId, issuerId, "LUMEN.Witness"][index],
      personId: id(200 + index),
      organizationId: self ? null : id(210 + index),
      authority: {
        kind: self ? "self" : holder ? "delegation" : "appointment",
        recordId: self ? null : id(220 + index),
        version: self ? null : instant,
        evidenceDocumentId: self ? null : id(230 + index),
        evidenceVersionId: self ? null : id(240 + index),
      },
      contactRecordId: id(250 + index),
      contactRevisionId: id(260 + index),
      contactEvidenceVersionId: id(270 + index),
      assignmentId: signer.assignmentId,
      deliveryContactVersionId: signer.contactVersionId,
      requiresInstrumentSignature: index < 2,
    };
  });
  retarget(assignment, 1, 0);
  if (extraSigner) {
    retarget(assignment, 2, 1);
  }

  const grantScope = { ...context, cutoff: instant, issuerId, stakeholderId };
  const coverage = {
    selected: {
      ...grantScope,
      sources: sourceReferences.map((source, index) => ({
        ...source,
        documentSlot: index === 0 ? instrument.documentSlot : consentSlot,
      })),
      parties: structuredClone(partyBindings),
    },
    authoritative: {
      ...grantScope,
      sources: sourceReferences.map((source) => ({
        ...source,
        companyId: context.companyId,
        privileged: false,
      })),
      parties: partyBindings.map((party, index) => ({
        ...party,
        companyId: context.companyId,
        principalId: assignments[index].principalId,
        mailboxBindingId: id(280 + index),
        instrument: {
          documentId: instrument.documentId,
          documentVersionId: instrument.documentVersionId,
        },
        expiresAt: index === 0 && !institutional ? null : expiry,
      })),
    },
  };
  return { coverage, assignment };
}

function multipleHolderSigners(institutional: boolean) {
  const { coverage, assignment } = coverageFixture(institutional, true, true);
  for (const parties of [
    coverage.selected.parties,
    coverage.authoritative.parties,
  ]) {
    const [holder, , secondHolder] = parties;
    secondHolder.role = holder.role;
    secondHolder.partyId = holder.partyId;
    secondHolder.organizationId = holder.organizationId;
    secondHolder.requiresInstrumentSignature = true;
    if (!institutional) {
      secondHolder.authority = { ...holder.authority };
    }
  }
  coverage.authoritative.parties[2].expiresAt =
    coverage.authoritative.parties[0].expiresAt;
  retarget(assignment, 2, 0);
  return { coverage, assignment };
}

describe("immutable grant signing coverage", () => {
  it("keeps the exact instrument and evidence-only consent", () => {
    const { coverage, assignment } = coverageFixture();
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual({
      success: true,
      sources: [
        ["instrument", id(40), id(50), 1],
        ["corporate-consent", id(730), id(731), null],
      ],
      parties: [
        [
          "holder",
          stakeholderId,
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
          issuerId,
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
      ],
    });
  });

  it("applies the M2 OCF bound to an additional signer's party ID", () => {
    const { coverage, assignment } = coverageFixture(false, true, true);
    const partyId = "W".repeat(16_384);
    const selected = coverage.selected.parties[2];
    const authoritative = coverage.authoritative.parties[2];
    selected.partyId = partyId;
    authoritative.partyId = partyId;
    const result = projectGrantSigningCoverage(coverage, assignment);
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("Expected synthetic coverage.");
    expect(result.parties[2][1]).toBe(partyId);

    selected.partyId += "W";
    authoritative.partyId += "W";
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(invalid);
  });

  it("supports a delegated holder, serial routing and narrow grants", () => {
    const { coverage, assignment } = coverageFixture(true, true, true);
    const order = assignment.assignments
      .map((row) => row.assignmentId)
      .reverse();
    assignment.review.plan.routing = { kind: "serial", recipientIds: order };
    for (const row of assignment.assignments) {
      row.routing = "serial";
      row.serialSlot = order.indexOf(row.assignmentId) + 1;
    }
    const keepGrant = (assignmentId: string, documentId: string) =>
      assignmentId !== id(10) || documentId !== id(41);
    assignment.grants = assignment.grants.filter((grant) =>
      keepGrant(grant.assignmentId, grant.documentId),
    );
    assignment.review.grants = assignment.review.grants.filter((grant) =>
      keepGrant(grant.recipientId, grant.documentId),
    );
    const result = projectGrantSigningCoverage(coverage, assignment);
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("Expected synthetic coverage.");
    expect(result.sources[1]).toEqual(["corporate-consent", id(41), id(51), 2]);
    expect(result.parties[0].slice(3, 9)).toEqual([
      id(210),
      "delegation",
      id(220),
      instant,
      id(230),
      id(240),
    ]);
    expect(result.parties.map((party) => party[12])).toEqual([
      id(10),
      id(11),
      id(2010),
    ]);
    expect(result.parties.map((party) => party[14])).toEqual([
      true,
      true,
      false,
    ]);

    coverage.selected.parties.reverse();
    coverage.authoritative.parties.reverse();
    coverage.selected.sources.reverse();
    coverage.authoritative.sources.reverse();
    assignment.assignments.reverse();
    assignment.documents.reverse();
    assignment.fields.reverse();
    assignment.grants.reverse();
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(result);
  });

  it("allows multiple representatives for one holder organization", () => {
    const { coverage, assignment } = multipleHolderSigners(true);
    const result = projectGrantSigningCoverage(coverage, assignment);
    if (!result.success) throw new Error("Expected synthetic coverage.");
    expect(result.parties.map((party) => party.slice(0, 4))).toEqual([
      ["holder", stakeholderId, id(200), id(210)],
      ["issuer", issuerId, id(201), id(211)],
      ["holder", stakeholderId, id(202), id(210)],
    ]);
  });

  it("rejects two people claiming self authority for the same holder", () => {
    const { coverage, assignment } = multipleHolderSigners(false);
    expect(readReviewAssignmentProjection(assignment)).toBeDefined();
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(invalid);
  });

  it("rejects different organizations for one holder", () => {
    const { coverage, assignment } = multipleHolderSigners(true);
    coverage.selected.parties[2].organizationId = id(212);
    coverage.authoritative.parties[2].organizationId = id(212);
    expect(readReviewAssignmentProjection(assignment)).toBeDefined();
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(invalid);
  });

  it("rejects an agreed instrument version that differs from T78", () => {
    const { coverage, assignment } = coverageFixture(false, true);
    const reviewed = readReviewAssignmentProjection(assignment);
    expect(reviewed?.documents[0]).toMatchObject({
      documentId: id(40),
      documentVersionId: id(50),
      documentSlot: 1,
    });

    const wrongVersion = id(900);
    coverage.selected.sources[0].documentVersionId = wrongVersion;
    coverage.authoritative.sources[0].documentVersionId = wrongVersion;
    for (const party of coverage.authoritative.parties) {
      party.instrument.documentVersionId = wrongVersion;
    }
    expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(invalid);
  });

  it.each([0, 1])(
    "denies signer %i whose valid signature is only on a different slot",
    (index) => {
      const { coverage, assignment } = coverageFixture(false, true);
      retarget(assignment, index, 1);
      expect(readReviewAssignmentProjection(assignment)).toBeDefined();
      expect(projectGrantSigningCoverage(coverage, assignment)).toEqual(
        invalid,
      );
    },
  );

  type GrantFixture = ReturnType<typeof coverageFixture>;
  const defects: Record<string, (input: GrantFixture) => void> = {
    "source tenant"({ coverage }) {
      coverage.authoritative.sources[1].companyId = id(900);
    },
    "party tenant"({ coverage }) {
      coverage.authoritative.parties[1].companyId = id(900);
    },
    "scope revision"({ coverage }) {
      coverage.authoritative.reviewRevisionNumber += 1;
    },
    "source slot"({ coverage }) {
      coverage.selected.sources[0].documentSlot = 3;
    },
    "instrument without a slot"({ coverage }) {
      coverage.selected.sources[0].documentSlot = null;
    },
    "included consent marked evidence-only"({ coverage }) {
      coverage.selected.sources[1].documentSlot = null;
    },
    "source version"({ coverage }) {
      coverage.selected.sources[0].documentVersionId = id(900);
    },
    "authority scoped to another instrument version"({ coverage }) {
      coverage.authoritative.parties[0].instrument.documentVersionId = id(900);
    },
    "duplicate source kinds"({ coverage }) {
      coverage.selected.sources[1] = coverage.selected.sources[0];
    },
    "crossed source coordinates"({ coverage }) {
      coverage.selected.sources[1].documentId = id(40);
      coverage.authoritative.sources[1].documentId = id(40);
    },
    "privileged consent"({ coverage }) {
      coverage.authoritative.sources[1].privileged = true;
    },
    "missing signer grant"({ assignment }) {
      assignment.grants = assignment.grants.filter(
        (row) => row.assignmentId !== id(11) || row.documentId !== id(40),
      );
      assignment.review.grants = assignment.review.grants.filter(
        (row) => row.recipientId !== id(11) || row.documentId !== id(40),
      );
    },
    "forged role"({ coverage }) {
      coverage.selected.parties[0].role = "other";
    },
    "forged execution requirement"({ coverage }) {
      coverage.selected.parties[1].requiresInstrumentSignature = false;
    },
    "authoritative omission of holder requirement"({ coverage }) {
      coverage.authoritative.parties[0].requiresInstrumentSignature = false;
      coverage.selected.parties[0].requiresInstrumentSignature = false;
    },
    "crossed person and assignment"({ coverage }) {
      coverage.selected.parties[0].personId = id(201);
    },
    "crossed principal"({ coverage }) {
      coverage.authoritative.parties[0].principalId = id(21);
    },
    "changed contact evidence"({ coverage }) {
      coverage.authoritative.parties[1].contactEvidenceVersionId = id(900);
    },
    "changed contact revision"({ coverage }) {
      coverage.selected.parties[1].contactRevisionId = id(900);
    },
    "changed delivery contact"({ assignment, coverage }) {
      assignment.assignments[1].contactVersionId = id(900);
      coverage.selected.parties[1].deliveryContactVersionId = id(900);
    },
    "changed authority version by one microsecond"({ coverage }) {
      coverage.selected.parties[1].authority.version = instant.replace(
        "123456",
        "123455",
      );
    },
    "expiry at cutoff"({ coverage }) {
      coverage.authoritative.parties[1].expiresAt = instant.replace(
        "Z",
        "+00:00",
      );
    },
    "shared protected mailbox binding"({ coverage }) {
      coverage.authoritative.parties[1].mailboxBindingId =
        coverage.authoritative.parties[0].mailboxBindingId;
    },
    "shared authoritative contact"({ coverage }) {
      coverage.selected.parties[1].contactRecordId = id(250);
      coverage.authoritative.parties[1].contactRecordId = id(250);
    },
    "missing selection"({ coverage }) {
      coverage.selected.parties.pop();
    },
    "extra authoritative binding"({ coverage }) {
      coverage.authoritative.parties.push({
        ...coverage.authoritative.parties[0],
        assignmentId: id(900),
      });
    },
    "duplicate selected assignment"({ coverage }) {
      coverage.selected.parties[1].assignmentId = id(10);
    },
    "invalid routing"({ assignment }) {
      assignment.review.plan.routing = {
        kind: "serial",
        recipientIds: [id(10), id(10)],
      };
    },
  };
  it.each(Object.entries(defects))("rejects %s", (_, apply) => {
    const input = coverageFixture(false, true);
    apply(input);
    expect(
      projectGrantSigningCoverage(input.coverage, input.assignment),
    ).toEqual(invalid);
  });

  it.each([
    fixture("sealed").assignment,
    fixture("standard", "secure-send").assignment,
  ])("rejects a checked non-standard signing plan %#", (assignment) => {
    expect(readReviewAssignmentProjection(assignment)).toBeDefined();
    expect(
      projectGrantSigningCoverage(coverageFixture().coverage, assignment),
    ).toEqual(invalid);
  });

  it("returns immutable tuples without private evidence", () => {
    const { coverage, assignment } = coverageFixture(true);
    const result = projectGrantSigningCoverage(coverage, assignment);
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("Expected synthetic coverage.");
    const before = JSON.stringify(result);
    expect(before).not.toContain(
      coverage.authoritative.parties[0].mailboxBindingId,
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.sources)).toBe(true);
    expect(Object.isFrozen(result.sources[0])).toBe(true);
    expect(Object.isFrozen(result.parties)).toBe(true);
    expect(Object.isFrozen(result.parties[0])).toBe(true);
    coverage.selected.sources[0].documentVersionId = id(900);
    coverage.selected.parties[0].authority.version = expiry;
    assignment.assignments[0].contactVersionId = id(901);
    expect(JSON.stringify(result)).toBe(before);
  });

  it("rejects extra keys, oversized data and accessors", () => {
    const { coverage, assignment } = coverageFixture();
    const extra = { ...coverage, mailbox: "holder@fictional.example" };
    expect(projectGrantSigningCoverage(extra, assignment)).toEqual(invalid);
    const oversized = {
      ...coverage,
      selected: { ...coverage.selected, parties: new Array(65) },
    };
    expect(projectGrantSigningCoverage(oversized, assignment)).toEqual(invalid);
    let reads = 0;
    const accessor = Object.defineProperty({ ...coverage }, "selected", {
      get() {
        reads += 1;
        return coverage.selected;
      },
    });
    expect(projectGrantSigningCoverage(accessor, assignment)).toEqual(invalid);
    expect(reads).toBe(0);
  });

  it("preserves the version 1 secure-send compatibility vector", () => {
    const stored = storedReview(fixture("standard", "secure-send"));
    expect(Buffer.from(stored.reviewCommitment).toString("hex")).toBe(
      "70be3aa96af2e9568364e7ceb39734d29277bb5edc9eb5d5061dcc3ad7a1512d",
    );
  });
});
