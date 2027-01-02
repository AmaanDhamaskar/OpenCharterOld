// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  grantOcfIdMaxLength,
  grantOcfIdSchema,
  projectCheckedGrantSigningCoverage,
} from "./grant-signing-coverage.ts";
import type { readReviewAssignmentProjection } from "./review-assignment-commitment.ts";
import {
  isRecord,
  readData,
  reviewAuthoritySchema,
  reviewInstantSchema,
  reviewScopeSchema,
  reviewSequenceSchema,
  reviewUuidSchema,
  sameScope,
  snapshot,
  type ReviewProjection,
} from "./review-commitment-projections.ts";
import { authorityTuple } from "./review-consent-link.ts";

const originStringLimits = new Map<string, number>(
  ["transactionId", "securityId", "issuerId", "stakeholderId"].map((key) => [
    key,
    grantOcfIdMaxLength,
  ]),
);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const ledgerRevision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const grantScope = reviewScopeSchema.extend({
  purpose: z.literal("signing"),
  mode: z.literal("standard"),
});
const source = z.strictObject({
  documentId: reviewUuidSchema,
  documentVersionId: reviewUuidSchema,
});
const commonBinding = {
  scope: grantScope,
  ledgerRevision,
  cutoff: reviewInstantSchema,
  sourceReviewer: reviewAuthoritySchema,
  transactionId: grantOcfIdSchema,
  securityId: grantOcfIdSchema,
  issuerId: grantOcfIdSchema,
  stakeholderRowId: reviewUuidSchema,
  stakeholderId: grantOcfIdSchema,
  sources: z.strictObject({ instrument: source, corporateConsent: source }),
};
const originSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("posted-equity-grant"),
    binding: z.strictObject({
      ...commonBinding,
      issuanceRowId: reviewUuidSchema,
      postingId: reviewUuidSchema,
      packet: z.strictObject({
        schemaVersion: z.literal(1),
        action: z.literal("request_grant_signature"),
        sha256,
      }),
    }),
  }),
  z.strictObject({
    kind: z.literal("pending-equity-grant"),
    binding: z.strictObject({
      ...commonBinding,
      grantId: reviewUuidSchema,
      grantRevisionId: reviewUuidSchema,
      grantRevisionNumber: reviewSequenceSchema,
      nativeSourceSha256: sha256,
    }),
  }),
]);

type Origin = z.output<typeof originSchema>;
type Assignment = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>;

export function grantReviewOriginTuple(origin: Origin) {
  const {
    ledgerRevision,
    cutoff,
    sourceReviewer,
    transactionId,
    securityId,
    issuerId,
    stakeholderRowId,
    stakeholderId,
  } = origin.binding;
  const common = [
    origin.kind,
    ledgerRevision,
    cutoff,
    authorityTuple(sourceReviewer),
  ];
  const identities = [
    transactionId,
    securityId,
    issuerId,
    stakeholderRowId,
    stakeholderId,
  ];
  if (origin.kind === "posted-equity-grant") {
    const { issuanceRowId, postingId, packet } = origin.binding;
    return [
      ...common,
      issuanceRowId,
      postingId,
      ...identities,
      [packet.schemaVersion, packet.action, packet.sha256],
    ];
  }
  const { grantId, grantRevisionId, grantRevisionNumber, nativeSourceSha256 } =
    origin.binding;
  return [
    ...common,
    grantId,
    grantRevisionId,
    grantRevisionNumber,
    ...identities,
    nativeSourceSha256,
  ];
}

function validIdentifiers(origin: Origin) {
  const {
    transactionId,
    securityId,
    issuerId,
    stakeholderId,
    stakeholderRowId,
  } = origin.binding;
  // M2 requires distinct OCF object IDs and reserves security IDs alongside them.
  const ocfIds = [transactionId, securityId, issuerId, stakeholderId];
  return (
    new Set(ocfIds).size === ocfIds.length &&
    // Both row IDs refer to distinct objects in the same scoped OCF table.
    (origin.kind !== "posted-equity-grant" ||
      origin.binding.issuanceRowId !== stakeholderRowId)
  );
}

export function parseGrantReviewOrigin(value: unknown) {
  return originSchema.parse(
    snapshot(value, 0, {
      remainingVisits: 128,
      maxStringLength: 256,
      stringLimits: originStringLimits,
    }),
  );
}

export function projectGrantReviewLink(
  linkInput: unknown,
  selectedOrigin: unknown,
  { terms, linkInventory }: ReviewProjection,
  assignment: Assignment,
) {
  if (
    terms.purpose !== "signing" ||
    terms.mode !== "standard" ||
    terms.consentApprovalRevisionId !== null ||
    !isRecord(linkInput) ||
    Reflect.ownKeys(linkInput).length !== 3
  ) {
    return undefined;
  }
  const origin = parseGrantReviewOrigin({
    kind: readData(linkInput, "kind"),
    binding: readData(linkInput, "binding"),
  });
  const selected = parseGrantReviewOrigin(selectedOrigin);
  const [inventoryLink] = linkInventory.links;
  const expectedId =
    origin.kind === "posted-equity-grant"
      ? origin.binding.issuanceRowId
      : origin.binding.grantRevisionId;
  if (
    !inventoryLink ||
    inventoryLink.kind !== origin.kind ||
    inventoryLink.originId !== expectedId ||
    !sameScope(origin.binding.scope, terms) ||
    !sameScope(selected.binding.scope, terms) ||
    !validIdentifiers(origin)
  ) {
    return undefined;
  }

  const coordinates = grantReviewOriginTuple(origin);
  if (
    JSON.stringify(coordinates) !==
    JSON.stringify(grantReviewOriginTuple(selected))
  ) {
    return undefined;
  }
  const coverage = projectCheckedGrantSigningCoverage(
    readData(linkInput, "coverage"),
    assignment,
    selected.binding,
  );
  if (!coverage.success) {
    return undefined;
  }
  const [instrument, consent] = coverage.sources;
  for (const sources of [origin.binding.sources, selected.binding.sources]) {
    if (
      instrument[1] !== sources.instrument.documentId ||
      instrument[2] !== sources.instrument.documentVersionId ||
      consent[1] !== sources.corporateConsent.documentId ||
      consent[2] !== sources.corporateConsent.documentVersionId
    ) {
      return undefined;
    }
  }
  return {
    tuple: [...coordinates, coverage.sources, coverage.parties],
    projection: { origin, coverage },
  };
}
