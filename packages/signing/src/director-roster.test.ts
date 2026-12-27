// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import {
  openDirectorContact,
  sealDirectorContact,
  type DirectorContactContext,
} from "./director-contact.ts";
import { checkDirectorRoster } from "./director-roster.ts";
import type { EnvelopePlan } from "./envelope-plan.ts";

function id(index: number): string {
  return `ab270000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

const companyId = id(1);
const approvalIdentity = {
  companyId,
  approvalId: id(2),
  subjectId: id(3),
  approvalRevisionId: id(4),
};
const reviewIdentity = {
  companyId,
  envelopeId: id(5),
  reviewRevisionId: id(6),
};
const asOf = "2028-02-29";
const appointmentVersion = "2027-12-29T12:03:04.123456+00:00";

function authenticateContact(context: DirectorContactContext, email: string) {
  const key = generateCompanyKey();
  try {
    return openDirectorContact(
      key,
      context,
      sealDirectorContact(key, context, email),
    );
  } finally {
    key.fill(0);
  }
}

function fixture(
  routingKind: "serial" | "parallel" = "parallel",
  mode: "standard" | "sealed" = "standard",
) {
  const directors = [100, 200].map((index) => {
    const personId = id(index);
    return {
      appointment: {
        company_id: companyId,
        id: id(index + 1),
        person_id: personId,
        kind: "director",
        updated_at: appointmentVersion,
        starts_on: asOf,
        ends_on: index === 100 ? asOf : null,
      },
      contactContext: {
        companyId,
        personId,
        contactRecordId: id(index + 2),
        contactRevisionId: id(index + 3),
        evidenceVersionId: id(index + 4),
        keyVersion: 1,
      },
      assignmentId: id(index + 5),
      deliveryContactVersionId: id(index + 6),
      email: `Consent+${index}@Board.Example.invalid`,
    };
  });
  const documents = [
    { documentId: id(10), documentVersionId: id(11) },
    { documentId: id(12), documentVersionId: id(13) },
  ];
  const requiredDirectors = directors.map(({ appointment }) => ({
    appointmentId: appointment.id,
    appointmentUpdatedAt: appointment.updated_at,
    personId: appointment.person_id,
  }));
  const directorAssignments = directors.map(
    (
      { contactContext, assignmentId, deliveryContactVersionId, email },
      index,
    ) => ({
      ...requiredDirectors[index],
      contactRecordId: contactContext.contactRecordId,
      contactRevisionId: contactContext.contactRevisionId,
      evidenceVersionId: contactContext.evidenceVersionId,
      assignmentId,
      deliveryContactVersionId,
      email,
    }),
  );
  const plan: EnvelopePlan = {
    purpose: "signing",
    documents: documents.map(({ documentId }) => ({
      id: documentId,
      pageCount: 1,
    })),
    recipients: directors.map(({ assignmentId }) => ({
      id: assignmentId,
      role: "signer",
    })),
    routing:
      routingKind === "serial"
        ? {
            kind: "serial",
            recipientIds: [
              directors[1].assignmentId,
              directors[0].assignmentId,
            ],
          }
        : { kind: "parallel" },
    fields: directors.map(({ assignmentId }, index) => ({
      id: id(20 + index),
      kind: "signature",
      recipientId: assignmentId,
      documentId: documents[index].documentId,
      page: 1,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    })),
  };
  const grants = directors.flatMap(({ assignmentId: recipientId }, index) =>
    (mode === "sealed" ? documents : [documents[index]]).map((document) => ({
      ...document,
      recipientId,
      access: "preview-and-download",
    })),
  );
  return {
    asOf,
    approval: {
      ...approvalIdentity,
      status: "pending",
      requiredDirectors,
      documents,
    },
    currentDirectors: directors.map(
      ({ appointment, contactContext, email }) => ({
        appointment,
        contact: authenticateContact(contactContext, email),
      }),
    ),
    review: {
      ...approvalIdentity,
      ...reviewIdentity,
      directorAssignments,
      grantReview: {
        plan,
        mode,
        reviewedDocuments: documents.map((document) => ({
          ...document,
          privileged: false,
        })),
        grants,
      },
    },
    proposedAssignments: {
      ...reviewIdentity,
      mode,
      signers: directors.map(
        ({ assignmentId, deliveryContactVersionId, email }, index) => ({
          assignmentId,
          deliveryContactVersionId,
          email,
          serialSlot: routingKind === "serial" ? 2 - index : null,
        }),
      ),
    },
  };
}

type Fixture = ReturnType<typeof fixture>;

describe("checkDirectorRoster", () => {
  it.each(["parallel", "serial"] as const)(
    "matches both signing modes in %s routing without exposing private evidence",
    (routing) => {
      for (const mode of ["standard", "sealed"] as const) {
        const input = fixture(routing, mode);
        input.currentDirectors.reverse();
        input.review.directorAssignments.reverse();
        input.proposedAssignments.signers.reverse();
        input.approval.documents.reverse();

        const before = JSON.stringify(input);
        expect(checkDirectorRoster(input)).toEqual({ success: true });
        expect(JSON.stringify(input)).toBe(before);
      }
    },
  );

  it("allows key rotation for the same contact revision", () => {
    const input = fixture();
    const live = input.currentDirectors[0];
    const { email, ...context } = live.contact;
    live.contact = authenticateContact({ ...context, keyVersion: 2 }, email);
    expect(checkDirectorRoster(input)).toEqual({ success: true });
  });

  const approvalCases: [string, (input: Fixture) => void][] = [
    [
      "a different company",
      (input) => {
        input.review.companyId = id(500);
      },
    ],
    [
      "a different approval",
      (input) => {
        input.review.approvalId = id(500);
      },
    ],
    [
      "a different subject",
      (input) => {
        input.review.subjectId = id(500);
      },
    ],
    [
      "a stale approval revision",
      (input) => {
        input.review.approvalRevisionId = id(500);
      },
    ],
  ];

  it.each(approvalCases)("rejects %s", (_, change) => {
    const input = fixture();
    change(input);
    expect(checkDirectorRoster(input)).toEqual({
      success: false,
      code: "approval_mismatch",
    });
  });

  const rosterCases: [string, (input: Fixture) => void][] = [
    [
      "a nonpending approval",
      (input) => {
        input.approval.status = "closed";
      },
    ],
    [
      "a repeated requirement",
      (input) => {
        input.approval.requiredDirectors[1] =
          input.approval.requiredDirectors[0];
      },
    ],
    [
      "a missing requirement",
      (input) => {
        input.approval.requiredDirectors.pop();
      },
    ],
    [
      "an extra current director",
      (input) => {
        input.currentDirectors.push(input.currentDirectors[0]);
      },
    ],
    [
      "a duplicate current appointment",
      (input) => {
        input.currentDirectors[1] = input.currentDirectors[0];
      },
    ],
    [
      "a director outside the required roster",
      (input) => {
        input.currentDirectors[0].appointment.id = id(500);
      },
    ],
    [
      "an appointment for a different person",
      (input) => {
        input.currentDirectors[0].appointment.person_id = id(500);
      },
    ],
    [
      "an officer in place of a director",
      (input) => {
        input.currentDirectors[0].appointment.kind = "officer";
      },
    ],
    [
      "an appointment in a different company",
      (input) => {
        input.currentDirectors[0].appointment.company_id = id(500);
      },
    ],
    [
      "an appointment changed by one microsecond",
      (input) => {
        input.currentDirectors[0].appointment.updated_at =
          "2027-12-29T12:03:04.123457+00:00";
      },
    ],
    [
      "a different reviewed appointment version",
      (input) => {
        input.review.directorAssignments[0].appointmentUpdatedAt =
          "2027-12-27T00:00:00Z";
      },
    ],
    [
      "a date before the term",
      (input) => {
        input.asOf = "2028-02-28";
      },
    ],
    [
      "a date after the inclusive end",
      (input) => {
        input.asOf = "2028-03-01";
      },
    ],
    [
      "an impossible calendar date",
      (input) => {
        input.asOf = "2027-02-29";
      },
    ],
    [
      "a timestamp instead of a civil date",
      (input) => {
        input.asOf = "2028-02-29T00:00:00Z";
      },
    ],
  ];

  it.each(rosterCases)("denies %s", (_, change) => {
    const input = fixture();
    change(input);
    expect(checkDirectorRoster(input).success).toBe(false);
  });

  const contactCases: [string, Partial<DirectorContactContext>][] = [
    [
      "a different contact record with the same email",
      { contactRecordId: id(501) },
    ],
    [
      "a newer contact revision with the same email",
      { contactRevisionId: id(502) },
    ],
    ["a different evidence source", { evidenceVersionId: id(503) }],
    ["a contact from another company", { companyId: id(504) }],
    ["a contact for another person", { personId: id(505) }],
  ];

  it.each(contactCases)("denies %s", (_, changedContext) => {
    const input = fixture();
    const live = input.currentDirectors[0];
    const { email, ...context } = live.contact;
    live.contact = authenticateContact(
      { ...context, ...changedContext },
      email,
    );
    expect(checkDirectorRoster(input)).toEqual({
      success: false,
      code: "roster_mismatch",
    });
  });

  it("rejects a structurally identical unauthenticated contact", () => {
    const input = fixture();
    const live = input.currentDirectors[0];
    live.contact = { ...live.contact };
    expect(checkDirectorRoster(input)).toEqual({
      success: false,
      code: "roster_mismatch",
    });
  });

  it("rejects two independently opened spellings of the same mailbox", () => {
    const input = fixture();
    const live = input.currentDirectors[1];
    const email = input.currentDirectors[0].contact.email.toLowerCase();
    const { email: currentEmail, ...context } = live.contact;
    expect(currentEmail).not.toBe(email);
    live.contact = authenticateContact(context, email);
    input.review.directorAssignments[1].email = email;
    input.proposedAssignments.signers[1].email = email;
    expect(checkDirectorRoster(input)).toEqual({
      success: false,
      code: "roster_mismatch",
    });
  });

  const assignmentCases: [string, (input: Fixture) => void][] = [
    [
      "another company's delivery assignments",
      (input) => {
        input.proposedAssignments.companyId = id(600);
      },
    ],
    [
      "a different envelope",
      (input) => {
        input.proposedAssignments.envelopeId = id(600);
      },
    ],
    [
      "a historical review",
      (input) => {
        input.proposedAssignments.reviewRevisionId = id(600);
      },
    ],
    [
      "a different delivery mode",
      (input) => {
        input.proposedAssignments.mode = "sealed";
      },
    ],
    [
      "a duplicate assignment",
      (input) => {
        input.proposedAssignments.signers[1] =
          input.proposedAssignments.signers[0];
      },
    ],
    [
      "a missing reviewed assignment",
      (input) => {
        input.review.directorAssignments.pop();
      },
    ],
    [
      "an unreviewed assignment ID",
      (input) => {
        input.proposedAssignments.signers[0].assignmentId = id(600);
      },
    ],
    [
      "a substituted delivery contact version",
      (input) => {
        input.proposedAssignments.signers[0].deliveryContactVersionId = id(600);
      },
    ],
    [
      "a case-only mailbox edit",
      (input) => {
        const signer = input.proposedAssignments.signers[0];
        signer.email = signer.email.toLowerCase();
      },
    ],
    [
      "swapped delivery mailboxes",
      (input) => {
        const [first, second] = input.proposedAssignments.signers;
        [first.email, second.email] = [second.email, first.email];
      },
    ],
    [
      "swapped reviewed assignment IDs",
      (input) => {
        const [first, second] = input.review.directorAssignments;
        [first.assignmentId, second.assignmentId] = [
          second.assignmentId,
          first.assignmentId,
        ];
      },
    ],
    [
      "swapped serial slots",
      (input) => {
        const [first, second] = input.proposedAssignments.signers;
        [first.serialSlot, second.serialSlot] = [
          second.serialSlot,
          first.serialSlot,
        ];
      },
    ],
  ];

  it.each(assignmentCases)(
    "rejects %s during delivery assignment comparison",
    (_, change) => {
      const input = fixture("serial");
      change(input);
      expect(checkDirectorRoster(input).success).toBe(false);
    },
  );

  it("rejects swapped reviewed contacts and delivery mailboxes", () => {
    const input = fixture();
    const [first, second] = input.review.directorAssignments;
    for (const key of [
      "contactRecordId",
      "contactRevisionId",
      "evidenceVersionId",
      "email",
    ] as const) {
      [first[key], second[key]] = [second[key], first[key]];
    }
    input.proposedAssignments.signers[0].email = first.email;
    input.proposedAssignments.signers[1].email = second.email;
    expect(checkDirectorRoster(input)).toEqual({
      success: false,
      code: "roster_mismatch",
    });
  });

  const documentCases: [string, (input: Fixture) => void][] = [
    [
      "a stale approved source version",
      (input) => {
        input.approval.documents[0] = {
          ...input.approval.documents[0],
          documentVersionId: id(700),
        };
      },
    ],
    [
      "an omitted source version",
      (input) => {
        input.approval.documents.pop();
      },
    ],
    [
      "an extra source version",
      (input) => {
        input.approval.documents.push({
          documentId: id(700),
          documentVersionId: id(701),
        });
      },
    ],
    [
      "a repeated source binding",
      (input) => {
        input.approval.documents[1] = input.approval.documents[0];
      },
    ],
    [
      "a privileged source",
      (input) => {
        input.review.grantReview.reviewedDocuments[0].privileged = true;
      },
    ],
    [
      "a version substitution in a grant",
      (input) => {
        input.review.grantReview.grants[0].documentVersionId = id(700);
      },
    ],
    [
      "an absent grant",
      (input) => {
        input.review.grantReview.grants.pop();
      },
    ],
    [
      "viewer-only secure send",
      (input) => {
        const plan = input.review.grantReview.plan;
        plan.purpose = "secure-send";
        plan.recipients.forEach((recipient) => {
          recipient.role = "viewer";
        });
        plan.fields = [];
      },
    ],
  ];

  it.each(documentCases)(
    "rejects %s during document grant comparison",
    (_, change) => {
      const input = fixture();
      change(input);
      expect(checkDirectorRoster(input)).toEqual({
        success: false,
        code: "document_mismatch",
      });
    },
  );

  it("rejects extra data, accessors and proxies without reading them", () => {
    const input = fixture();
    const marker = "private-test-marker";
    let reads = 0;
    const cases = [
      { ...input, unexpected: marker },
      { ...input, approval: { ...input.approval, unexpected: marker } },
      {
        ...input,
        get currentDirectors() {
          reads++;
          return input.currentDirectors;
        },
      },
      {
        ...input,
        review: {
          ...input.review,
          grantReview: new Proxy(input.review.grantReview, {
            ownKeys() {
              reads++;
              return [];
            },
          }),
        },
      },
      { ...input, currentDirectors: new Array(2) },
    ];
    for (const candidate of cases) {
      expect(checkDirectorRoster(candidate)).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
    expect(reads).toBe(0);
  });
});
