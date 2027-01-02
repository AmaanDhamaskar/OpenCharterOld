// SPDX-License-Identifier: AGPL-3.0-or-later

import { vi } from "vitest";
import { sealGrantContact, type GrantContactContext } from "./grant-contact.ts";
import { expiry, id, instant } from "./review-commitment.fixture.ts";
import type { grantFixture } from "./review-grant-link.fixture.ts";
import {
  sealSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

type GrantInput = ReturnType<typeof grantFixture>["input"];
type RosterReviewInput = {
  assignment: {
    assignments: Pick<
      GrantInput["assignment"]["assignments"][number],
      "wrappedDeliveryContact"
    >[];
  };
  link: Pick<GrantInput["link"], "binding" | "coverage">;
};

const rosterAsOf = "2027-01-01T05:06:07.123456Z";
export const holderEmail = "Holder@grant.example";
export const issuerEmail = "Issuer@grant.example";

export function protectGrantRosterFixture(
  input: RosterReviewInput,
  grantKey: Uint8Array,
  deliveryKey: Uint8Array,
  options: {
    organization?: boolean;
    duplicate?: boolean;
    deliveryEmail?: string;
  } = {},
) {
  const { binding } = input.link;
  const { authoritative, selected } = input.link.coverage;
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
    asOf: rosterAsOf,
    parties,
    sources: authoritative.sources.map((row) => ({
      ...row,
      workspaceScope: "equity",
      state: "eligible",
    })),
    postedRecipient:
      "packet" in binding
        ? {
            packetSha256: binding.packet.sha256,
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
    live,
    withReplacementHolderContact(contactRevisionId: string) {
      const current = structuredClone(live);
      const { contact, contactEvidence } = current.parties[0];
      const context = {
        companyId: contact.companyId,
        personId: contact.personId,
        mailboxBindingId: contact.mailboxBindingId,
        contactRecordId: contact.contactRecordId,
        contactRevisionId,
        evidenceVersionId: contact.evidenceVersionId,
        keyVersion: contact.keyVersion,
      };
      contact.contactRevisionId = contactRevisionId;
      contact.wrappedContact = sealGrantContact(grantKey, context, holderEmail);
      contactEvidence.contactRevisionId = contactRevisionId;
      if (current.postedRecipient) {
        current.postedRecipient.holder.contactRevisionId = contactRevisionId;
      }
      return current;
    },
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
