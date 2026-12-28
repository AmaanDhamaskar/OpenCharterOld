// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { deriveRecipientStage } from "./recipient-stage.ts";
import {
  fixture,
  id,
  storedReview,
  type Fixture,
} from "./review-commitment.fixture.ts";

const invalidHistory = { success: false, code: "invalid_history" };
const invalidReview = { success: false, code: "invalid_review" };

function setup(input = fixture()) {
  const stored = storedReview(input);
  const { context } = input.assignment;
  const assignments = [...input.assignment.assignments];
  const assignmentIds = assignments.map((row) => row.assignmentId);
  const reviewCommitment = Buffer.from(stored.reviewCommitment).toString("hex");

  function fact(
    index: number,
    consentSequence: number,
    signatureSequence: number,
  ) {
    const { assignmentId, principalId, contactVersionId } = assignments[index];
    const scope = {
      ...context,
      reviewCommitment,
      assignmentId,
      signerPrincipalId: principalId,
      contactVersionId,
    };
    const consent = {
      ...scope,
      type: "consented",
      receiptId: id(10_000 + index),
      evidenceId: id(11_000 + index),
      consentVersion: 1,
      sequence: consentSequence,
    };
    const signature = {
      ...scope,
      type: "signed",
      receiptId: id(12_000 + index),
      evidenceId: id(13_000 + index),
      sequence: signatureSequence,
      consentReceiptId: consent.receiptId,
      consentEvidenceId: consent.evidenceId,
    };
    return { consent, signature };
  }

  function stage(
    signatures: ReturnType<typeof fact>[] = [],
    journalCount = 1_000,
  ) {
    return deriveRecipientStage(input, stored, { journalCount, signatures });
  }

  return { input, stored, assignmentIds, fact, stage };
}

function useSerialRouting(input: Fixture) {
  const { assignments, review } = input.assignment;
  const recipientIds = assignments.map(({ assignmentId }) => assignmentId);
  recipientIds.reverse();
  review.plan.routing = { kind: "serial", recipientIds };
  for (const assignment of assignments) {
    assignment.routing = "serial";
    assignment.serialSlot = recipientIds.indexOf(assignment.assignmentId) + 1;
  }
  return input;
}

function signing(...eligibleAssignmentIds: string[]) {
  return {
    success: true,
    stage: "individual-signing",
    eligibleAssignmentIds,
  };
}

describe("recipient signing stage", () => {
  it.each(["standard", "sealed"] as const)(
    "derives serial progress from the exact %s routing order",
    (mode) => {
      const {
        assignmentIds: [first, second],
        fact,
        input,
        stage,
      } = setup(useSerialRouting(fixture(mode)));
      expect(input.assignment.review.plan.recipients[0].id).toBe(first);
      expect(stage([], 0)).toEqual(signing(second));
      const earlier = fact(1, 3, 6);
      const later = fact(0, 8, 10);
      expect(stage([earlier])).toEqual(signing(first));
      expect(stage([earlier, later], 10)).toEqual({
        success: true,
        stage: mode + "-signatures-committed",
      });
      expect(stage([later])).toEqual(invalidHistory);
      expect(stage([later, earlier])).toEqual(invalidHistory);
      expect(stage([earlier, fact(0, 4, 10)])).toEqual(invalidHistory);
      expect(stage([earlier, later], 9)).toEqual(invalidHistory);
    },
  );

  it("rejects a gap in the serial routing order", () => {
    const { fact, stage } = setup(
      useSerialRouting(fixture("standard", "signing", 2, 3)),
    );
    expect(stage([fact(2, 1, 3), fact(0, 5, 7)])).toEqual(invalidHistory);
  });

  it.each(["standard", "sealed"] as const)(
    "accepts independent %s parallel signatures in either commit order",
    (mode) => {
      const {
        input,
        assignmentIds: [first, second],
        fact,
        stage,
      } = setup(fixture(mode));
      input.assignment.review.plan.recipients.reverse();
      input.assignment.assignments.reverse();
      const earlier = fact(1, 4, 7);
      const later = fact(0, 2, 9);
      const committed = {
        success: true,
        stage: mode + "-signatures-committed",
      };
      expect(stage([], 3)).toEqual(signing(first, second));
      expect(stage([earlier])).toEqual(signing(first));
      expect(stage([later])).toEqual(signing(second));
      expect(stage([earlier, later])).toEqual(committed);
      expect(stage([fact(0, 2, 7), fact(1, 4, 9)])).toEqual(committed);
      expect(stage([later, earlier])).toEqual(invalidHistory);
      expect(stage([earlier, fact(1, 8, 9)])).toEqual(invalidHistory);
    },
  );

  it("checks exact per-document grants without returning reviewed data", () => {
    const input = fixture();
    const { assignments, documents, grants, review } = input.assignment;
    input.assignment.grants = grants
      .filter((row) => {
        const index = assignments.findIndex(
          ({ assignmentId }) => assignmentId === row.assignmentId,
        );
        return row.documentId === documents[index].documentId;
      })
      .map((row) => ({ ...row, access: "preview-only" }));
    review.grants = input.assignment.grants.map((row) => ({
      recipientId: row.assignmentId,
      documentId: row.documentId,
      documentVersionId: row.documentVersionId,
      access: row.access,
    }));
    const { assignmentIds, fact, stage } = setup(input);
    expect(stage([fact(0, 4, 7)])).toEqual(signing(assignmentIds[1]));
    input.assignment.grants[1].access = "preview-and-download";
    expect(stage()).toEqual(invalidReview);
  });

  it("rejects changed review terms, assignments and stored rows", () => {
    const { input, stored, fact, stage } = setup();
    const signatures = [fact(0, 4, 7)];
    const history = { journalCount: 8, signatures };
    expect(
      deriveRecipientStage(input, { ...stored, companyId: id(99) }, history),
    ).toEqual(invalidReview);
    expect(
      deriveRecipientStage(
        input,
        { ...stored, reviewCommitment: Buffer.alloc(32, 5) },
        history,
      ),
    ).toEqual(invalidReview);

    input.terms.expiresAt = "2027-01-03T01:02:03.123456Z";
    expect(stage(signatures)).toEqual(invalidReview);
    expect(deriveRecipientStage(input, storedReview(input), history)).toEqual(
      invalidHistory,
    );
    input.assignment.assignments[0].serialSlot = 1;
    expect(stage()).toEqual(invalidReview);
  });

  it.each([
    { companyId: id(99) },
    { envelopeId: id(99) },
    { reviewRevisionId: id(99) },
    { reviewRevisionNumber: 5 },
    { reviewCommitment: "f".repeat(64) },
    { purpose: "secure-send" },
    { mode: "sealed" },
    { assignmentId: id(99) },
    { signerPrincipalId: id(21) },
    { contactVersionId: id(31) },
  ] as const)("rejects a crossed receipt with %j", (patch) => {
    const { fact, stage } = setup();
    const { consent, signature } = fact(0, 4, 7);
    expect(stage([{ consent, signature: { ...signature, ...patch } }])).toEqual(
      invalidHistory,
    );
    expect(stage([{ signature, consent: { ...consent, ...patch } }])).toEqual(
      invalidHistory,
    );
  });

  it("requires the exact prior committed consent and its evidence", () => {
    const { fact, stage } = setup();
    const { signature, consent } = fact(0, 4, 7);
    const wrongSigner = fact(1, 5, 8).consent;
    const submitWithConsent = (patch: Partial<typeof consent>) =>
      stage([{ signature, consent: { ...consent, ...patch } }]);
    expect(submitWithConsent({ consentVersion: 2 })).toEqual(invalidHistory);
    expect(submitWithConsent({ sequence: 7 })).toEqual(invalidHistory);
    expect(submitWithConsent({ evidenceId: id(99) })).toEqual(invalidHistory);
    expect(submitWithConsent({ receiptId: id(99) })).toEqual(invalidHistory);
    expect(
      stage([
        {
          consent: wrongSigner,
          signature: {
            ...signature,
            consentReceiptId: wrongSigner.receiptId,
            consentEvidenceId: wrongSigner.evidenceId,
          },
        },
      ]),
    ).toEqual(invalidHistory);
  });

  it("rejects reused sequences and receipt or evidence IDs", () => {
    const { fact, stage } = setup();
    const earlier = fact(0, 3, 5);
    const later = fact(1, 4, 7);
    expect(stage([earlier, earlier])).toEqual(invalidHistory);
    expect(stage([earlier, fact(1, 5, 7)])).toEqual(invalidHistory);
    expect(stage([earlier, fact(1, 4, 5)])).toEqual(invalidHistory);
    for (const key of ["receiptId", "evidenceId"] as const) {
      expect(
        stage([
          earlier,
          {
            ...later,
            signature: { ...later.signature, [key]: earlier.consent[key] },
          },
        ]),
      ).toEqual(invalidHistory);
    }
  });

  it("keeps secure send viewer-only and rejects any signing facts", () => {
    const { fact, stage } = setup(fixture("standard", "secure-send"));
    expect(stage()).toEqual({ success: true, stage: "viewer-only" });
    expect(stage([fact(0, 4, 7)])).toEqual(invalidHistory);
    expect(stage([setup().fact(0, 4, 7)])).toEqual(invalidHistory);
  });

  it("bounds history at the maximum recipient count", () => {
    const limit = envelopePlanLimits.recipients;
    const { input, stored, assignmentIds, fact, stage } = setup(
      fixture("standard", "signing", 2, limit),
    );
    const signatures = assignmentIds.map((_, index) =>
      fact(index, 2 * index + 1, 2 * index + 2),
    );
    expect(stage()).toEqual(signing(...assignmentIds));
    expect(stage(signatures.slice(0, -1))).toEqual(
      signing(assignmentIds[limit - 1]),
    );
    expect(stage(signatures)).toEqual({
      success: true,
      stage: "standard-signatures-committed",
    });
    expect(stage([...signatures, signatures[0]])).toEqual(invalidHistory);
    expect(
      deriveRecipientStage(
        fixture("standard", "signing", 2, limit + 1),
        stored,
        { journalCount: 0, signatures: [] },
      ),
    ).toEqual(invalidReview);
    expect(input.assignment.assignments).toHaveLength(limit);
  });

  it("rejects malformed and non-data receipt projections", () => {
    const { input, stored, fact } = setup();
    const valid = fact(0, 3, 5);
    const extra = { ...valid.signature, status: "complete" };
    const getter = vi.fn(() => valid.signature.receiptId);
    const accessor = Object.defineProperty(
      { ...valid.signature },
      "receiptId",
      { get: getter },
    );
    const trap = vi.fn(() => Reflect.ownKeys(valid));
    for (const signatures of [
      Array(1),
      [Object.create(valid)],
      [new Proxy(valid, { ownKeys: trap })],
      [{ ...valid, signature: extra }],
      [{ ...valid, signature: accessor }],
      [{ ...valid, signature: { ...valid.signature, sequence: 0.5 } }],
      [
        {
          ...valid,
          signature: { ...valid.signature, sequence: 2_147_483_648 },
        },
      ],
      [
        {
          ...valid,
          signature: { ...valid.signature, type: "candidate_confirmed" },
        },
      ],
      [{ ...valid, consent: { ...valid.consent, type: "declined" } }],
      [{ signature: valid.signature }],
    ]) {
      expect(
        deriveRecipientStage(input, stored, { journalCount: 7, signatures }),
      ).toEqual(invalidHistory);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(trap).not.toHaveBeenCalled();
    expect(
      deriveRecipientStage(input, stored, {
        journalCount: 7,
        signatures: [],
        finalized: true,
      }),
    ).toEqual(invalidHistory);
  });

  it("returns frozen snapshots and fixed failures", () => {
    const { assignmentIds, fact, input, stage } = setup();
    const committed = fact(0, 4, 7);
    const signatures = [committed];
    Object.freeze(committed.consent);
    Object.freeze(committed.signature);
    Object.freeze(committed);
    Object.freeze(signatures);
    Object.freeze(input.assignment.review.plan.recipients);
    const result = stage(signatures);
    expect(result).toEqual(signing(assignmentIds[1]));
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.success || result.stage !== "individual-signing") {
      throw new Error("Expected an eligible signer.");
    }
    expect(Object.isFrozen(result.eligibleAssignmentIds)).toBe(true);
    input.assignment.assignments[1].assignmentId = id(99);
    const failure = stage(signatures);
    expect(failure).toEqual(invalidReview);
    expect(Object.isFrozen(failure)).toBe(true);
    expect(result).toEqual(signing(assignmentIds[1]));
  });
});
