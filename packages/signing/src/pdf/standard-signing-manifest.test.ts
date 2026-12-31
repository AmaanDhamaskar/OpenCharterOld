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
import { authority } from "../review-commitment.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import {
  computeStandardSigningManifest,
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
  readStagedStandardSigningSet,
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

async function candidateRecords(lease: Lease, input: Fixture) {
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
