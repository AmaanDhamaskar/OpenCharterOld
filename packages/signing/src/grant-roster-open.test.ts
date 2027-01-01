// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import { sealGrantContact, type GrantContactContext } from "./grant-contact.ts";
import { checkProtectedGrantRoster } from "./grant-roster-open.ts";
import { expiry, fixture, id, instant } from "./review-commitment.fixture.ts";
import { computeReviewCommitment } from "./review-commitment.ts";
import {
  grantFixture,
  kinds,
  packetSha256,
  type Kind,
} from "./review-grant-link.fixture.ts";
import {
  sealSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const success = { success: true };
const unavailable = { success: false, code: "grant_roster_unavailable" };
const asOf = "2027-01-01T05:06:07.123456Z";
const holderEmail = "Holder@grant.example";
const issuerEmail = "Issuer@grant.example";
let grantKey: Buffer;
let deliveryKey: Buffer;

beforeEach(() => {
  grantKey = generateCompanyKey();
  deliveryKey = generateCompanyKey();
});

afterEach(() => {
  grantKey.fill(0);
  deliveryKey.fill(0);
});

function storedReview(
  input: unknown,
  review: ReturnType<typeof fixture>["review"],
  selectedOrigin?: unknown,
) {
  const checked = computeReviewCommitment(input, selectedOrigin);
  if (!checked.success) throw new Error("Invalid review fixture.");
  const {
    companyId,
    envelopeId,
    mode,
    reviewRevisionId,
    reviewRevisionNumber,
  } = review;
  return {
    companyId,
    envelopeId,
    mode,
    reviewRevisionId,
    reviewRevisionNumber,
    reviewCommitment: checked.commitment,
  };
}

function rosterFixture(
  kind: Kind,
  options: {
    organization?: boolean;
    multiple?: boolean;
    duplicate?: boolean;
    deliveryEmail?: string;
  } = {},
) {
  const { input, selectedOrigin } = grantFixture(
    kind,
    "serial",
    options.multiple ? 3 : 2,
  );
  const { authoritative, selected } = input.link.coverage;
  const { binding } = selectedOrigin;
  const { companyId, envelopeId, reviewRevisionId, mode } = binding.scope;
  const { instrument } = binding.sources;
  if (options.organization) {
    for (const coverage of [selected, authoritative]) {
      Object.assign(coverage.parties[0], {
        organizationId: id(310),
        authority: {
          kind: "delegation",
          recordId: id(311),
          version: instant,
          evidenceDocumentId: id(312),
          evidenceVersionId: id(313),
        },
      });
    }
    authoritative.parties[0].expiresAt = expiry;
  }
  const emails = [
    holderEmail,
    options.duplicate ? holderEmail.toLowerCase() : issuerEmail,
    "Second.Issuer@grant.example",
  ];
  const names = ["Avery Example", "Jordan Example", "Robin Example"];
  const parties = authoritative.parties.map((row, index) => {
    const {
      role,
      partyId,
      personId,
      organizationId,
      assignmentId,
      principalId,
      requiresInstrumentSignature,
    } = row;
    const scope = { companyId, role, partyId, instrument: { ...instrument } };
    const legalName = names[index];
    const identity = {
      companyId,
      recordId: row.authority.recordId,
      version: row.authority.version,
      evidenceDocumentId: row.authority.evidenceDocumentId,
      evidenceVersionId: row.authority.evidenceVersionId,
    };
    const authority =
      row.authority.kind === "self"
        ? null
        : {
            ...scope,
            ...identity,
            kind: row.authority.kind,
            personId,
            organizationId,
            validFrom: instant,
            expiresAt: row.expiresAt,
            state: "current",
          };
    const contact = {
      companyId,
      personId,
      mailboxBindingId: row.mailboxBindingId,
      contactRecordId: row.contactRecordId,
      contactRevisionId: row.contactRevisionId,
      evidenceVersionId: row.contactEvidenceVersionId,
    };
    const contactContext = { ...contact, keyVersion: 12 };
    const deliveryContext = {
      companyId,
      envelopeId,
      reviewRevisionId,
      mode,
      assignmentId,
      resourceId: row.deliveryContactVersionId,
      purpose: "delivery-contact",
    } as const;
    const email = emails[index];
    const deliveryEmail = index === 0 ? options.deliveryEmail : undefined;
    input.assignment.assignments[index].wrappedDeliveryContact =
      sealSigningMetadata(deliveryKey, deliveryContext, {
        purpose: "delivery-contact",
        email: deliveryEmail ?? email,
      });
    const wrappedContact = sealGrantContact(grantKey, contactContext, email);
    return {
      requirement: {
        ...scope,
        assignmentId,
        principalId,
        personId,
        organizationId,
        requiresInstrumentSignature,
      },
      party: {
        companyId,
        role,
        partyId,
        stakeholderRowId: role === "holder" ? binding.stakeholderRowId : null,
        selfPersonId: authority === null ? personId : null,
        organizationId,
        state: "current",
      },
      person: { companyId, personId, legalName, state: "current" },
      organization:
        organizationId === null
          ? null
          : { companyId, organizationId, state: "current" },
      authority,
      authorityEvidence:
        authority === null ? null : { ...identity, state: "eligible" },
      contact: {
        ...contactContext,
        state: "current",
        wrappedContact,
      },
      contactEvidence: { ...contact, state: "eligible" },
    };
  });
  const [holder] = parties;
  const live = {
    asOf,
    parties,
    sources: authoritative.sources.map((row) => ({
      ...row,
      workspaceScope: "equity",
      state: "eligible",
    })),
    postedRecipient:
      kind === "posted-equity-grant"
        ? {
            packetSha256,
            legalName: holder.person.legalName,
            email: holderEmail,
            holder: {
              companyId,
              stakeholderRowId: binding.stakeholderRowId,
              stakeholderId: binding.stakeholderId,
              personId: holder.person.personId,
              instrument: {
                document_id: instrument.documentId,
                document_version_id: instrument.documentVersionId,
              },
              contactRecordId: holder.contact.contactRecordId,
              contactRevisionId: holder.contact.contactRevisionId,
              contactEvidenceVersionId: holder.contact.evidenceVersionId,
              mailboxBindingId: holder.contact.mailboxBindingId,
              authority: holder.authority
                ? {
                    kind: holder.authority.kind,
                    organizationId: holder.authority.organizationId,
                    recordId: holder.authority.recordId,
                    version: holder.authority.version,
                    evidenceDocumentId: holder.authority.evidenceDocumentId,
                    evidenceVersionId: holder.authority.evidenceVersionId,
                    expiresAt: holder.authority.expiresAt,
                  }
                : { kind: "self", organizationId: null },
            },
          }
        : null,
  };
  return {
    input,
    selectedOrigin,
    stored: storedReview(input, input.review, selectedOrigin),
    live,
    keys: {
      grantContact: vi.fn<(context: GrantContactContext) => Uint8Array>(
        () => grantKey,
      ),
      deliveryContact: vi.fn<(context: SigningMetadataContext) => Uint8Array>(
        () => deliveryKey,
      ),
    },
  };
}

type RosterFixture = ReturnType<typeof rosterFixture>;

function check({ input, stored, selectedOrigin, live, keys }: RosterFixture) {
  return checkProtectedGrantRoster(input, stored, selectedOrigin, live, keys);
}

describe.each(kinds)("%s live authority", (kind) => {
  it.each([false, true])(
    "checks the holder and each issuer through v2 (organization %s)",
    (organization) => {
      const roster = rosterFixture(kind, { organization, multiple: true });
      const { live, keys } = roster;
      const [holder] = live.parties;
      live.parties.reverse();
      live.sources.reverse();

      const result = check(roster);
      expect(result).toEqual(success);
      expect(Object.isFrozen(result)).toBe(true);
      expect(keys.grantContact).toHaveBeenCalledTimes(3);
      expect(keys.deliveryContact).toHaveBeenCalledTimes(3);
      expect(keys.grantContact).toHaveBeenCalledWith({
        companyId: holder.contact.companyId,
        personId: holder.contact.personId,
        mailboxBindingId: holder.contact.mailboxBindingId,
        contactRecordId: holder.contact.contactRecordId,
        contactRevisionId: holder.contact.contactRevisionId,
        evidenceVersionId: holder.contact.evidenceVersionId,
        keyVersion: holder.contact.keyVersion,
      });
      expect(keys.deliveryContact).toHaveBeenCalledWith({
        companyId: holder.contact.companyId,
        envelopeId: roster.input.review.envelopeId,
        reviewRevisionId: roster.input.review.reviewRevisionId,
        mode: "standard",
        assignmentId: holder.requirement.assignmentId,
        resourceId: roster.input.assignment.assignments[0].contactVersionId,
        purpose: "delivery-contact",
      });
    },
  );

  const changes: Record<string, (roster: RosterFixture) => void> = {
    "extra row": ({ live }) => {
      live.parties.push(structuredClone(live.parties[0]));
    },
    "missing row": ({ live }) => {
      live.parties.pop();
    },
    "duplicate assignment": ({ live }) => {
      const [holder, issuer] = live.parties;
      issuer.requirement.assignmentId = holder.requirement.assignmentId;
    },
    "wrong principal": ({ live }) => {
      live.parties[0].requirement.principalId = id(701);
    },
    "wrong party role": ({ live }) => {
      live.parties[1].requirement.role = "other";
    },
    "wrong self identity": ({ live }) => {
      live.parties[0].party.selfPersonId = id(702);
    },
    "changed organization": ({ live }) => {
      live.parties[1].party.organizationId = id(703);
    },
    "missing representative organization": ({ live }) => {
      live.parties[1].organization = null;
    },
    "retired representative organization": ({ live }) => {
      const { organization } = live.parties[1];
      if (!organization) throw new Error("Missing organization fixture.");
      organization.state = "retired";
    },
    "foreign representative organization": ({ live }) => {
      const { organization } = live.parties[1];
      if (!organization) throw new Error("Missing organization fixture.");
      organization.companyId = id(721);
    },
    "wrong representative organization record": ({ live }) => {
      const { organization } = live.parties[1];
      if (!organization) throw new Error("Missing organization fixture.");
      organization.organizationId = id(722);
    },
    "surplus organization for self signer": ({ live }) => {
      live.parties[0].organization = live.parties[1].organization;
    },
    "withdrawn person": ({ live }) => {
      live.parties[1].person.state = "withdrawn";
    },
    "foreign company": ({ live }) => {
      live.parties[0].person.companyId = id(704);
    },
    "changed execution requirement": ({ live }) => {
      live.parties[1].requirement.requiresInstrumentSignature = false;
    },
    "changed source version": ({ live }) => {
      live.sources[0].documentVersionId = id(705);
    },
    "ineligible source evidence": ({ live }) => {
      live.sources[1].state = "withdrawn";
    },
    "wrong authority scope": ({ live }) => {
      const authority = live.parties[1].authority;
      if (!authority) throw new Error("Missing authority fixture.");
      authority.instrument.documentVersionId = id(706);
    },
    "authority version differs by one microsecond": ({ live }) => {
      const { authority, authorityEvidence } = live.parties[1];
      if (!authority || !authorityEvidence) {
        throw new Error("Missing authority fixture.");
      }
      const version = "2027-01-01T01:02:03.123457Z";
      authority.version = version;
      authorityEvidence.version = version;
    },
    "authority starts after trusted time": ({ live }) => {
      const authority = live.parties[1].authority;
      if (!authority) throw new Error("Missing authority fixture.");
      authority.validFrom = "2027-01-01T05:06:07.123457Z";
    },
    "authority expires at trusted time": ({ live }) => {
      live.asOf = expiry;
    },
    "withdrawn appointment": ({ live }) => {
      const authority = live.parties[1].authority;
      if (!authority) throw new Error("Missing authority fixture.");
      authority.state = "withdrawn";
    },
    "ineligible authority evidence": ({ live }) => {
      const evidence = live.parties[1].authorityEvidence;
      if (!evidence) throw new Error("Missing evidence fixture.");
      evidence.state = "withdrawn";
    },
    "crossed contact evidence": ({ live }) => {
      live.parties[0].contactEvidence = live.parties[1].contactEvidence;
    },
    "changed contact evidence": ({ live }) => {
      const { contact, contactEvidence } = live.parties[0];
      contact.evidenceVersionId = contactEvidence.evidenceVersionId = id(707);
    },
    "stale ledger selection": ({ selectedOrigin }) => {
      selectedOrigin.binding.ledgerRevision = "9007199254740994";
    },
    "clock precedes the cutoff": ({ live }) => {
      live.asOf = "2027-01-01T01:02:03.123455Z";
    },
  };

  it.each(Object.entries(changes))("rejects %s early", (_, change) => {
    const roster = rosterFixture(kind);
    change(roster);
    const result = check(roster);
    expect(result).toEqual(unavailable);
    expect(Object.isFrozen(result)).toBe(true);
    expect(roster.keys.grantContact).not.toHaveBeenCalled();
    expect(roster.keys.deliveryContact).not.toHaveBeenCalled();
  });

  it("rejects crossed authority evidence between representatives", () => {
    const roster = rosterFixture(kind, { multiple: true });
    const [, issuer, secondIssuer] = roster.live.parties;
    issuer.authorityEvidence = secondIssuer.authorityEvidence;
    expect(check(roster)).toEqual(unavailable);
    expect(roster.keys.grantContact).not.toHaveBeenCalled();
  });

  it("rejects duplicate mailboxes and inexact delivery spelling", () => {
    const duplicate = rosterFixture(kind, { duplicate: true });
    expect(check(duplicate)).toEqual(unavailable);
    const mismatched = rosterFixture(kind, {
      deliveryEmail: holderEmail.toLowerCase(),
    });
    expect(check(mismatched)).toEqual(unavailable);
  });

  it("rejects a sealed replacement with the same address", () => {
    const roster = rosterFixture(kind);
    const row = roster.live.parties[0];
    const context = {
      companyId: row.contact.companyId,
      personId: row.contact.personId,
      mailboxBindingId: row.contact.mailboxBindingId,
      contactRecordId: row.contact.contactRecordId,
      contactRevisionId: id(708),
      evidenceVersionId: row.contact.evidenceVersionId,
      keyVersion: row.contact.keyVersion,
    };
    Object.assign(row.contact, context, {
      wrappedContact: sealGrantContact(grantKey, context, holderEmail),
    });
    row.contactEvidence.contactRevisionId = context.contactRevisionId;
    expect(check(roster)).toEqual(unavailable);
    expect(roster.keys.grantContact).not.toHaveBeenCalled();
  });

  it("rejects swapped copies from either protection domain", () => {
    const roster = rosterFixture(kind);
    const [holder, issuer] = roster.live.parties;
    const original = holder.contact.wrappedContact;
    holder.contact.wrappedContact = issuer.contact.wrappedContact;
    expect(check(roster)).toEqual(unavailable);

    holder.contact.wrappedContact = original;
    const { assignments } = roster.input.assignment;
    const { wrappedDeliveryContact } = assignments[1];
    assignments[0].wrappedDeliveryContact = wrappedDeliveryContact;
    expect(check(roster)).toEqual(unavailable);
    // A v2 commitment to misplaced ciphertext still fails authentication.
    const { input, selectedOrigin } = roster;
    roster.stored = storedReview(input, input.review, selectedOrigin);
    expect(check(roster)).toEqual(unavailable);
  });
});

it("reconciles the posted packet with the selected holder", () => {
  for (const change of [
    { email: holderEmail.toLowerCase() },
    { email: issuerEmail },
    { legalName: "Different Example" },
    { packetSha256: "ab".repeat(32) },
  ]) {
    const roster = rosterFixture("posted-equity-grant", { organization: true });
    Object.assign(roster.live.postedRecipient ?? {}, change);
    expect(check(roster)).toEqual(unavailable);
  }
});

it.each([
  { personId: id(201) },
  { contactRecordId: id(731) },
  { contactRevisionId: id(732) },
  { contactEvidenceVersionId: id(733) },
  { mailboxBindingId: id(734) },
  { instrument: { document_id: id(40), document_version_id: id(735) } },
])("rejects a different posted holder binding %j", (change) => {
  const roster = rosterFixture("posted-equity-grant", { organization: true });
  const { postedRecipient } = roster.live;
  if (!postedRecipient) throw new Error("Missing posted recipient fixture.");
  Object.assign(postedRecipient.holder, change);
  expect(check(roster)).toEqual(unavailable);
  expect(roster.keys.grantContact).not.toHaveBeenCalled();
  expect(roster.keys.deliveryContact).not.toHaveBeenCalled();
});

it.each([
  { kind: "appointment" },
  { organizationId: id(736) },
  { recordId: id(737) },
  { version: "2027-01-01T01:02:03.123455Z" },
  { evidenceDocumentId: id(738) },
  { evidenceVersionId: id(739) },
  { expiresAt: null },
])("rejects different posted holder authority %j", (change) => {
  const roster = rosterFixture("posted-equity-grant", { organization: true });
  const { postedRecipient } = roster.live;
  if (!postedRecipient) throw new Error("Missing posted recipient fixture.");
  Object.assign(postedRecipient.holder.authority, change);
  expect(check(roster)).toEqual(unavailable);
  expect(roster.keys.grantContact).not.toHaveBeenCalled();
  expect(roster.keys.deliveryContact).not.toHaveBeenCalled();
});

it("rejects direct v1 use for standard and sealed reviews", () => {
  const { selectedOrigin, live, keys } = rosterFixture("pending-equity-grant");
  for (const mode of ["standard", "sealed"] as const) {
    const input = fixture(mode);
    const stored = storedReview(input, input.review);
    const result = checkProtectedGrantRoster(
      input,
      stored,
      selectedOrigin,
      live,
      keys,
    );
    expect(result).toEqual(unavailable);
  }
  expect(keys.grantContact).not.toHaveBeenCalled();
  expect(keys.deliveryContact).not.toHaveBeenCalled();
});

it("uses only snapshotted review and live fields during key resolution", () => {
  const roster = rosterFixture("posted-equity-grant");
  const { input, live, keys } = roster;
  const [holder, issuer] = live.parties;
  const { assignments } = input.assignment;
  keys.grantContact.mockImplementationOnce((context) => {
    expect(Object.isFrozen(context)).toBe(true);
    issuer.contact.wrappedContact = holder.contact.wrappedContact;
    const { wrappedDeliveryContact } = assignments[1];
    assignments[0].wrappedDeliveryContact = wrappedDeliveryContact;
    Object.assign(live.postedRecipient ?? {}, { email: issuerEmail });
    return grantKey;
  });
  expect(check(roster)).toEqual(success);
  expect(check(roster)).toEqual(unavailable);
});

it("contains resolver errors and rejects accessors", () => {
  const roster = rosterFixture("pending-equity-grant");
  const { live, keys } = roster;
  keys.grantContact.mockImplementationOnce(() => {
    throw new Error(holderEmail);
  });
  expect(check(roster)).toEqual(unavailable);

  const accessor = vi.fn(() => holderEmail);
  Object.defineProperty(live.parties[0].contact, "wrappedContact", {
    enumerable: true,
    get: accessor,
  });
  expect(check(roster)).toEqual(unavailable);
  expect(accessor).not.toHaveBeenCalled();
});
