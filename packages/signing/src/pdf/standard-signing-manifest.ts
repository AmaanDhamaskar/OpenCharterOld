// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { certificateCheckpoint } from "../activation/certificate-change-evidence.ts";
import {
  coherentCheckpoint,
  sameScope as sameCertificateScope,
} from "../activation/certificate-change-history.ts";
import { isCheckedSealQualificationReport } from "../activation/qualification-report.ts";
import { checkProtectedGrantRoster } from "../grant-roster-open.ts";
import { readRecipientJournalProgressSnapshot } from "../recipient-journal-progress.ts";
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
} from "../review-commitment-projections.ts";
import { authorityTuple } from "../review-consent-link.ts";
import { grantReviewOriginTuple } from "../review-grant-link.ts";
import { digestSigningEvent } from "../signing-events.ts";
import { readRecheckedGrantInstrumentFields } from "./grant-instrument-fields.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PDF_SEAL_PROFILE_V1 } from "./seal-reservation.ts";
import { matchesFrozenHistory } from "./standard-signing-mark-drawing.ts";
import {
  readLiveGrantSigningSet,
  readLiveStandardSigningSet,
} from "./standard-signing-set.ts";

const maxJournalCount = 32_768;
const maxManifestBytes = 128 * 1024;
const maxLifetimeMs = 15 * 60 * 1_000;
const unixMs = z.int().nonnegative().max(253_402_300_799_999);
const uuid = reviewUuidSchema;
const digest = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const scope = reviewScopeSchema.extend({
  purpose: z.literal("signing"),
  mode: z.literal("standard"),
  reviewCommitment: digest,
});
const sendDecision = scope.extend({
  action: z.literal("approve_send"),
  administrator: reviewAuthoritySchema,
  decidedAt: reviewInstantSchema,
  operationId: uuid,
  evidenceId: uuid,
  eventSequence: reviewSequenceSchema,
  eventDigest: digest,
});
const freeze = z.strictObject({
  scope,
  attemptId: uuid,
  operationId: uuid,
  sendOperationId: uuid,
  journalCount: z.int().min(1).max(maxJournalCount),
  journalHead: digest,
  finalizationPurpose: z.literal("standard-document-seal"),
  nonce: digest.refine((value) => /[1-9a-f]/.test(value)),
  issuedAtMs: unixMs,
  expiresAtMs: unixMs,
  service: z.strictObject({
    deploymentId: uuid,
    serviceId: uuid,
    serviceVersionId: uuid,
  }),
});
const signingAuthorities = {
  reviewer: reviewAuthoritySchema,
  sender: reviewAuthoritySchema,
};
const grants = z.strictObject({
  ...signingAuthorities,
  governanceReviewer: reviewAuthoritySchema.nullable(),
  governanceAuthor: reviewAuthoritySchema.nullable(),
});
const grantAuthorities = z.strictObject({
  ...signingAuthorities,
  sourceReviewer: reviewAuthoritySchema,
});
const candidate = z.strictObject({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  attemptId: uuid,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  documentId: uuid,
  sourceVersionId: uuid,
  resourceId: uuid,
  ciphertextVersionId: uuid,
  frameSha256: digest,
  fileSha256: digest,
  byteLength: z.int().min(1).max(pdfProcessingLimits.standardBytesPerArtifact),
});
const candidates = z.array(candidate).min(1).max(pdfProcessingLimits.documents);
const certificateQualification = certificateCheckpoint
  .pick({ scope: true, generation: true, recordSha256: true })
  .extend({
    version: certificateCheckpoint.shape.active.unwrap().shape.version,
    certificateSetSha256: digest,
    qualificationReportSha256: digest,
  });

type Live = NonNullable<ReturnType<typeof readLiveStandardSigningSet>>;
type Progress = Extract<
  ReturnType<typeof readRecipientJournalProgressSnapshot>,
  { success: true }
>;
type GrantLive = NonNullable<ReturnType<typeof readLiveGrantSigningSet>>;
type GrantProgress = NonNullable<
  ReturnType<typeof readRecheckedGrantInstrumentFields>
>;
type CheckedProgress = Progress | GrantProgress;
type Records = Readonly<{
  review: unknown;
  storedReview: unknown;
  checkpoint: unknown;
  journal: unknown;
  history: unknown;
  decision: unknown;
  grants: unknown;
  freeze: unknown;
  candidates: unknown;
  certificate: unknown;
  certificateQualification: unknown;
  qualification: unknown;
  runtime: object;
  nowMs: () => number;
}>;
type GrantRecords = Records &
  Readonly<{
    selectedOrigin: unknown;
    submissions: unknown;
    envelopeKey: Uint8Array;
    readCurrentRoster: () => Readonly<{
      input: unknown;
      keys: Parameters<typeof checkProtectedGrantRoster>[4];
    }>;
  }>;
type ManifestInput =
  | { version: 1; live: Live; records: Records }
  | { version: 2; live: GrantLive; records: GrantRecords };

const grantRecordKeys = [
  "selectedOrigin",
  "submissions",
  "envelopeKey",
  "readCurrentRoster",
] as const;
const recordKeys = [
  "review",
  "storedReview",
  "checkpoint",
  "journal",
  "history",
  "decision",
  "grants",
  "freeze",
  "candidates",
  "certificate",
  "certificateQualification",
  "qualification",
  "runtime",
  "nowMs",
  ...grantRecordKeys,
] as const;

const invalid = Object.freeze({
  success: false,
  code: "invalid_standard_manifest",
} as const);

function sameAuthority(
  left: z.output<typeof reviewAuthoritySchema> | null,
  right: z.output<typeof reviewAuthoritySchema> | null,
) {
  return left && right
    ? left.userId === right.userId &&
        left.membershipId === right.membershipId &&
        left.membershipUpdatedAt === right.membershipUpdatedAt
    : left === right;
}

function slotTuples(
  checked: Live["set"]["slots"],
  review: CheckedProgress["review"],
  stored: z.output<typeof candidates>,
  attemptId: string,
  sourceIdentities: readonly string[] = [],
) {
  const { context, documents, grantReview } = review.assignment;
  if (checked.length !== documents.length || stored.length !== checked.length) {
    return undefined;
  }

  const { originalIdentities, renditions } = review;
  const identities = new Set([
    ...sourceIdentities,
    ...documents.flatMap(({ documentId, documentVersionId }) => [
      documentId,
      documentVersionId,
    ]),
    ...originalIdentities.flatMap(({ resourceId, ciphertextVersionId }) => [
      resourceId,
      ciphertextVersionId,
    ]),
    ...renditions.flatMap(({ resourceId, ciphertextVersionId }) => [
      resourceId,
      ciphertextVersionId,
    ]),
  ]);
  const result = [];
  for (const [index, { coverage, pixels, usage }] of checked.entries()) {
    const doc = documents[index];
    const row = stored[index];
    if (
      row.companyId !== context.companyId ||
      row.envelopeId !== context.envelopeId ||
      row.reviewRevisionId !== context.reviewRevisionId ||
      row.attemptId !== attemptId ||
      row.documentSlot !== index + 1 ||
      row.documentSlot !== doc.documentSlot ||
      row.documentSlot !== pixels.documentSlot ||
      row.documentId !== doc.documentId ||
      row.documentId !== pixels.documentId ||
      row.sourceVersionId !== doc.documentVersionId ||
      row.sourceVersionId !== pixels.documentVersionId ||
      pixels.mode !== "standard" ||
      pixels.pages.length !== doc.pageCount ||
      row.byteLength !== usage.bytes ||
      row.fileSha256 !== coverage.fileSha256 ||
      row.resourceId === row.ciphertextVersionId ||
      identities.has(row.resourceId) ||
      identities.has(row.ciphertextVersionId)
    ) {
      return undefined;
    }
    identities.add(row.resourceId);
    identities.add(row.ciphertextVersionId);
    const fields = grantReview.plan.fields.filter(
      ({ documentId }) => documentId === doc.documentId,
    );
    const pages = pixels.pages.map(
      ({ geometry, backgroundSha256, pageSha256, marks }, pageIndex) => {
        const fieldIds = fields
          .filter(({ page }) => page === pageIndex + 1)
          .map(({ id }) => id)
          .sort();
        const checkedIds = marks.map(({ fieldId }) => fieldId).sort();
        if (
          fieldIds.length !== checkedIds.length ||
          fieldIds.some((id, markIndex) => checkedIds[markIndex] !== id)
        ) {
          return undefined;
        }
        return [
          pageIndex + 1,
          geometry.objectNumber,
          geometry.boxesInMillionths.media,
          geometry.boxesInMillionths.crop,
          geometry.boxesInMillionths.view,
          geometry.rotation,
          geometry.pixelWidth,
          geometry.pixelHeight,
          backgroundSha256,
          pageSha256,
          fieldIds,
        ];
      },
    );
    if (pages.some((page) => page === undefined)) return undefined;
    const normalized = renditions[index];
    result.push([
      row.documentSlot,
      row.documentId,
      row.sourceVersionId,
      [
        normalized.resourceId,
        normalized.ciphertextVersionId,
        normalized.frameSha256,
      ],
      [
        row.resourceId,
        row.ciphertextVersionId,
        row.frameSha256,
        row.byteLength,
      ],
      [
        coverage.catalogObjectNumber,
        coverage.fieldObjectNumber,
        coverage.signatureObjectNumber,
        [coverage.signature.start, coverage.signature.end],
        [coverage.reservation.start, coverage.reservation.end],
        coverage.byteRange,
        coverage.coveredSha256,
        coverage.tokenSha256,
        coverage.fileSha256,
      ],
      pages,
    ]);
  }
  return result;
}

function sendMatchesJournal(
  decision: z.output<typeof sendDecision>,
  { events, progress, review }: CheckedProgress,
) {
  const event = events[decision.eventSequence - 1];
  const decided = Date.parse(decision.decidedAt);
  return (
    event?.type === "send_authorized" &&
    event.principalKind === "member" &&
    event.principalId === decision.administrator.membershipId &&
    event.reviewRevisionId === decision.reviewRevisionId &&
    event.sourceCommitment === decision.reviewCommitment &&
    event.evidenceId === decision.evidenceId &&
    digestSigningEvent(event) === decision.eventDigest &&
    decision.decidedAt < review.expiresAt &&
    decision.decidedAt >= decision.administrator.membershipUpdatedAt &&
    Date.parse(event.occurredAt) >= decided &&
    Date.parse(event.occurredAt) < Date.parse(review.expiresAt) &&
    progress.signatures.every(
      ({ consent }) => consent.sequence > event.sequence,
    ) &&
    events.every(
      (row) =>
        row === event ||
        row.reviewRevisionId !== event.reviewRevisionId ||
        row.type !== "send_authorized",
    )
  );
}

function receiptTuple({
  sequence,
  receiptId,
  evidenceId,
  occurredAt,
}: Progress["progress"]["signatures"][number]["consent"]) {
  return [sequence, receiptId, evidenceId, occurredAt];
}

function legacyEvidence(records: Records, journal: unknown[], live: Live) {
  const checked = readRecipientJournalProgressSnapshot(
    records.review,
    records.storedReview,
    records.checkpoint,
    journal,
    records.history,
  );
  if (
    !checked.success ||
    !matchesFrozenHistory(checked.history, live.attempt.history)
  ) {
    return undefined;
  }

  const currentGrants = grants.parse(snapshot(records.grants));
  const { link } = checked.review;
  const governance = link.kind === "governance-consent" ? link : null;
  const linkedReviewer = governance?.binding.reviewer ?? null;
  const linkedAuthor = governance?.approval.author ?? null;
  if (
    !sameAuthority(currentGrants.governanceReviewer, linkedReviewer) ||
    !sameAuthority(currentGrants.governanceAuthor, linkedAuthor)
  ) {
    return undefined;
  }

  return {
    checked,
    currentGrants,
    linkedAuthorities: [linkedReviewer, linkedAuthor],
    linked: governance
      ? [
          "governance-consent",
          governance.binding.approvalId,
          governance.binding.subjectId,
          governance.binding.approvalRevisionId,
          governance.binding.approvalRevisionNumber,
        ]
      : ["none"],
    signatures: checked.progress.signatures.map(
      ({ assignmentId, consent, signature }, index) => [
        assignmentId,
        checked.history.signatures[index].signature.signerPrincipalId,
        checked.history.signatures[index].signature.contactVersionId,
        checked.history.signatures[index].consent.consentVersion,
        receiptTuple(consent),
        receiptTuple(signature),
      ],
    ),
    sourceIdentities: [],
  };
}

function grantEvidence(
  records: GrantRecords,
  journal: unknown[],
  live: GrantLive,
  decision: z.output<typeof sendDecision>,
  nowMs: number,
  expiresAtMs: number,
) {
  const { input, keys } = records.readCurrentRoster();
  if (!isRecord(input)) return undefined;
  const rosterTime = Date.parse(
    reviewInstantSchema.parse(readData(input, "asOf")),
  );
  if (rosterTime < nowMs || rosterTime >= expiresAtMs) return undefined;

  const checked = readRecheckedGrantInstrumentFields(
    {
      reviewInput: records.review,
      storedReview: records.storedReview,
      selectedOrigin: records.selectedOrigin,
      checkpoint: records.checkpoint,
      rows: journal,
      history: records.history,
      submissions: records.submissions,
      envelopeKey: records.envelopeKey,
    },
    live.grantBinding,
    live,
  );
  if (
    !checked ||
    !checkProtectedGrantRoster(
      records.review,
      records.storedReview,
      records.selectedOrigin,
      input,
      keys,
    ).success
  ) {
    return undefined;
  }

  const currentGrants = grantAuthorities.parse(snapshot(records.grants));
  const { origin, coverage } = checked.review.link;
  const { sourceReviewer, cutoff } = origin.binding;
  if (
    !sameAuthority(currentGrants.sourceReviewer, sourceReviewer) ||
    cutoff > decision.decidedAt ||
    coverage.roster.some(
      ({ expiresAt }) =>
        expiresAt !== null && expiresAtMs > Date.parse(expiresAt),
    ) ||
    checked.progress.signatures.some(
      ({ verification }) => verification.sequence <= decision.eventSequence,
    )
  ) {
    return undefined;
  }

  // The authenticated T237 identities can exceed the outer manifest limit.
  const linkDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.signing.standard-grant-manifest-link",
        1,
        grantReviewOriginTuple(origin),
        coverage.sources,
        coverage.parties,
      ]),
      "utf8",
    )
    .digest("hex");
  return {
    checked,
    currentGrants,
    rosterTime,
    linkedAuthorities: [sourceReviewer],
    linked: [origin.kind, linkDigest, live.partyBinding, live.grantBinding],
    signatures: checked.progress.signatures.map(
      (
        {
          assignmentId,
          signerPrincipalId,
          contactVersionId,
          verification,
          consent,
          signature,
        },
        index,
      ) => [
        assignmentId,
        signerPrincipalId,
        contactVersionId,
        checked.history.signatures[index].consent.consentVersion,
        [
          verification.sequence,
          verification.operationId,
          verification.evidenceId,
          verification.occurredAt,
        ],
        receiptTuple(consent),
        receiptTuple(signature),
      ],
    ),
    sourceIdentities: coverage.sources.flatMap(([, documentId, versionId]) => [
      documentId,
      versionId,
    ]),
  };
}

function readManifest(input: ManifestInput) {
  const { version, live, records } = input;
  if (records.runtime !== live.runtime) {
    return undefined;
  }
  const { scope: pinnedScope, ...frozen } = freeze.parse(
    snapshot(records.freeze),
  );
  const pin = { ...pinnedScope, ...frozen };
  const decision = sendDecision.parse(snapshot(records.decision));
  const cert = certificateCheckpoint.parse(snapshot(records.certificate));
  const retained = certificateQualification.parse(
    snapshot(records.certificateQualification),
  );
  const qualification = records.qualification;
  const wallNow = records.nowMs;
  const now = unixMs.parse(wallNow());
  const selected = cert.active;
  if (
    !isCheckedSealQualificationReport(qualification) ||
    !selected ||
    !coherentCheckpoint(cert) ||
    cert.scope.companyId !== pin.companyId ||
    cert.scope.deploymentId !== pin.service.deploymentId ||
    selected.leafPinSha256 !== qualification.ownerCandidate.leafPinSha256 ||
    selected.keyIdentitySha256 !== qualification.keyIdentitySha256 ||
    !sameCertificateScope(cert.scope, retained.scope) ||
    cert.generation !== retained.generation ||
    cert.recordSha256 !== retained.recordSha256 ||
    selected.version !== retained.version ||
    qualification.ownerCandidate.certificateSetSha256 !==
      retained.certificateSetSha256 ||
    qualification.ownerCandidate.qualificationReportSha256 !==
      retained.qualificationReportSha256 ||
    qualification.ownerCandidate.sealProfile !== PDF_SEAL_PROFILE_V1 ||
    qualification.qualifiedAtMs > BigInt(pin.issuedAtMs) ||
    qualification.windows.some(
      ({ notBeforeSeconds, notAfterSeconds }) =>
        notBeforeSeconds * 1_000n > BigInt(pin.issuedAtMs) ||
        notAfterSeconds * 1_000n <= BigInt(pin.expiresAtMs),
    ) ||
    now < pin.issuedAtMs ||
    now >= pin.expiresAtMs ||
    pin.expiresAtMs - pin.issuedAtMs > maxLifetimeMs ||
    pin.attemptId !== live.attempt.attemptId ||
    pin.journalHead !== live.attempt.journalHead ||
    pin.companyId !== live.attempt.companyId ||
    pin.envelopeId !== live.attempt.envelopeId ||
    pin.reviewRevisionId !== live.attempt.reviewRevisionId ||
    pin.reviewCommitment !== live.attempt.reviewCommitment ||
    !sameScope(pin, decision) ||
    pin.reviewCommitment !== decision.reviewCommitment ||
    pin.sendOperationId !== decision.operationId ||
    pin.operationId === decision.operationId
  ) {
    return undefined;
  }

  const journal = readData(records, "journal");
  if (
    types.isProxy(journal) ||
    !Array.isArray(journal) ||
    journal.length !== pin.journalCount
  ) {
    return undefined;
  }
  const evidence =
    input.version === 1
      ? legacyEvidence(input.records, journal, input.live)
      : grantEvidence(
          input.records,
          journal,
          input.live,
          decision,
          now,
          pin.expiresAtMs,
        );
  if (!evidence) return undefined;
  const {
    checked,
    currentGrants,
    linked,
    linkedAuthorities,
    signatures,
    sourceIdentities,
  } = evidence;
  const { progress, review } = checked;
  const { checkpoint } = progress;
  if (
    progress.stage.stage !== "standard-signatures-committed" ||
    !sameScope(pin, review.assignment.context) ||
    pin.reviewCommitment !== progress.review.reviewCommitment ||
    pin.journalCount !== checkpoint.count ||
    pin.journalHead !== checkpoint.head ||
    checked.events.some(
      ({ occurredAt }) => Date.parse(occurredAt) > pin.issuedAtMs,
    ) ||
    pin.expiresAtMs > Date.parse(review.expiresAt) ||
    !sameAuthority(currentGrants.reviewer, review.reviewer) ||
    !sameAuthority(currentGrants.sender, decision.administrator) ||
    !sendMatchesJournal(decision, checked)
  ) {
    return undefined;
  }

  const authorities = [
    review.reviewer,
    decision.administrator,
    ...linkedAuthorities,
  ];
  const seen = new Map<string, z.output<typeof reviewAuthoritySchema>>();
  for (const authority of authorities) {
    if (authority === null) continue;
    const prior = seen.get(authority.membershipId);
    if (prior && !sameAuthority(prior, authority)) return undefined;
    seen.set(authority.membershipId, authority);
  }
  const storedCandidates = candidates.parse(snapshot(records.candidates));
  const slots = slotTuples(
    live.set.slots,
    review,
    storedCandidates,
    pin.attemptId,
    sourceIdentities,
  );
  if (!slots) return undefined;

  const canonical = JSON.stringify([
    "opencharter.signing.standard-manifest",
    version,
    [
      pin.companyId,
      pin.envelopeId,
      pin.reviewRevisionId,
      pin.reviewRevisionNumber,
      pin.reviewCommitment,
      pin.mode,
      pin.purpose,
      review.assignment.routing.kind,
    ],
    linked,
    [
      decision.action,
      decision.operationId,
      decision.evidenceId,
      decision.decidedAt,
      decision.eventSequence,
      decision.eventDigest,
    ],
    authorities.map((authority) => authority && authorityTuple(authority)),
    [checkpoint.count, checkpoint.head, signatures],
    [
      pin.attemptId,
      pin.operationId,
      pin.finalizationPurpose,
      pin.nonce,
      pin.issuedAtMs,
      pin.expiresAtMs,
      [
        "private-service",
        pin.service.deploymentId,
        pin.service.serviceId,
        pin.service.serviceVersionId,
      ],
    ],
    [
      cert.generation,
      cert.recordSha256,
      selected.version,
      selected.leafPinSha256,
      selected.keyIdentitySha256,
      PDF_SEAL_PROFILE_V1,
      qualification.ownerCandidate.certificateSetSha256,
      qualification.ownerCandidate.qualificationReportSha256,
    ],
    slots,
  ]);
  if (Buffer.byteLength(canonical, "utf8") > maxManifestBytes) return undefined;
  const commitment = createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");
  const finished = unixMs.parse(wallNow());
  const observedAt = "rosterTime" in evidence ? evidence.rosterTime : now;
  return finished >= observedAt &&
    finished < pin.expiresAtMs &&
    live.set.isCurrent()
    ? {
        manifestSha256: commitment,
        candidates: storedCandidates,
        review,
        sendEvidenceId: decision.evidenceId,
      }
    : undefined;
}

function compute(input: ManifestInput) {
  const checked = readManifest(input);
  return checked
    ? Object.freeze({
        success: true as const,
        manifestSha256: checked.manifestSha256,
      })
    : invalid;
}

/** Compute an identity inside the original T223 lease from authenticated records. */
export function computeStandardSigningManifest(
  lease: object,
  records: Records,
) {
  try {
    const live = readLiveStandardSigningSet(lease);
    if (
      live &&
      !types.isProxy(records) &&
      !grantRecordKeys.some((key) => Object.hasOwn(records, key))
    ) {
      return compute({ version: 1, live, records });
    }
  } catch {
    // Keep records and parser diagnostics private.
  }
  return invalid;
}

function sameCommitment(actual: string, expected: string) {
  return timingSafeEqual(
    Buffer.from(actual, "hex"),
    Buffer.from(expected, "hex"),
  );
}

/** Recheck computed and independently stored commitments. */
function matchCommitment(actual: ReturnType<typeof compute>, expected: string) {
  return actual.success && sameCommitment(actual.manifestSha256, expected)
    ? actual
    : invalid;
}

/** Recompute using independently authenticated records, including the stored digest. */
export function verifyStandardSigningManifest(
  lease: object,
  records: Records,
  storedCommitment: unknown,
) {
  const expected = digest.safeParse(storedCommitment);
  return expected.success
    ? matchCommitment(
        computeStandardSigningManifest(lease, records),
        expected.data,
      )
    : invalid;
}

/** Keep the verified T251 candidate and review projections in the private assembly lease. */
export function verifyStandardSigningAssemblyManifest(
  lease: object,
  records: Records,
  storedCommitment: unknown,
  nowMs: Records["nowMs"],
) {
  try {
    const expected = digest.parse(storedCommitment);
    const live = readLiveStandardSigningSet(lease);
    if (
      !live ||
      !isRecord(records) ||
      grantRecordKeys.some((key) => Object.hasOwn(records, key)) ||
      readData(records, "runtime") !== live.runtime
    ) {
      return undefined;
    }
    const checked = readManifest({
      version: 1,
      live,
      records: {
        review: readData(records, "review"),
        storedReview: readData(records, "storedReview"),
        checkpoint: readData(records, "checkpoint"),
        journal: readData(records, "journal"),
        history: readData(records, "history"),
        decision: readData(records, "decision"),
        grants: readData(records, "grants"),
        freeze: readData(records, "freeze"),
        candidates: readData(records, "candidates"),
        certificate: readData(records, "certificate"),
        certificateQualification: readData(records, "certificateQualification"),
        qualification: readData(records, "qualification"),
        runtime: live.runtime,
        nowMs,
      },
    });
    if (!checked || !sameCommitment(checked.manifestSha256, expected)) {
      return undefined;
    }
    return {
      manifestSha256: checked.manifestSha256,
      candidates: checked.candidates,
      review: checked.review,
    };
  } catch {
    // Keep records and parser diagnostics private.
    return undefined;
  }
}

/** Bind a freshly checked grant review and instrument inside the original T283 lease. */
export function computeGrantSigningManifest(
  lease: object,
  records: GrantRecords,
) {
  try {
    const live = readLiveGrantSigningSet(lease);
    if (
      live &&
      isRecord(records) &&
      Reflect.ownKeys(records).length === recordKeys.length
    ) {
      for (const key of recordKeys) readData(records, key);
      return compute({ version: 2, live, records: { ...records } });
    }
  } catch {
    // Keep records and parser diagnostics private.
  }
  return invalid;
}

/** Recompute inside the live grant lease and match the independently stored v2 digest. */
export function verifyGrantSigningManifest(
  lease: object,
  records: GrantRecords,
  storedCommitment: unknown,
) {
  const expected = digest.safeParse(storedCommitment);
  return expected.success
    ? matchCommitment(
        computeGrantSigningManifest(lease, records),
        expected.data,
      )
    : invalid;
}

/** Return the exact T284 projections for this live T283 assembly. */
export function verifyGrantSigningAssemblyManifest(
  lease: object,
  records: GrantRecords,
  storedCommitment: unknown,
  nowMs: Records["nowMs"],
  envelopeKey: Uint8Array,
) {
  try {
    const expected = digest.parse(storedCommitment);
    const live = readLiveGrantSigningSet(lease);
    if (
      !live ||
      !isRecord(records) ||
      Reflect.ownKeys(records).length !== recordKeys.length ||
      readData(records, "runtime") !== live.runtime
    ) {
      return undefined;
    }
    for (const key of recordKeys) readData(records, key);
    const readCurrentRoster = readData(records, "readCurrentRoster");
    if (typeof readCurrentRoster !== "function") return undefined;
    const checked = readManifest({
      version: 2,
      live,
      records: {
        ...records,
        envelopeKey,
        nowMs,
        readCurrentRoster() {
          const roster: unknown = readCurrentRoster();
          if (!isRecord(roster)) throw new TypeError();
          return {
            input: readData(roster, "input"),
            keys: readData(roster, "keys") as ReturnType<
              GrantRecords["readCurrentRoster"]
            >["keys"],
          };
        },
      },
    });
    return checked && sameCommitment(checked.manifestSha256, expected)
      ? checked
      : undefined;
  } catch {
    // Keep records and parser diagnostics private.
    return undefined;
  }
}
