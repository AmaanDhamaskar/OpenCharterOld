// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import { readReviewAssignmentProjection } from "./review-assignment-commitment.ts";
import {
  isRecord,
  readData,
  reviewInstantSchema,
  sameScope,
} from "./review-commitment-projections.ts";

const id = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
// Match M2 OCF_VALIDATION_LIMITS.stringLength without a package dependency.
export const grantOcfIdMaxLength = 16_384;
export const grantOcfIdSchema = z.string().min(1).max(grantOcfIdMaxLength);
const ocfIdKeys = new Set(["issuerId", "stakeholderId", "partyId"]);
const scope = {
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: z.int().min(1).max(2_147_483_647),
  purpose: z.literal("signing"),
  mode: z.literal("standard"),
};
const grantScope = {
  ...scope,
  cutoff: reviewInstantSchema,
  issuerId: grantOcfIdSchema,
  stakeholderId: grantOcfIdSchema,
};
const reference = { documentId: id, documentVersionId: id };
const source = {
  kind: z.enum(["instrument", "corporate-consent"]),
  ...reference,
};
const selectedSource = z.strictObject({
  ...source,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents).nullable(),
});
const authoritativeSource = z.strictObject({
  ...source,
  companyId: id,
  privileged: z.literal(false),
});
const party = {
  role: z.enum(["holder", "issuer", "other"]),
  partyId: grantOcfIdSchema,
  personId: id,
  organizationId: id.nullable(),
  authority: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("self"),
      recordId: z.null(),
      version: z.null(),
      evidenceDocumentId: z.null(),
      evidenceVersionId: z.null(),
    }),
    z.strictObject({
      kind: z.enum(["appointment", "delegation"]),
      recordId: id,
      version: reviewInstantSchema,
      evidenceDocumentId: id,
      evidenceVersionId: id,
    }),
  ]),
  contactRecordId: id,
  contactRevisionId: id,
  contactEvidenceVersionId: id,
  assignmentId: id,
  deliveryContactVersionId: id,
  requiresInstrumentSignature: z.boolean(),
};
const selectedParty = z.strictObject(party);
const authoritativeParty = z.strictObject({
  ...party,
  companyId: id,
  principalId: id,
  mailboxBindingId: id,
  instrument: z.strictObject(reference),
  expiresAt: reviewInstantSchema.nullable(),
});
const inputSchema = z.strictObject({
  selected: z.strictObject({
    ...grantScope,
    sources: z.array(selectedSource).length(2),
    parties: z.array(selectedParty).min(1).max(envelopePlanLimits.recipients),
  }),
  authoritative: z.strictObject({
    ...grantScope,
    sources: z.array(authoritativeSource).length(2),
    parties: z
      .array(authoritativeParty)
      .min(1)
      .max(envelopePlanLimits.recipients),
  }),
});

type Input = z.output<typeof inputSchema>;
type Reference = z.output<typeof authoritativeSource>;
type SelectedSource = z.output<typeof selectedSource>;
type SelectedParty = z.output<typeof selectedParty>;
type AuthoritativeParty = z.output<typeof authoritativeParty>;
type Assignments = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>;

const invalid = Object.freeze({
  success: false,
  code: "invalid_input",
} as const);

function snapshot(
  value: unknown,
  depth = 0,
  budget = { remaining: 5_000 },
  maxStringLength = 256,
): unknown {
  budget.remaining -= 1;
  if (depth <= 6 && budget.remaining >= 0) {
    if (
      value === null ||
      typeof value === "boolean" ||
      (typeof value === "string" && value.length <= maxStringLength) ||
      (typeof value === "number" &&
        Number.isSafeInteger(value) &&
        !Object.is(value, -0))
    ) {
      return value;
    }
    if (
      !types.isProxy(value) &&
      Array.isArray(value) &&
      Object.getPrototypeOf(value) === Array.prototype &&
      value.length <= envelopePlanLimits.recipients &&
      Reflect.ownKeys(value).length === value.length + 1
    ) {
      return Array.from({ length: value.length }, (_, index) =>
        snapshot(readData(value, String(index)), depth + 1, budget),
      );
    }
    if (isRecord(value)) {
      const keys = Reflect.ownKeys(value);
      if (keys.length <= 16) {
        return Object.fromEntries(
          keys.map((key) => {
            if (typeof key !== "string" || !/^[a-zA-Z]{1,32}$/.test(key)) {
              throw new Error("Invalid grant signing projection.");
            }
            return [
              key,
              snapshot(
                readData(value, key),
                depth + 1,
                budget,
                ocfIdKeys.has(key) ? grantOcfIdMaxLength : undefined,
              ),
            ];
          }),
        );
      }
    }
  }
  throw new Error("Invalid grant signing projection.");
}

function sameDocument(
  left: Pick<Reference, "documentId" | "documentVersionId">,
  right: Pick<Reference, "documentId" | "documentVersionId">,
) {
  return (
    left.documentId === right.documentId &&
    left.documentVersionId === right.documentVersionId
  );
}

function matchSource(
  { selected, authoritative }: Input,
  assignments: Assignments,
  kind: SelectedSource["kind"],
) {
  const source = selected.sources.find((row) => row.kind === kind);
  const expected = authoritative.sources.find((row) => row.kind === kind);
  if (
    !source ||
    !expected ||
    expected.companyId !== selected.companyId ||
    !sameDocument(source, expected)
  ) {
    return undefined;
  }

  const document = assignments.documents.find(
    (row) =>
      row.documentId === source.documentId ||
      row.documentVersionId === source.documentVersionId,
  );
  if (source.documentSlot === null) {
    return kind === "corporate-consent" && !document ? source : undefined;
  }
  return document &&
    document.documentSlot === source.documentSlot &&
    sameDocument(document, source) &&
    assignments.grantReview.grants.some((grant) => sameDocument(grant, source))
    ? source
    : undefined;
}

function sourceTuple(source: SelectedSource) {
  return Object.freeze([
    source.kind,
    source.documentId,
    source.documentVersionId,
    source.documentSlot,
  ] as const);
}

function partyTuple(party: SelectedParty) {
  return Object.freeze([
    party.role,
    party.partyId,
    party.personId,
    party.organizationId,
    party.authority.kind,
    party.authority.recordId,
    party.authority.version,
    party.authority.evidenceDocumentId,
    party.authority.evidenceVersionId,
    party.contactRecordId,
    party.contactRevisionId,
    party.contactEvidenceVersionId,
    party.assignmentId,
    party.deliveryContactVersionId,
    party.requiresInstrumentSignature,
  ] as const);
}

function validParty(
  party: AuthoritativeParty,
  selected: Input["selected"],
  instrument: SelectedSource,
) {
  if (
    party.companyId !== selected.companyId ||
    !sameDocument(party.instrument, instrument) ||
    (party.expiresAt !== null && party.expiresAt <= selected.cutoff) ||
    (party.organizationId === null) !== (party.authority.kind === "self")
  ) {
    return false;
  }
  switch (party.role) {
    case "holder":
      return (
        party.partyId === selected.stakeholderId &&
        party.requiresInstrumentSignature
      );
    case "issuer":
      return (
        party.partyId === selected.issuerId && party.organizationId !== null
      );
    case "other":
      return (
        party.partyId !== selected.issuerId &&
        party.partyId !== selected.stakeholderId
      );
  }
}

function matchParties(
  { selected, authoritative }: Input,
  assignments: Assignments,
  instrument: SelectedSource,
) {
  const { plan, grants } = assignments.grantReview;
  const expected = new Map(
    authoritative.parties.map((party) => [party.assignmentId, party]),
  );
  if (
    selected.parties.length !== assignments.assignments.length ||
    expected.size !== authoritative.parties.length ||
    selected.parties.length !== expected.size ||
    !authoritative.parties.some((party) => party.role === "holder")
  ) {
    return undefined;
  }

  const signers = new Map(
    assignments.assignments.map((row) => [row.assignmentId, row]),
  );
  const instrumentGrants = new Set(
    grants
      .filter((grant) => sameDocument(grant, instrument))
      .map((grant) => grant.recipientId),
  );
  // T78 binds plan fields to their stored row and exact document version.
  const instrumentSigners = new Set(
    plan.fields
      .filter(
        (field) =>
          field.kind === "signature" &&
          field.documentId === instrument.documentId,
      )
      .map((field) => field.recipientId),
  );

  const partiesById = new Map<string, SelectedParty>();
  const people = new Set<string>();
  const mailboxes = new Set<string>();
  const contactIds = new Set<string>();
  const authorityIds = new Set<string>();
  const tuples = [];
  const roster = [];
  selected.parties.sort((left, right) =>
    left.assignmentId < right.assignmentId
      ? -1
      : Number(left.assignmentId > right.assignmentId),
  );
  for (const party of selected.parties) {
    const binding = expected.get(party.assignmentId);
    const signer = signers.get(party.assignmentId);
    const previousParty = partiesById.get(party.partyId);
    const tuple = partyTuple(party);
    if (
      !binding ||
      signer?.role !== "signer" ||
      signer.principalId !== binding.principalId ||
      signer.contactVersionId !== party.deliveryContactVersionId ||
      !validParty(binding, selected, instrument) ||
      JSON.stringify(tuple) !== JSON.stringify(partyTuple(binding)) ||
      (previousParty &&
        (previousParty.organizationId !== party.organizationId ||
          (party.organizationId === null &&
            previousParty.personId !== party.personId))) ||
      people.has(party.personId) ||
      mailboxes.has(binding.mailboxBindingId) ||
      (party.authority.recordId !== null &&
        authorityIds.has(party.authority.recordId)) ||
      (party.requiresInstrumentSignature &&
        (!instrumentGrants.has(party.assignmentId) ||
          !instrumentSigners.has(party.assignmentId)))
    ) {
      return undefined;
    }
    for (const id of [
      party.contactRecordId,
      party.contactRevisionId,
      party.deliveryContactVersionId,
    ]) {
      if (contactIds.has(id)) {
        return undefined;
      }
      contactIds.add(id);
    }
    partiesById.set(party.partyId, party);
    people.add(party.personId);
    mailboxes.add(binding.mailboxBindingId);
    if (party.authority.recordId !== null) {
      authorityIds.add(party.authority.recordId);
    }
    expected.delete(party.assignmentId);
    tuples.push(tuple);
    roster.push(
      Object.freeze({
        ...party,
        authority: Object.freeze(party.authority),
        mailboxBindingId: binding.mailboxBindingId,
        expiresAt: binding.expiresAt,
      }),
    );
  }
  return {
    parties: Object.freeze(tuples),
    roster: Object.freeze(roster),
  };
}

/** Project coverage for the same checked assignments used by the review. */
export function projectCheckedGrantSigningCoverage(
  coverageInput: unknown,
  assignments: Assignments,
  origin?: Pick<Input["selected"], "cutoff" | "issuerId" | "stakeholderId">,
) {
  try {
    const input = inputSchema.parse(snapshot(coverageInput));
    const { selected, authoritative } = input;
    if (
      (origin &&
        (selected.cutoff !== origin.cutoff ||
          selected.issuerId !== origin.issuerId ||
          selected.stakeholderId !== origin.stakeholderId)) ||
      !sameScope(selected, assignments.context) ||
      !sameScope(selected, authoritative) ||
      selected.cutoff !== authoritative.cutoff ||
      selected.issuerId !== authoritative.issuerId ||
      selected.stakeholderId !== authoritative.stakeholderId ||
      selected.issuerId === selected.stakeholderId
    ) {
      return invalid;
    }
    const instrument = matchSource(input, assignments, "instrument");
    const consent = matchSource(input, assignments, "corporate-consent");
    if (
      !instrument ||
      !consent ||
      instrument.documentId === consent.documentId ||
      instrument.documentVersionId === consent.documentVersionId
    ) {
      return invalid;
    }

    const bindings = matchParties(input, assignments, instrument);
    if (bindings) {
      return Object.freeze({
        success: true,
        sources: Object.freeze([sourceTuple(instrument), sourceTuple(consent)]),
        ...bindings,
      } as const);
    }
  } catch {
    return invalid;
  }
  return invalid;
}

/** Project the sources and parties for one linked standard signing review. */
export function projectGrantSigningCoverage(
  coverageInput: unknown,
  assignmentInput: unknown,
) {
  const assignments = readReviewAssignmentProjection(assignmentInput);
  const checked =
    assignments &&
    projectCheckedGrantSigningCoverage(coverageInput, assignments);
  return checked?.success
    ? Object.freeze({
        success: true,
        sources: checked.sources,
        parties: checked.parties,
      } as const)
    : invalid;
}
