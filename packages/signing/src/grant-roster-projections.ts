// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "./envelope-plan.ts";
import {
  grantOcfIdMaxLength,
  grantOcfIdSchema,
} from "./grant-signing-coverage.ts";
import {
  reviewInstantSchema,
  reviewUuidSchema as id,
  snapshot,
} from "./review-commitment-projections.ts";
import { signingMailboxSchema } from "./signing-mailbox.ts";

const company = { companyId: id };
const party = {
  ...company,
  role: z.enum(["holder", "issuer", "other"]),
  partyId: grantOcfIdSchema,
};
const document = z.strictObject({
  documentId: id,
  documentVersionId: id,
});
const grantScope = { ...party, instrument: document };
const contact = z.strictObject({
  ...company,
  personId: id,
  mailboxBindingId: id,
  contactRecordId: id,
  contactRevisionId: id,
  evidenceVersionId: id,
});
const authorityVersion = {
  recordId: id,
  version: reviewInstantSchema,
  evidenceDocumentId: id,
  evidenceVersionId: id,
};
const authorityIdentity = { ...company, ...authorityVersion };
const legalName = z.string().min(1).max(grantOcfIdMaxLength);
const liveParty = z.strictObject({
  requirement: z.strictObject({
    ...grantScope,
    assignmentId: id,
    principalId: id,
    personId: id,
    organizationId: id.nullable(),
    requiresInstrumentSignature: z.boolean(),
  }),
  // Current company-scoped link to either the individual or the organization.
  party: z.strictObject({
    ...party,
    stakeholderRowId: id.nullable(),
    selfPersonId: id.nullable(),
    organizationId: id.nullable(),
    state: z.literal("current"),
  }),
  person: z.strictObject({
    ...company,
    personId: id,
    legalName,
    state: z.literal("current"),
  }),
  organization: z
    .strictObject({
      ...company,
      organizationId: id,
      state: z.literal("current"),
    })
    .nullable(),
  authority: z
    .strictObject({
      ...grantScope,
      ...authorityIdentity,
      kind: z.enum(["appointment", "delegation"]),
      personId: id,
      organizationId: id,
      validFrom: reviewInstantSchema,
      expiresAt: reviewInstantSchema.nullable(),
      state: z.literal("current"),
    })
    .nullable(),
  authorityEvidence: z
    .strictObject({ ...authorityIdentity, state: z.literal("eligible") })
    .nullable(),
  contact: contact.extend({
    state: z.literal("current"),
    keyVersion: z.int().positive(),
    wrappedContact: z.unknown(),
  }),
  contactEvidence: contact.extend({ state: z.literal("eligible") }),
});

// The independently selected holder binding returned by T274.
const postedHolder = z.strictObject({
  ...company,
  stakeholderId: grantOcfIdSchema,
  stakeholderRowId: id,
  personId: id,
  instrument: z.strictObject({
    document_id: id,
    document_version_id: id,
  }),
  contactRecordId: id,
  contactRevisionId: id,
  contactEvidenceVersionId: id,
  mailboxBindingId: id,
  authority: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("self"), organizationId: z.null() }),
    z.strictObject({
      kind: z.enum(["appointment", "delegation"]),
      organizationId: id,
      ...authorityVersion,
      expiresAt: reviewInstantSchema.nullable(),
    }),
  ]),
});

const liveRoster = z.strictObject({
  asOf: reviewInstantSchema,
  parties: z.array(liveParty).min(1).max(envelopePlanLimits.recipients),
  sources: z
    .array(
      document.extend({
        ...company,
        kind: z.enum(["instrument", "corporate-consent"]),
        workspaceScope: z.literal("equity"),
        privileged: z.literal(false),
        state: z.literal("eligible"),
      }),
    )
    .length(2),
  postedRecipient: z
    .strictObject({
      packetSha256: z.string().regex(/^[0-9a-f]{64}$/),
      holder: postedHolder,
      legalName,
      email: signingMailboxSchema,
    })
    .nullable(),
});

const stringLimits = new Map(
  ["partyId", "stakeholderId", "legalName"].map((key) => [
    key,
    grantOcfIdMaxLength,
  ]),
);

export function readLiveGrantRoster(input: unknown) {
  return liveRoster.parse(
    snapshot(input, 0, {
      remainingVisits: 8_192,
      allowBooleans: true,
      maxArrayLength: envelopePlanLimits.recipients,
      maxStringLength: 512,
      stringLimits,
    }),
  );
}
