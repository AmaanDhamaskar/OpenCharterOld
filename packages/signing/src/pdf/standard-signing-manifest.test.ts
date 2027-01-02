// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { beforeAll, expect, it } from "vitest";
import {
  encodeReport,
  generateCertificates,
  policySha256,
  runtimeSha256,
} from "../activation/qualification-report-test-fixtures.ts";
import {
  readSealQualificationReport,
  type CheckedSealQualificationReport,
} from "../activation/qualification-report.ts";
import {
  checkStandardSealManifest,
  readCheckedStandardSealManifest,
} from "../activation/standard-seal-manifest.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { grantOcfIdMaxLength } from "../grant-signing-coverage.ts";
import { authority } from "../review-commitment.fixture.ts";
import { kinds } from "../review-grant-link.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { verifyGrantInstrumentFields } from "./grant-instrument-fields.ts";
import { grantSetFixture } from "./grant-signing-set.fixture.ts";
import { reviewWithGrantOrigin } from "./grant-signing.fixture.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import {
  computeGrantSigningManifest,
  computeStandardSigningManifest,
  verifyGrantSigningManifest,
  verifyStandardSigningManifest,
} from "./standard-signing-manifest.ts";
import {
  digest,
  firstPage,
  otherSlot,
  secondPage,
  standardSetFixture,
} from "./standard-signing-set.fixture.ts";
import {
  readStagedGrantSigningSet,
  readStagedStandardSigningSet,
  stageGrantSigningSet,
  stageStandardSigningSet,
} from "./standard-signing-set.ts";

const sendTime = Date.UTC(2027, 0, 1, 10);
const issuedAtMs = sendTime + 1_000;
const expiresAtMs = sendTime + 60_000;
const administrator = authority(900);
const invalid = { success: false, code: "invalid_standard_manifest" };
type Fixture = Awaited<
  ReturnType<typeof standardSetFixture>
>["fixture"]["input"];
type Lease = Parameters<Parameters<typeof readStagedStandardSigningSet>[3]>[0];
type ManifestRecords = Parameters<typeof computeStandardSigningManifest>[1];

let qualification: CheckedSealQualificationReport;
let alternateQualification: CheckedSealQualificationReport;
beforeAll(() => {
  const { selfSigned, keySha256 } = generateCertificates();

  function reportAt(time: number) {
    const bytes = encodeReport({
      certificates: [selfSigned],
      keySha256,
      time: BigInt(time),
    });
    const checked = readSealQualificationReport(
      bytes,
      digest(bytes),
      runtimeSha256,
      policySha256,
    );
    assert(checked);
    return checked;
  }

  qualification = reportAt(sendTime - 1_000);
  alternateQualification = reportAt(sendTime - 2_000);
}, 15_000);

function journalFor({ reviewInput, history }: Fixture) {
  const { companyId, envelopeId, reviewRevisionId } = reviewInput.review;
  const sourceCommitment = history.signatures[0].signature.reviewCommitment;
  const pairs = history.signatures.flatMap(({ consent, signature }) => [
    consent,
    signature,
  ]);
  const actions = [
    {
      type: "send_authorized" as const,
      principalKind: "member" as const,
      principalId: administrator.membershipId,
      evidenceId: id(902),
    },
    ...pairs
      .sort((a, b) => a.sequence - b.sequence)
      .map(({ type, assignmentId, evidenceId }) => ({
        type,
        principalKind: "recipient" as const,
        principalId: assignmentId,
        evidenceId,
      })),
  ];
  let head = SIGNING_EVENT_GENESIS;
  const journal = actions.map((action, index) => {
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence: index + 1,
      occurredAt: new Date(sendTime + index + 1).toISOString(),
      previousDigest: head,
      sourceCommitment,
      ...action,
    };
    const value = digestSigningEvent(event);
    assert(value);
    head = value;
    return { event, digest: value };
  });
  return { journal, checkpoint: { companyId, envelopeId, head, count: 5 } };
}

async function candidateRecords(
  lease: Lease,
  input: Pick<Fixture, "envelopeKey"> & {
    reviewInput: Pick<Fixture["reviewInput"], "review">;
  },
) {
  const { companyId, envelopeId, reviewRevisionId } = input.reviewInput.review;
  const rows: {
    companyId: string;
    envelopeId: string;
    reviewRevisionId: string;
    attemptId: string;
    documentSlot: number;
    documentId: string;
    sourceVersionId: string;
    resourceId: string;
    ciphertextVersionId: string;
    byteLength: number;
    fileSha256: string;
    frameSha256: string;
  }[] = [];
  const alteredDigests: string[] = [];
  for (const { coverage, pixels, transferPdf } of lease.slots) {
    const { documentSlot, documentId, documentVersionId } = pixels;
    const resourceId = id(420 + documentSlot);
    const purpose = "seal-candidate";
    expect(
      await transferPdf((source) => {
        const bytes = Uint8Array.from(
          { length: source.byteLength },
          (_, index) => {
            const byte = source.byteAt(index);
            assert(byte !== undefined);
            return byte;
          },
        );
        const { start, end } = coverage.reservation;
        const fileSha256 = digest(bytes);
        expect(fileSha256).toBe(coverage.fileSha256);
        expect(digest(bytes.subarray(start, end))).toBe(coverage.tokenSha256);
        expect(
          digest(
            Buffer.concat([bytes.subarray(0, start), bytes.subarray(end)]),
          ),
        ).toBe(coverage.coveredSha256);
        const sealed = sealEnvelopePayload(
          input.envelopeKey,
          {
            companyId,
            envelopeId,
            reviewRevisionId,
            resourceId,
            purpose,
            mode: "standard",
            keyVersion: 9,
          },
          bytes,
        );
        const { frame, frameSha256 } = encodeStandardPdfFrame(
          sealed,
          purpose,
          bytes.byteLength,
        );
        rows.push({
          companyId,
          envelopeId,
          reviewRevisionId,
          attemptId: lease.attemptId,
          documentSlot,
          documentId,
          sourceVersionId: documentVersionId,
          resourceId,
          ciphertextVersionId: id(430 + documentSlot),
          byteLength: bytes.byteLength,
          fileSha256,
          frameSha256,
        });
        bytes[12] ^= 1;
        alteredDigests.push(digest(bytes));
        frame.fill(0);
        bytes.fill(0);
      }),
    ).toBe(true);
  }
  return { rows, alteredDigests };
}

function authorityFields(grant: typeof administrator | null) {
  return grant
    ? [grant.userId, grant.membershipId, grant.membershipUpdatedAt]
    : null;
}

it.each(["serial", "parallel"] as const)(
  "commits a real two-director %s T223 set and checks independent v1 bytes",
  async (routing) => {
    const { options, fixture, attempt, runtime, owner } =
      await standardSetFixture(
        {
          routing,
          journalWithSend: true,
          governanceLinked: routing === "serial",
        },
        (input) => journalFor(input).checkpoint.head,
      );
    const { input } = fixture;
    const { reviewInput, storedReview, history } = input;
    const { checkpoint, journal } = journalFor(input);
    const scope = {
      ...reviewInput.assignment.context,
      reviewCommitment: attempt.reviewCommitment,
    };
    const decision = {
      ...scope,
      action: "approve_send",
      administrator,
      decidedAt: "2027-01-01T10:00:00.000001Z",
      operationId: id(901),
      evidenceId: journal[0].event.evidenceId,
      eventSequence: 1,
      eventDigest: journal[0].digest,
    };
    const freeze = {
      scope,
      attemptId: attempt.attemptId,
      operationId: id(903),
      sendOperationId: decision.operationId,
      journalCount: checkpoint.count,
      journalHead: checkpoint.head,
      finalizationPurpose: "standard-document-seal",
      nonce: "ca".repeat(32),
      issuedAtMs,
      expiresAtMs,
      service: {
        deploymentId: id(904),
        serviceId: id(905),
        serviceVersionId: id(906),
      },
    };
    const certificate = {
      scope: {
        companyId: scope.companyId,
        deploymentId: freeze.service.deploymentId,
        purpose: "document-seal",
      },
      generation: "1",
      recordSha256: "d".repeat(64),
      active: {
        status: "active",
        version: "1",
        leafPinSha256: qualification.ownerCandidate.leafPinSha256,
        keyIdentitySha256: qualification.keyIdentitySha256,
      },
      lastDeactivation: null,
      lastRevocation: null,
    };
    const certificateQualification = {
      scope: certificate.scope,
      generation: certificate.generation,
      recordSha256: certificate.recordSha256,
      version: certificate.active.version,
      certificateSetSha256: qualification.ownerCandidate.certificateSetSha256,
      qualificationReportSha256:
        qualification.ownerCandidate.qualificationReportSha256,
    };
    const linked =
      reviewInput.link.kind === "governance-consent" ? reviewInput.link : null;
    const grants = {
      reviewer: reviewInput.terms.reviewer,
      sender: administrator,
      governanceReviewer: linked?.binding.reviewer ?? null,
      governanceAuthor: linked?.approval.author ?? null,
    };
    const result = await stageStandardSigningSet(writer, options);
    assert(result.success);
    const checks = { afterRetirement: (): unknown => undefined };
    let completed = false;
    try {
      const consumed = await checkStandardSealManifest(
        result,
        attempt,
        runtime,
        async (lease) => {
          const { rows, alteredDigests } = await candidateRecords(lease, input);
          const records = {
            review: reviewInput,
            storedReview,
            checkpoint,
            journal,
            history,
            decision,
            grants,
            freeze,
            candidates: rows,
            runtime,
            certificate,
            certificateQualification,
            qualification,
            nowMs: () => issuedAtMs + 1,
          };
          const measured = computeStandardSigningManifest(lease, records);
          assert(measured.success);
          checks.afterRetirement = () =>
            verifyStandardSigningManifest(
              lease,
              records,
              measured.manifestSha256,
            );
          expect(checks.afterRetirement()).toEqual(measured);

          const receipt = (fact: { sequence: number; receiptId: string }) => {
            const event = journal[fact.sequence - 1].event;
            return [
              event.sequence,
              fact.receiptId,
              event.evidenceId,
              event.occurredAt,
            ];
          };
          const signatures = history.signatures.map(
            ({ consent, signature }) => [
              signature.assignmentId,
              signature.signerPrincipalId,
              signature.contactVersionId,
              consent.consentVersion,
              receipt(consent),
              receipt(signature),
            ],
          );
          const marks = [[firstPage, secondPage], [otherSlot]];
          const slots = lease.slots.map(({ coverage, pixels }, index) => {
            const row = rows[index];
            const rendition = fixture.loadPreviewSlot(index + 1).slot;
            return [
              index + 1,
              row.documentId,
              row.sourceVersionId,
              [
                rendition.resourceId,
                rendition.ciphertextVersionId,
                rendition.frameSha256,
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
              pixels.pages.map(
                ({ geometry, backgroundSha256, pageSha256 }, page) => [
                  page + 1,
                  geometry.objectNumber,
                  geometry.boxesInMillionths.media,
                  geometry.boxesInMillionths.crop,
                  geometry.boxesInMillionths.view,
                  geometry.rotation,
                  geometry.pixelWidth,
                  geometry.pixelHeight,
                  backgroundSha256,
                  pageSha256,
                  marks[index][page].map(([field]) => id(field)).sort(),
                ],
              ),
            ];
          });
          const canonical = [
            "opencharter.signing.standard-manifest",
            1,
            [
              scope.companyId,
              scope.envelopeId,
              scope.reviewRevisionId,
              4,
              scope.reviewCommitment,
              "standard",
              "signing",
              routing,
            ],
            linked
              ? [
                  "governance-consent",
                  linked.binding.approvalId,
                  linked.binding.subjectId,
                  linked.binding.approvalRevisionId,
                  linked.binding.approvalRevisionNumber,
                ]
              : ["none"],
            [
              "approve_send",
              id(901),
              id(902),
              decision.decidedAt,
              1,
              journal[0].digest,
            ],
            [
              authorityFields(grants.reviewer),
              authorityFields(administrator),
              authorityFields(grants.governanceReviewer),
              authorityFields(grants.governanceAuthor),
            ],
            [5, checkpoint.head, signatures],
            [
              id(400),
              id(903),
              "standard-document-seal",
              freeze.nonce,
              issuedAtMs,
              expiresAtMs,
              ["private-service", id(904), id(905), id(906)],
            ],
            [
              "1",
              certificate.recordSha256,
              "1",
              qualification.ownerCandidate.leafPinSha256,
              qualification.keyIdentitySha256,
              "pdf-seal-v1",
              qualification.ownerCandidate.certificateSetSha256,
              qualification.ownerCandidate.qualificationReportSha256,
            ],
            slots,
          ];
          const storedCommitment = digest(
            Buffer.from(JSON.stringify(canonical), "utf8"),
          );
          expect(measured.manifestSha256).toBe(storedCommitment);
          expect(
            verifyGrantSigningManifest(
              lease,
              {
                ...records,
                selectedOrigin: null,
                submissions: [],
                envelopeKey: input.envelopeKey,
                readCurrentRoster: () =>
                  assert.fail("The v2 manifest opened a v1 lease"),
              },
              storedCommitment,
            ),
          ).toEqual(invalid);
          const mixedRecords = { ...records, selectedOrigin: null };
          expect(computeStandardSigningManifest(lease, mixedRecords)).toEqual(
            invalid,
          );

          const compute = (patch: Partial<ManifestRecords>) =>
            computeStandardSigningManifest(lease, { ...records, ...patch });
          const verify = (patch: Partial<ManifestRecords>) =>
            verifyStandardSigningManifest(
              lease,
              { ...records, ...patch },
              measured.manifestSha256,
            );
          expect(
            verify({ decision: { ...decision, action: "reject" } }),
          ).toEqual(invalid);
          expect(
            verify({ decision: { ...decision, eventDigest: "f".repeat(64) } }),
          ).toEqual(invalid);
          expect(verify({ freeze: { ...freeze, attemptId: id(907) } })).toEqual(
            invalid,
          );
          expect(
            verify({ freeze: { ...freeze, nonce: "dc".repeat(32) } }),
          ).toEqual(invalid);
          expect(verify({ nowMs: () => expiresAtMs })).toEqual(invalid);
          expect(verify({ journal: journal.slice(1) })).toEqual(invalid);
          const oversizedJournal = new Array<unknown>(32_769);
          expect(compute({ journal: oversizedJournal })).toEqual(invalid);
          let journalReads = 0;
          expect(
            computeStandardSigningManifest(lease, {
              ...records,
              get journal() {
                journalReads += 1;
                return journalReads === 1 ? journal : oversizedJournal;
              },
            }),
          ).toEqual(invalid);
          expect(journalReads).toBe(0);
          expect(
            verify({
              journal: journal.map((row, index) =>
                index === 2
                  ? { ...row, event: { ...row.event, evidenceId: id(909) } }
                  : row,
              ),
            }),
          ).toEqual(invalid);
          if (linked) {
            expect(
              verify({
                review: {
                  ...reviewInput,
                  link: {
                    ...linked,
                    binding: { ...linked.binding, subjectId: id(910) },
                  },
                },
              }),
            ).toEqual(invalid);
          }
          expect(
            verify({
              review: {
                ...reviewInput,
                link: { kind: "posted-equity-grant" },
              },
            }),
          ).toEqual(invalid);
          expect(
            verify({
              history: { ...history, signatures: history.signatures.slice(1) },
            }),
          ).toEqual(invalid);
          expect(verify({ candidates: rows.slice().reverse() })).toEqual(
            invalid,
          );
          expect(verify({ candidates: rows.slice(1) })).toEqual(invalid);
          const originals = reviewInput.artifacts.filter(
            ({ artifactPurpose }) => artifactPurpose === "input-pdf",
          );
          for (const { resourceId, ciphertextVersionId } of originals) {
            for (const identity of [resourceId, ciphertextVersionId]) {
              expect(
                compute({
                  candidates: [{ ...rows[0], resourceId: identity }, rows[1]],
                }),
              ).toEqual(invalid);
              expect(
                compute({
                  candidates: [
                    { ...rows[0], ciphertextVersionId: identity },
                    rows[1],
                  ],
                }),
              ).toEqual(invalid);
            }
          }
          expect(
            verify({
              candidates: [
                { ...rows[0], fileSha256: alteredDigests[0] },
                rows[1],
              ],
            }),
          ).toEqual(invalid);
          expect(
            verify({
              candidates: [
                { ...rows[0], ciphertextVersionId: id(908) },
                rows[1],
              ],
            }),
          ).toEqual(invalid);
          expect(
            verify({
              grants: {
                ...grants,
                reviewer: {
                  ...grants.reviewer,
                  membershipUpdatedAt: decision.decidedAt,
                },
              },
            }),
          ).toEqual(invalid);
          expect(
            verify({
              certificate: {
                ...certificate,
                active: {
                  ...certificate.active,
                  leafPinSha256: "b".repeat(64),
                },
              },
            }),
          ).toEqual(invalid);
          expect(alternateQualification.ownerCandidate.leafPinSha256).toBe(
            certificate.active.leafPinSha256,
          );
          expect(alternateQualification.keyIdentitySha256).toBe(
            certificate.active.keyIdentitySha256,
          );
          expect(
            alternateQualification.ownerCandidate.qualificationReportSha256,
          ).not.toBe(certificateQualification.qualificationReportSha256);
          expect(compute({ qualification: alternateQualification })).toEqual(
            invalid,
          );
          for (const patch of [
            { scope: { ...certificate.scope, companyId: id(911) } },
            { generation: "2" },
            { recordSha256: "e".repeat(64) },
            { version: "2" },
            { certificateSetSha256: "f".repeat(64) },
          ]) {
            expect(
              compute({
                certificateQualification: {
                  ...certificateQualification,
                  ...patch,
                },
              }),
            ).toEqual(invalid);
          }
          expect(computeStandardSigningManifest({ ...lease }, records)).toEqual(
            invalid,
          );
          if (routing === "parallel") {
            let calls = 0;
            expect(
              verify({
                nowMs: () => {
                  calls += 1;
                  if (calls === 2) owner.revoke();
                  return issuedAtMs + 1;
                },
              }),
            ).toEqual(invalid);
            expect(calls).toBe(2);
          }
          completed = true;
          return { records, storedCommitment };
        },
      );
      expect(completed).toBe(true);
      if (routing === "serial") {
        assert(consumed);
        expect(readCheckedStandardSealManifest({ ...consumed })).toBeNull();
        const manifest = readCheckedStandardSealManifest(consumed);
        expect(manifest?.slots).toEqual([1, 2]);
      } else {
        expect(consumed).toBeNull();
      }
      expect(checks.afterRetirement()).toEqual(invalid);
    } finally {
      owner.revoke();
      fixture.cancellation.revoke();
    }
  },
  20_000,
);

const maxOriginIds = {
  transactionId: "界".repeat(grantOcfIdMaxLength),
  securityId: "語".repeat(grantOcfIdMaxLength),
  issuerId: "株".repeat(grantOcfIdMaxLength),
  stakeholderId: "主".repeat(grantOcfIdMaxLength),
};

it.each(
  kinds.flatMap((kind) => [
    { kind, identitySize: "ordinary", ocfIds: undefined },
    { kind, identitySize: "maximum multibyte", ocfIds: maxOriginIds },
  ]),
)(
  "binds a complete T283 lease and independent v2 encoding for $kind with $identitySize identities",
  async ({ kind, ocfIds }) => {
    const run = await grantSetFixture(
      kind,
      false,
      ocfIds,
      administrator.membershipId,
    );
    const { attempt, options, runtime, standard, journal, roster } = run;
    const input = run.records;
    const { reviewInput, storedReview, history, checkpoint, submissions } =
      input;
    const selectedOrigin = structuredClone(journal.selectedOrigin);
    const scope = {
      ...reviewInput.assignment.context,
      reviewCommitment: attempt.reviewCommitment,
    };
    const send = journal.rows[0];
    const decision = {
      ...scope,
      action: "approve_send",
      administrator,
      decidedAt: "2027-01-01T10:00:00.000001Z",
      operationId: id(901),
      evidenceId: send.event.evidenceId,
      eventSequence: send.event.sequence,
      eventDigest: send.digest,
    };
    const freeze = {
      scope,
      attemptId: attempt.attemptId,
      operationId: id(903),
      sendOperationId: decision.operationId,
      journalCount: checkpoint.count,
      journalHead: checkpoint.head,
      finalizationPurpose: "standard-document-seal",
      nonce: "ca".repeat(32),
      issuedAtMs,
      expiresAtMs,
      service: {
        deploymentId: id(904),
        serviceId: id(905),
        serviceVersionId: id(906),
      },
    };
    const certificate = {
      scope: {
        companyId: scope.companyId,
        deploymentId: freeze.service.deploymentId,
        purpose: "document-seal",
      },
      generation: "1",
      recordSha256: "d".repeat(64),
      active: {
        status: "active",
        version: "1",
        leafPinSha256: qualification.ownerCandidate.leafPinSha256,
        keyIdentitySha256: qualification.keyIdentitySha256,
      },
      lastDeactivation: null,
      lastRevocation: null,
    };
    const certificateQualification = {
      scope: certificate.scope,
      generation: certificate.generation,
      recordSha256: certificate.recordSha256,
      version: certificate.active.version,
      certificateSetSha256: qualification.ownerCandidate.certificateSetSha256,
      qualificationReportSha256:
        qualification.ownerCandidate.qualificationReportSha256,
    };
    const grants = {
      reviewer: reviewInput.terms.reviewer,
      sender: administrator,
      sourceReviewer: selectedOrigin.binding.sourceReviewer,
    };
    const sealed: { afterLease: () => unknown } = {
      afterLease: () => undefined,
    };
    const envelopeKey = input.envelopeKey.slice();
    try {
      const staged = await stageGrantSigningSet(writer, options);
      assert(staged.success);
      expect(
        await checkStandardSealManifest(staged, attempt, runtime, async () =>
          assert.fail("The v1 custody gate opened a grant set"),
        ),
      ).toBeNull();
      const consumed = await readStagedGrantSigningSet(
        staged,
        attempt,
        runtime,
        async (lease) => {
          const { rows } = await candidateRecords(lease, input);
          const asOf = "2027-01-01T10:00:01.001123Z";
          let currentRoster = { ...roster.live, asOf };
          const records = {
            review: structuredClone(reviewInput),
            storedReview: structuredClone(storedReview),
            checkpoint: structuredClone(checkpoint),
            journal: structuredClone(journal.rows),
            history: structuredClone(history),
            submissions: structuredClone(submissions),
            selectedOrigin,
            envelopeKey,
            readCurrentRoster: () => ({
              input: currentRoster,
              keys: roster.keys,
            }),
            decision,
            grants,
            freeze,
            candidates: rows,
            runtime,
            certificate,
            certificateQualification,
            qualification,
            nowMs: () => issuedAtMs + 1,
          };
          const measured = computeGrantSigningManifest(lease, records);
          assert(measured.success);
          const proof = verifyGrantInstrumentFields({
            ...input,
            selectedOrigin,
          });
          assert(proof.success);

          const binding = selectedOrigin.binding;
          const origin = [
            kind,
            binding.ledgerRevision,
            binding.cutoff,
            authorityFields(binding.sourceReviewer),
            ...("packet" in binding
              ? [binding.issuanceRowId, binding.postingId]
              : [
                  binding.grantId,
                  binding.grantRevisionId,
                  binding.grantRevisionNumber,
                ]),
            binding.transactionId,
            binding.securityId,
            binding.issuerId,
            binding.stakeholderRowId,
            binding.stakeholderId,
            "packet" in binding
              ? [
                  binding.packet.schemaVersion,
                  binding.packet.action,
                  binding.packet.sha256,
                ]
              : binding.nativeSourceSha256,
          ];
          const { selected, authoritative } = reviewInput.link.coverage;
          const sources = selected.sources.map(
            ({ kind, documentId, documentVersionId, documentSlot }) => [
              kind,
              documentId,
              documentVersionId,
              documentSlot,
            ],
          );
          const parties = selected.parties
            .map(
              (party) =>
                [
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
                ] as const,
            )
            .sort((left, right) => left[12].localeCompare(right[12]));
          const linkEncoding = JSON.stringify([
            "opencharter.signing.standard-grant-manifest-link",
            1,
            origin,
            sources,
            parties,
          ]);
          if (ocfIds) {
            expect(Buffer.byteLength(linkEncoding, "utf8")).toBeGreaterThan(
              128 * 1024,
            );
          }
          const linkDigest = digest(Buffer.from(linkEncoding, "utf8"));
          const recipientFacts = authoritative.parties
            .map(
              ({ assignmentId, mailboxBindingId, expiresAt }) =>
                [assignmentId, mailboxBindingId, expiresAt] as const,
            )
            .sort((left, right) => left[0].localeCompare(right[0]));
          const partyBinding = digest(
            Buffer.from(
              JSON.stringify([
                "opencharter.signing.grant-candidate-parties",
                1,
                recipientFacts,
              ]),
            ),
          );
          const receipt = (row: { sequence: number; receiptId: string }) => {
            const { event } = journal.rows[row.sequence - 1];
            return [
              event.sequence,
              row.receiptId,
              event.evidenceId,
              event.occurredAt,
            ];
          };
          const signatures = history.signatures.map(
            ({ verification, consent, signature }) => [
              signature.assignmentId,
              signature.signerPrincipalId,
              signature.contactVersionId,
              consent.consentVersion,
              [
                verification.sequence,
                verification.operationId,
                verification.evidenceId,
                journal.rows[verification.sequence - 1].event.occurredAt,
              ],
              receipt(consent),
              receipt(signature),
            ],
          );
          const markIds = [
            [
              firstPage.map(([field]) => id(field)),
              secondPage.map(([field]) => id(field)),
            ],
            [[id(32)]],
          ];
          const slots = lease.slots.map(({ coverage, pixels }, index) => {
            const row = rows[index];
            const { slot } = standard.fixture.loadPreviewSlot(index + 1);
            return [
              row.documentSlot,
              row.documentId,
              row.sourceVersionId,
              [slot.resourceId, slot.ciphertextVersionId, slot.frameSha256],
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
              pixels.pages.map(
                ({ geometry, backgroundSha256, pageSha256 }, page) => [
                  page + 1,
                  geometry.objectNumber,
                  geometry.boxesInMillionths.media,
                  geometry.boxesInMillionths.crop,
                  geometry.boxesInMillionths.view,
                  geometry.rotation,
                  geometry.pixelWidth,
                  geometry.pixelHeight,
                  backgroundSha256,
                  pageSha256,
                  markIds[index][page].sort(),
                ],
              ),
            ];
          });
          const expected = [
            "opencharter.signing.standard-manifest",
            2,
            [
              scope.companyId,
              scope.envelopeId,
              scope.reviewRevisionId,
              scope.reviewRevisionNumber,
              scope.reviewCommitment,
              "standard",
              "signing",
              reviewInput.assignment.review.plan.routing.kind,
            ],
            [kind, linkDigest, partyBinding, proof.binding],
            [
              "approve_send",
              decision.operationId,
              send.event.evidenceId,
              decision.decidedAt,
              send.event.sequence,
              send.digest,
            ],
            [grants.reviewer, administrator, binding.sourceReviewer].map(
              authorityFields,
            ),
            [journal.rows.length, journal.rows.at(-1)?.digest, signatures],
            [
              attempt.attemptId,
              freeze.operationId,
              "standard-document-seal",
              freeze.nonce,
              issuedAtMs,
              expiresAtMs,
              ["private-service", id(904), id(905), id(906)],
            ],
            [
              "1",
              certificate.recordSha256,
              "1",
              qualification.ownerCandidate.leafPinSha256,
              qualification.keyIdentitySha256,
              "pdf-seal-v1",
              qualification.ownerCandidate.certificateSetSha256,
              qualification.ownerCandidate.qualificationReportSha256,
            ],
            slots,
          ];
          const storedCommitment = digest(
            Buffer.from(JSON.stringify(expected)),
          );
          expect(measured.manifestSha256).toBe(storedCommitment);
          type Records = Parameters<typeof computeGrantSigningManifest>[1];
          const verify = (patch: Partial<Records> = {}) =>
            verifyGrantSigningManifest(
              lease,
              { ...records, ...patch },
              storedCommitment,
            );
          const compute = (patch: Partial<Records> = {}) =>
            computeGrantSigningManifest(lease, { ...records, ...patch });
          sealed.afterLease = verify;
          expect(verify()).toEqual(measured);

          currentRoster = {
            ...roster.withReplacementHolderContact(id(949)),
            asOf,
          };
          expect(compute()).toEqual(invalid);
          expect(verify()).toEqual(invalid);
          currentRoster = {
            ...roster.live,
            asOf: "2027-01-01T10:00:01.000999Z",
          };
          expect(compute()).toEqual(invalid);
          currentRoster = {
            ...roster.live,
            asOf: "2027-01-01T10:00:01.002000Z",
          };
          expect(compute()).toEqual(invalid);
          currentRoster = { ...roster.live, asOf };
          expect(
            verify({
              submissions: records.submissions.slice().reverse(),
            }),
          ).toEqual(measured);
          expect(computeStandardSigningManifest(lease, records)).toEqual(
            invalid,
          );
          expect(computeGrantSigningManifest({ ...lease }, records)).toEqual(
            invalid,
          );

          const otherKind =
            kind === "posted-equity-grant"
              ? "pending-equity-grant"
              : "posted-equity-grant";
          expect(
            compute({
              selectedOrigin: reviewWithGrantOrigin(
                standard.fixture.input.reviewInput,
                otherKind,
              ).origin,
            }),
          ).toEqual(invalid);
          expect(
            compute({ review: standard.fixture.input.reviewInput }),
          ).toEqual(invalid);
          expect(
            compute({ storedReview: standard.fixture.input.storedReview }),
          ).toEqual(invalid);
          for (const mutate of [
            (review: typeof reviewInput) => {
              review.link.coverage.authoritative.parties[0].mailboxBindingId =
                id(941);
            },
            (review: typeof reviewInput) => {
              review.link.coverage.authoritative.parties[0].expiresAt =
                "2027-01-01T23:00:00.000000Z";
            },
            (review: typeof reviewInput) => {
              review.link.coverage.authoritative.parties[0].contactRevisionId =
                id(942);
            },
            (review: typeof reviewInput) => {
              review.link.coverage.selected.parties[0].personId = id(943);
            },
            (review: typeof reviewInput) => {
              review.assignment.assignments[0].principalId = id(944);
            },
            (review: typeof reviewInput) => {
              review.link.binding.sources.corporateConsent.documentVersionId =
                id(945);
            },
          ]) {
            const review = structuredClone(reviewInput);
            mutate(review);
            expect(compute({ review })).toEqual(invalid);
          }
          const changedOrigin = structuredClone(selectedOrigin);
          if ("nativeSourceSha256" in changedOrigin.binding) {
            changedOrigin.binding.nativeSourceSha256 = "aa".repeat(32);
          } else {
            changedOrigin.binding.packet.sha256 = "bb".repeat(32);
          }
          expect(compute({ selectedOrigin: changedOrigin })).toEqual(invalid);
          expect(compute({ submissions: run.replace(false) })).toEqual(invalid);
          expect(compute({ submissions: run.replace(true) })).toEqual(invalid);
          const changedHistory = structuredClone(history);
          changedHistory.signatures[0].verification.sessionId = id(946);
          expect(compute({ history: changedHistory })).toEqual(invalid);
          const changedJournal = structuredClone(journal.rows);
          changedJournal[1].event.evidenceId = id(947);
          expect(compute({ journal: changedJournal })).toEqual(invalid);
          expect(compute({ journal: journal.rows.slice(1) })).toEqual(invalid);
          expect(compute({ candidates: rows.slice(1) })).toEqual(invalid);
          expect(compute({ candidates: rows.slice().reverse() })).toEqual(
            invalid,
          );
          expect(
            verify({
              candidates: [
                { ...rows[0], frameSha256: "aa".repeat(32) },
                rows[1],
              ],
            }),
          ).toEqual(invalid);
          expect(
            compute({
              certificate: {
                ...certificate,
                active: {
                  ...certificate.active,
                  leafPinSha256: "ff".repeat(32),
                },
              },
            }),
          ).toEqual(invalid);
          expect(
            compute({
              grants: { ...grants, sourceReviewer: authority(948) },
            }),
          ).toEqual(invalid);
          expect(compute({ nowMs: () => expiresAtMs })).toEqual(invalid);
          expect(
            verify({ freeze: { ...freeze, nonce: "ac".repeat(32) } }),
          ).toEqual(invalid);
        },
      );
      expect(consumed).toBe(true);
      expect(sealed.afterLease()).toEqual(invalid);
    } finally {
      envelopeKey.fill(0);
      run.dispose();
    }
  },
  20_000,
);
