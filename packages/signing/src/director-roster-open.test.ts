// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  sealDirectorContact,
  type DirectorContactContext,
} from "./director-contact.ts";
import { checkProtectedDirectorRoster } from "./director-roster-open.ts";
import {
  digest,
  fixture,
  id,
  instant,
  linkedFixture,
  storedReview,
} from "./review-commitment.fixture.ts";
import {
  sealSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const accepted = { success: true };
const rejected = { success: false, code: "director_roster_unavailable" };
const companyKey = Buffer.alloc(32, 3);
const rotatedKey = Buffer.alloc(32, 7);
const mailboxes = ["First.Director@example.invalid", "second@example.invalid"];
const civilDate = "2027-01-01";

type Assignment = ReturnType<
  typeof fixture
>["assignment"]["assignments"][number];

function sealDelivery(row: Assignment, email: string) {
  return sealSigningMetadata(
    companyKey,
    {
      companyId: row.companyId,
      envelopeId: row.envelopeId,
      reviewRevisionId: row.reviewRevisionId,
      mode: row.mode,
      assignmentId: row.assignmentId,
      resourceId: row.contactVersionId,
      purpose: "delivery-contact",
    },
    { purpose: "delivery-contact", email },
  );
}

function setup(
  mode: "standard" | "sealed" = "standard",
  routing: "serial" | "parallel" = "parallel",
  addresses = mailboxes,
) {
  const review = linkedFixture(mode);
  const { context, assignments } = review.assignment;
  if (routing === "serial") {
    review.assignment.review.plan.routing = {
      kind: "serial",
      recipientIds: assignments.map(({ assignmentId }) => assignmentId),
    };
  }
  const projectedAssignments = assignments.map((row, index) => {
    row.routing = routing;
    row.serialSlot = routing === "serial" ? index + 1 : null;
    row.wrappedDeliveryContact = sealDelivery(row, addresses[index]);
    return {
      assignmentId: row.assignmentId,
      principalId: row.principalId,
      serialSlot: row.serialSlot,
      contactVersionId: row.contactVersionId,
      wrappedDeliveryContact: { ...row.wrappedDeliveryContact },
    };
  });
  const live = {
    asOf: civilDate,
    approval: structuredClone(review.link.approval),
    directors: review.link.contacts.map((contact, index) => {
      const { state, ...identity } = contact;
      const binding = { ...identity, keyVersion: 1 };
      return {
        appointment: {
          company_id: context.companyId,
          id: review.link.requirements.requiredDirectors[index].appointmentId,
          person_id: contact.personId,
          kind: "director",
          updated_at: instant,
          starts_on: civilDate,
          ends_on: civilDate,
        },
        contact: {
          state,
          ...binding,
          wrappedContact: sealDirectorContact(
            companyKey,
            binding,
            addresses[index],
          ),
        },
        evidence: {
          companyId: context.companyId,
          evidenceVersionId: contact.evidenceVersionId,
          state: "eligible",
        },
      };
    }),
    sources: review.link.sources.map((source) => ({
      source: structuredClone(source),
      state: "eligible",
    })),
    delivery: { ...context, assignments: projectedAssignments },
  };
  const keys = {
    directorContact({ companyId, keyVersion }: DirectorContactContext) {
      if (companyId === context.companyId) {
        return keyVersion === 1 ? companyKey : rotatedKey;
      }
    },
    deliveryContact(delivery: SigningMetadataContext) {
      if (
        delivery.companyId === context.companyId &&
        delivery.envelopeId === context.envelopeId &&
        delivery.reviewRevisionId === context.reviewRevisionId &&
        delivery.mode === mode &&
        delivery.purpose === "delivery-contact" &&
        assignments.some(
          (row) =>
            row.assignmentId === delivery.assignmentId &&
            row.contactVersionId === delivery.resourceId,
        )
      ) {
        return companyKey;
      }
    },
  };
  return { review, stored: storedReview(review), live, keys };
}

type Scenario = ReturnType<typeof setup>;
type Contact = Scenario["live"]["directors"][number]["contact"];

function resealContact(
  current: Contact,
  changes: Partial<DirectorContactContext>,
  key = companyKey,
): Contact {
  const binding = {
    companyId: current.companyId,
    personId: current.personId,
    contactRecordId: current.contactRecordId,
    contactRevisionId: current.contactRevisionId,
    evidenceVersionId: current.evidenceVersionId,
    keyVersion: current.keyVersion,
    ...changes,
  };
  return {
    state: current.state,
    ...binding,
    wrappedContact: sealDirectorContact(key, binding, mailboxes[0]),
  };
}

function check({ review, stored, live, keys }: Scenario) {
  return checkProtectedDirectorRoster(review, stored, live, keys);
}

describe("protected Governance director roster", () => {
  it.each([
    ["standard", "serial"],
    ["standard", "parallel"],
    ["sealed", "serial"],
    ["sealed", "parallel"],
  ] as const)("rechecks the directors in %s %s", (mode, routing) => {
    const scenario = setup(mode, routing);
    const { live } = scenario;
    live.directors.reverse();
    live.delivery.assignments.reverse();
    live.sources.reverse();
    live.directors[0].appointment.updated_at = instant.replace("Z", "+00:00");
    expect(check(scenario)).toStrictEqual(accepted);
  });

  it("preserves the exact contact binding across company key rotation", () => {
    const scenario = setup("sealed");
    const director = scenario.live.directors[0];
    director.contact = resealContact(
      director.contact,
      { keyVersion: 2 },
      rotatedKey,
    );
    expect(check(scenario)).toStrictEqual(accepted);
    director.contact.keyVersion = 1;
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it.each(["contactRevisionId", "evidenceVersionId"] as const)(
    "rejects the same mailbox authenticated with a changed %s",
    (field) => {
      const scenario = setup();
      const director = scenario.live.directors[0];
      director.contact = resealContact(director.contact, { [field]: id(400) });
      director.evidence.evidenceVersionId = director.contact.evidenceVersionId;
      expect(check(scenario)).toStrictEqual(rejected);
    },
  );

  it("rejects two authenticated addresses that differ only by case", () => {
    const scenario = setup("standard", "parallel", [
      mailboxes[0],
      mailboxes[0].toLowerCase(),
    ]);
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("rejects authentic copies with swapped mailboxes", () => {
    const scenario = setup();
    scenario.review.assignment.assignments.forEach((row, index) => {
      row.wrappedDeliveryContact = sealDelivery(row, mailboxes[1 - index]);
      scenario.live.delivery.assignments[index].wrappedDeliveryContact = {
        ...row.wrappedDeliveryContact,
      };
    });
    scenario.stored = storedReview(scenario.review);
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("rejects wrappers authentic only for the other recipient context", () => {
    const scenario = setup();
    const [first, second] = scenario.review.assignment.assignments;
    [first.wrappedDeliveryContact, second.wrappedDeliveryContact] = [
      second.wrappedDeliveryContact,
      first.wrappedDeliveryContact,
    ];
    scenario.live.delivery.assignments.forEach((row, index) => {
      row.wrappedDeliveryContact = {
        ...scenario.review.assignment.assignments[index].wrappedDeliveryContact,
      };
    });
    scenario.stored = storedReview(scenario.review);
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("pins the exact wrapper for the same mailbox", () => {
    const scenario = setup();
    const row = scenario.review.assignment.assignments[0];
    const replacement = sealDelivery(row, mailboxes[0]);
    scenario.live.delivery.assignments[0].wrappedDeliveryContact = replacement;
    expect(check(scenario)).toStrictEqual(rejected);
    row.wrappedDeliveryContact = replacement;
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("authenticates the actual protected director contact", () => {
    const scenario = setup("sealed");
    const [first, second] = scenario.live.directors;
    first.contact.wrappedContact = second.contact.wrappedContact;
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("requires a linked review and protected projections", () => {
    const { live, keys, review, stored } = setup();
    const unlinked = fixture();
    expect(
      checkProtectedDirectorRoster(
        unlinked,
        storedReview(unlinked),
        live,
        keys,
      ),
    ).toStrictEqual(rejected);
    live.directors[0].contact = {
      ...live.directors[0].contact,
      ...{ email: mailboxes[0] },
    };
    expect(
      checkProtectedDirectorRoster(review, stored, live, keys),
    ).toStrictEqual(rejected);
  });

  const invalidChanges: Record<string, (live: Scenario["live"]) => void> = {
    "withdrawn approval": (live) => {
      live.approval.state = "withdrawn";
    },
    "withdrawn contact": (live) => {
      live.directors[0].contact.state = "withdrawn";
    },
    "stale approval revision": (live) => {
      live.approval.approvalRevisionNumber += 1;
    },
    "stale source version": (live) => {
      live.sources[1].source.documentVersionId = id(400);
    },
    "missing source": (live) => {
      live.sources.pop();
    },
    "ineligible source": (live) => {
      live.sources[1].state = "ineligible";
    },
    "sealed upload mismatch": (live) => {
      live.sources[1].source.sealedUploadId = id(400);
    },
    "sealed version mismatch": (live) => {
      live.sources[1].source.sealedArtifactVersionId = id(400);
    },
    "sealed ciphertext mismatch": (live) => {
      live.sources[1].source.sealedContentBinding = digest(Buffer.alloc(1));
    },
    "stale evidence": (live) => {
      live.directors[1].evidence.evidenceVersionId = id(400);
    },
    "ineligible evidence": (live) => {
      live.directors[1].evidence.state = "ineligible";
    },
    "stale appointment": (live) => {
      live.directors[1].appointment.updated_at = instant.replace(
        "456",
        "457",
      );
    },
    "expired appointment": (live) => {
      live.asOf = "2027-01-02";
    },
    "stale review number": (live) => {
      live.delivery.reviewRevisionNumber += 1;
    },
    "wrong principal": (live) => {
      live.delivery.assignments[0].principalId = id(400);
    },
    "wrong delivery version": (live) => {
      live.delivery.assignments[0].contactVersionId = id(400);
    },
    "wrong serial slot": (live) => {
      live.delivery.assignments[1].serialSlot = 1;
    },
    "missing recipient": (live) => {
      live.delivery.assignments.pop();
    },
  };

  it.each(Object.entries(invalidChanges))("rejects %s", (_label, change) => {
    const scenario = setup("sealed", "serial");
    change(scenario.live);
    expect(check(scenario)).toStrictEqual(rejected);
  });

  it("rejects accessors and contains sensitive resolver errors", () => {
    const scenario = setup();
    let reads = 0;
    const bad = {
      ...scenario.live,
      get directors() {
        reads += 1;
        return scenario.live.directors;
      },
    };
    const { review, stored, keys } = scenario;
    expect(
      checkProtectedDirectorRoster(review, stored, bad, keys),
    ).toStrictEqual(rejected);
    expect(reads).toBe(0);
    scenario.keys.deliveryContact = () => {
      throw new Error(mailboxes[0]);
    };
    expect(check(scenario)).toStrictEqual(rejected);
  });
});
