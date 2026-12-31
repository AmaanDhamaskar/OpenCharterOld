// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { beforeAll, expect, it, vi } from "vitest";
import {
  openStandardCompletionCertificate,
  sealStandardCompletionCertificate,
} from "./completion-certificate.ts";
import {
  openDirectorContact,
  sealDirectorContact,
} from "./director-contact.ts";
import { sealEnvelopePayload } from "./envelope-payloads.ts";
import { PDF_SEAL_PROFILE_V1 } from "./pdf/seal-reservation.ts";
import { id } from "./pdf/signing-mark-preview.fixture.ts";
import { standardDrawingFixture } from "./pdf/standard-signing-mark-drawing.fixture.ts";
import { computeReviewCommitment } from "./review-commitment.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "./signing-events.ts";
import { sealSigningMetadata } from "./signing-metadata.ts";

const invalid = { success: false, code: "invalid_completion_certificate" };
const companyKey = new Uint8Array(32).fill(23);
const emails = ["director-one@example.invalid", "director-two@example.invalid"];
const time = Date.UTC(2027, 0, 1);
type Fixture = Awaited<ReturnType<typeof standardDrawingFixture>>;
type Readers = Parameters<typeof sealStandardCompletionCertificate>[2];
let fixture: Fixture;

beforeAll(async () => {
  fixture = await standardDrawingFixture({
    governanceLinked: true,
    routing: "serial",
  });
  fixture.cancellation.revoke();
}, 15_000);

function fixtureRecords() {
  const { input, keyVersion } = fixture;
  const { envelopeKey } = input;
  const { assignment, link } = input.reviewInput;
  assert(link.kind === "governance-consent");
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const mode = "standard";
  const scope = { companyId, envelopeId, reviewRevisionId, mode } as const;
  const directors = link.binding.directors.map((director, index) => {
    const context = {
      companyId,
      personId: director.personId,
      contactRecordId: director.contactRecordId,
      contactRevisionId: director.contactRevisionId,
      evidenceVersionId: director.evidenceVersionId,
      keyVersion: 1,
    };
    const wrapper = sealDirectorContact(companyKey, context, emails[index]);
    return openDirectorContact(companyKey, context, wrapper);
  });
  const review = {
    ...input.reviewInput,
    link,
    assignment: {
      ...assignment,
      assignments: assignment.assignments.map((row, index) => ({
        ...row,
        wrappedDeliveryContact: sealSigningMetadata(
          companyKey,
          {
            ...scope,
            purpose: "delivery-contact",
            assignmentId: row.assignmentId,
            resourceId: row.contactVersionId,
          },
          { purpose: "delivery-contact", email: emails[index] },
        ),
      })),
    },
  };
  const commitment = computeReviewCommitment(review);
  assert(commitment.success);
  const storedReview = {
    ...input.storedReview,
    reviewCommitment: commitment.commitment,
  };
  const reviewCommitment = Buffer.from(commitment.commitment).toString("hex");
  const verifications = [0, 1, 0].map((assignmentIndex, index) => {
    const { assignmentId, principalId, contactVersionId } =
      assignment.assignments[assignmentIndex];
    return {
      companyId,
      envelopeId,
      reviewRevisionId,
      assignmentId,
      signerPrincipalId: principalId,
      contactVersionId,
      operationId: id(750 + index),
      purpose: "sign",
      outcome: "session_created",
      evidenceId: id(720 + index),
      sequence: index + 1,
      email: emails[assignmentIndex],
    } as const;
  });
  const signatures = input.history.signatures.map(({ consent, signature }) => ({
    consent: {
      ...consent,
      reviewCommitment,
      sequence: consent.sequence + verifications.length,
    },
    signature: {
      ...signature,
      reviewCommitment,
      sequence: signature.sequence + verifications.length,
    },
  }));
  const completedEvent = {
    type: "completed",
    principalKind: "service",
    principalId: id(700),
    evidenceId: id(701),
  } as const;
  const events = [
    ...verifications.map(({ assignmentId, evidenceId }) => ({
      type: "verified" as const,
      principalKind: "recipient" as const,
      principalId: assignmentId,
      evidenceId,
    })),
    ...signatures.flatMap(({ consent, signature }) =>
      [consent, signature].map(({ type, assignmentId, evidenceId }) => ({
        type,
        principalKind: "recipient" as const,
        principalId: assignmentId,
        evidenceId,
      })),
    ),
    completedEvent,
  ];

  let head = SIGNING_EVENT_GENESIS;
  const journal = events.map((action, index) => {
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence: index + 1,
      occurredAt: new Date(time + index).toISOString(),
      previousDigest: head,
      sourceCommitment: reviewCommitment,
      ...action,
    };
    const digest = digestSigningEvent(event);
    assert(digest);
    head = digest;
    return { event, digest };
  });
  const checkpoint = { companyId, envelopeId, head, count: journal.length };
  const history = { journalCount: checkpoint.count, signatures };
  const completion = {
    scope: { ...assignment.context, reviewCommitment },
    certificateResourceId: id(702),
    keyVersion,
    finalizationId: id(703),
    manifestSha256: "17".repeat(32),
    sealCertificate: {
      scope: { companyId, deploymentId: id(704), purpose: "document-seal" },
      generation: "8",
      version: "3",
      recordSha256: "26".repeat(32),
      leafFingerprintSha256: "35".repeat(32),
      profile: PDF_SEAL_PROFILE_V1,
    },
    completionEvidenceId: completedEvent.evidenceId,
    servicePrincipalId: completedEvent.principalId,
    sequence: checkpoint.count,
  };
  const covered = ["89".repeat(32), "ab".repeat(32)];
  const tokens = ["cd".repeat(32), "ef".repeat(32)];
  const files = ["01".repeat(32), "23".repeat(32)];
  const slots = assignment.documents.map((document, index) => {
    function artifact(artifactPurpose: "input-pdf" | "normalized-pdf") {
      const found = review.artifacts.find(
        (row) =>
          row.documentSlot === document.documentSlot &&
          row.artifactPurpose === artifactPurpose,
      );
      assert(found);
      return {
        resourceId: found.resourceId,
        ciphertextVersionId: found.ciphertextVersionId,
        frameSha256: found.frameSha256.toString("hex"),
      };
    }
    const issuanceReceiptId = id(730 + index);
    const canonical = {
      ...scope,
      finalizationId: completion.finalizationId,
      manifestSha256: completion.manifestSha256,
      documentSlot: document.documentSlot,
      documentId: document.documentId,
      sourceVersionId: document.documentVersionId,
      leafFingerprintSha256: completion.sealCertificate.leafFingerprintSha256,
      profile: PDF_SEAL_PROFILE_V1,
    } as const;
    return {
      source: artifact("input-pdf"),
      rendition: artifact("normalized-pdf"),
      issuanceReceiptId,
      receipt: {
        ...canonical,
        receiptId: issuanceReceiptId,
        sealCertificate: completion.sealCertificate,
        coveredSha256: covered[index],
        tokenSha256: tokens[index],
      },
      completion: {
        ...canonical,
        artifactVersionId: id(740 + index),
        fileSha256: files[index],
      },
    };
  });

  const signerEvidence = signatures.map(({ signature }) => {
    const { assignmentId } = signature;
    const index = assignment.assignments.findIndex(
      (row) => row.assignmentId === assignmentId,
    );
    const eventScope = {
      companyId,
      envelopeId,
      reviewRevisionId,
      assignmentId,
    };
    const observed =
      index === 0
        ? { addressSource: "trusted-proxy", ipAddress: "192.0.2.3" }
        : { addressSource: "unavailable", ipAddress: null };
    return {
      verification: verifications[index],
      address: {
        ...eventScope,
        mode,
        evidenceId: signature.evidenceId,
        sequence: signature.sequence,
        wrappedAddress: sealSigningMetadata(
          companyKey,
          {
            ...eventScope,
            mode,
            resourceId: signature.evidenceId,
            purpose: "signing-evidence",
          },
          { purpose: "signing-evidence", ...observed },
        ),
      },
    };
  });

  const consentReceipts = signatures.map(({ consent }, index) => {
    const {
      assignmentId,
      signerPrincipalId,
      contactVersionId,
      receiptId,
      evidenceId,
      sequence,
    } = consent;
    return {
      companyId,
      envelopeId,
      reviewRevisionId,
      assignmentId,
      signerPrincipalId,
      contactVersionId,
      receiptId,
      evidenceId,
      sequence,
      verificationOperationId: signerEvidence[index].verification.operationId,
    };
  });

  // Model the independent T232-style verification handoff with distinct facts per file.
  const verified = new Map(
    slots.map(({ completion: row }, index) => [
      row.artifactVersionId,
      Object.freeze({
        mode,
        profile: PDF_SEAL_PROFILE_V1,
        artifactVersionId: row.artifactVersionId,
        leafFingerprintSha256: completion.sealCertificate.leafFingerprintSha256,
        coveredSha256: covered[index],
        tokenSha256: tokens[index],
        fileSha256: files[index],
      }),
    ]),
  );
  const readers: Readers = {
    consentReceipt: ({ companyId, receiptId }) =>
      consentReceipts.find(
        (row) => row.companyId === companyId && row.receiptId === receiptId,
      ),
    metadataKey: () => companyKey,
    directorContact: ({ personId }) =>
      directors.find((contact) => contact.personId === personId),
    verifiedPdf: ({ artifactVersionId }) => verified.get(artifactVersionId),
  };
  return {
    envelopeKey,
    readers,
    verified,
    verifications,
    records: {
      review,
      storedReview,
      checkpoint,
      journal,
      history,
      completion,
      signerEvidence,
      slots,
    },
    context: {
      ...scope,
      keyVersion,
      resourceId: completion.certificateResourceId,
      purpose: "certificate",
    } as const,
  };
}

it("round-trips both directors and the fixed completion snapshot", () => {
  const { records, readers, envelopeKey } = fixtureRecords();
  const sealed = sealStandardCompletionCertificate(
    envelopeKey,
    records,
    readers,
  );
  assert(sealed.success);
  const { payload } = sealed;
  expect(Object.keys(sealed)).toEqual(["success", "payload"]);
  expect(JSON.stringify(sealed)).not.toContain(emails[0]);
  expect(JSON.stringify(sealed)).not.toContain("192.0.2.3");

  const terminal = records.journal.at(-1);
  assert(terminal);
  const exported: SigningEvent = {
    ...terminal.event,
    type: "exported",
    sequence: records.checkpoint.count + 1,
    previousDigest: records.checkpoint.head,
    evidenceId: id(760),
  };
  const exportDigest = digestSigningEvent(exported);
  assert(exportDigest);
  const live = [...records.journal, { event: exported, digest: exportDigest }];
  const opened = openStandardCompletionCertificate(
    envelopeKey,
    { ...records, journal: live.slice(0, records.checkpoint.count) },
    readers,
    payload,
  );
  assert(opened.success);
  const { certificate } = opened;
  expect(certificate.checkpoint).toEqual(records.checkpoint);
  expect(certificate.completed.occurredAt).toBe(
    records.journal.at(-1)?.event.occurredAt,
  );
  expect(certificate.terms).toMatchObject({
    consentVersion: 1,
    retentionDays: 30,
    retentionVersion: 3,
  });
  expect(certificate.approval?.approvalRevisionId).toBe(
    records.review.terms.consentApprovalRevisionId,
  );
  expect(certificate.documents).toHaveLength(2);
  certificate.documents.forEach((document, index) => {
    const slot = records.slots[index];
    expect(document).toEqual({
      documentSlot: index + 1,
      documentId: slot.completion.documentId,
      sourceVersionId: slot.completion.sourceVersionId,
      source: slot.source,
      rendition: slot.rendition,
      artifactVersionId: slot.completion.artifactVersionId,
      issuanceReceiptId: slot.issuanceReceiptId,
      fileSha256: slot.completion.fileSha256,
      coveredSha256: slot.receipt.coveredSha256,
      tokenSha256: slot.receipt.tokenSha256,
    });
  });
  expect(certificate.signers).toHaveLength(2);
  certificate.signers.forEach((signer, index) => {
    const { signature, consent } = records.history.signatures[index];
    const { verification } = records.signerEvidence[index];
    const director = records.review.link.binding.directors.find(
      (row) => row.assignmentId === signature.assignmentId,
    );
    assert(director);
    expect(signer).toMatchObject({
      assignmentId: signature.assignmentId,
      signerPrincipalId: signature.signerPrincipalId,
      contactVersionId: signature.contactVersionId,
      email: verification.email,
      director: { personId: director.personId },
      verification: {
        operationId: verification.operationId,
        evidenceId: verification.evidenceId,
        sequence: verification.sequence,
        occurredAt: records.journal[verification.sequence - 1].event.occurredAt,
      },
      consent: {
        receiptId: consent.receiptId,
        occurredAt: records.journal[consent.sequence - 1].event.occurredAt,
      },
      signature: {
        receiptId: signature.receiptId,
        occurredAt: records.journal[signature.sequence - 1].event.occurredAt,
      },
    });
    expect(Object.isFrozen(signer)).toBe(true);
  });
  expect(certificate.signers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        addressSource: "trusted-proxy",
        ipAddress: "192.0.2.3",
      }),
      expect.objectContaining({
        addressSource: "unavailable",
        ipAddress: null,
      }),
    ]),
  );
  expect(JSON.stringify(certificate)).not.toContain("wrappedAddress");
  expect(
    openStandardCompletionCertificate(
      envelopeKey,
      {
        ...records,
        journal: live,
        checkpoint: {
          ...records.checkpoint,
          head: exportDigest,
          count: live.length,
        },
        history: { ...records.history, journalCount: live.length },
      },
      readers,
      payload,
    ),
  ).toEqual(invalid);
});

it("rejects invalid signer evidence and journal tampering", () => {
  const { envelopeKey, records, readers } = fixtureRecords();
  const [first, second] = records.signerEvidence;
  const journal = structuredClone(records.journal);
  journal[2].event.evidenceId = id(765);
  const changes = [
    { journal },
    { checkpoint: { ...records.checkpoint, head: "ff".repeat(32) } },
    { completion: { ...records.completion, completionEvidenceId: id(766) } },
    {
      history: {
        ...records.history,
        signatures: records.history.signatures.slice(0, 1),
      },
    },
    { signerEvidence: [first] },
    { signerEvidence: [first, first] },
    {
      signerEvidence: [{ ...first, verification: second.verification }, second],
    },
    {
      signerEvidence: [
        {
          ...first,
          verification: {
            ...first.verification,
            email: second.verification.email,
          },
        },
        second,
      ],
    },
    {
      signerEvidence: [
        {
          ...first,
          verification: {
            ...first.verification,
            evidenceId: second.verification.evidenceId,
          },
        },
        second,
      ],
    },
    {
      signerEvidence: [
        {
          ...first,
          address: {
            ...first.address,
            wrappedAddress: second.address.wrappedAddress,
          },
        },
        second,
      ],
    },
  ];
  for (const change of changes) {
    expect(
      sealStandardCompletionCertificate(
        envelopeKey,
        { ...records, ...change },
        readers,
      ),
    ).toEqual(invalid);
  }
  for (const consentReceipt of [
    () => undefined,
    (selection: Parameters<Readers["consentReceipt"]>[0]) =>
      readers.consentReceipt({
        ...selection,
        receiptId: records.history.signatures[1].consent.receiptId,
      }),
  ]) {
    expect(
      sealStandardCompletionCertificate(envelopeKey, records, {
        ...readers,
        consentReceipt,
      }),
    ).toEqual(invalid);
  }
  expect(
    sealStandardCompletionCertificate(envelopeKey, records, {
      ...readers,
      directorContact: () =>
        readers.directorContact({
          companyId: records.checkpoint.companyId,
          ...records.review.link.binding.directors[1],
        }),
    }),
  ).toEqual(invalid);
});

it("rejects a second verification of the same reviewed mailbox", () => {
  const { envelopeKey, records, readers, verifications } = fixtureRecords();
  const [first, second] = records.signerEvidence;
  const other = verifications[2];
  const crossed = {
    ...records,
    signerEvidence: [{ ...first, verification: other }, second],
  };

  const sealed = sealStandardCompletionCertificate(
    envelopeKey,
    records,
    readers,
  );
  assert(sealed.success);
  expect(
    sealStandardCompletionCertificate(envelopeKey, crossed, readers),
  ).toEqual(invalid);
  expect(
    openStandardCompletionCertificate(
      envelopeKey,
      crossed,
      readers,
      sealed.payload,
    ),
  ).toEqual(invalid);
});

it("rejects mixed, incomplete and unverified files", () => {
  const { envelopeKey, records, readers } = fixtureRecords();
  const [first, second] = records.slots;
  const changed = [
    [first],
    [second, first],
    [{ ...first, source: second.source }, second],
    [{ ...first, rendition: second.rendition }, second],
    [{ ...first, receipt: second.receipt }, second],
    [
      {
        ...first,
        completion: { ...first.completion, finalizationId: id(767) },
      },
      second,
    ],
    [
      {
        ...first,
        receipt: {
          ...first.receipt,
          sealCertificate: { ...first.receipt.sealCertificate, version: "2" },
        },
      },
      second,
    ],
  ];
  for (const slots of changed) {
    expect(
      sealStandardCompletionCertificate(
        envelopeKey,
        { ...records, slots },
        readers,
      ),
    ).toEqual(invalid);
  }
  expect(
    sealStandardCompletionCertificate(envelopeKey, records, {
      ...readers,
      verifiedPdf: ({ documentSlot }) =>
        documentSlot === 1 ? readers.verifiedPdf(first.completion) : undefined,
    }),
  ).toEqual(invalid);
  expect(
    sealStandardCompletionCertificate(envelopeKey, records, {
      ...readers,
      verifiedPdf: () => readers.verifiedPdf(second.completion),
    }),
  ).toEqual(invalid);
});

it("authenticates the resource and rejects oversized or malformed inputs", () => {
  const { envelopeKey, records, readers, context } = fixtureRecords();
  const sealed = sealStandardCompletionCertificate(
    envelopeKey,
    records,
    readers,
  );
  assert(sealed.success);
  const getter = vi.fn(() => emails[0]);
  const malformed = Object.defineProperty({}, "verification", { get: getter });
  expect(
    sealStandardCompletionCertificate(
      envelopeKey,
      { ...records, signerEvidence: [malformed, records.signerEvidence[1]] },
      readers,
    ),
  ).toEqual(invalid);
  expect(getter).not.toHaveBeenCalled();

  const verify = vi.fn(readers.verifiedPdf);
  expect(
    sealStandardCompletionCertificate(
      envelopeKey,
      { ...records, journal: Array.from({ length: 32_769 }) },
      { ...readers, verifiedPdf: verify },
    ),
  ).toEqual(invalid);
  expect(verify).not.toHaveBeenCalled();

  const malformedBytes = Buffer.from(JSON.stringify({ sensitive: emails[0] }));
  const malformedPayload = sealEnvelopePayload(
    envelopeKey,
    context,
    malformedBytes,
  );
  malformedBytes.fill(0);
  const { payload } = sealed;
  const flipped = payload.ciphertext[0] === "A" ? "B" : "A";
  for (const wrapper of [
    malformedPayload,
    { ...payload, ciphertext: flipped + payload.ciphertext.slice(1) },
    { ...payload, ciphertext: "A".repeat(350_000) },
  ]) {
    expect(
      openStandardCompletionCertificate(envelopeKey, records, readers, wrapper),
    ).toEqual(invalid);
  }

  const other = { ...records.completion, certificateResourceId: id(768) };
  expect(
    openStandardCompletionCertificate(
      envelopeKey,
      { ...records, completion: other },
      readers,
      payload,
    ),
  ).toEqual(invalid);
  expect(
    openStandardCompletionCertificate(companyKey, records, readers, payload),
  ).toEqual(invalid);
});
