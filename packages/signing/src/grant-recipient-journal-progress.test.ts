// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { grantJournalFixture } from "./grant-recipient-journal-progress.fixture.ts";
import { verifyGrantRecipientJournalProgress } from "./grant-recipient-journal-progress.ts";
import { verifyRecipientJournalProgress } from "./recipient-journal-progress.ts";
import { deriveRecipientStage } from "./recipient-stage.ts";
import {
  fixture,
  id,
  linkedFixture,
  storedReview,
} from "./review-commitment.fixture.ts";
import {
  grantFixture,
  kinds,
  type Kind,
  type Routing,
} from "./review-grant-link.fixture.ts";

const invalid = { success: false, code: "invalid_journal_progress" };

function setup(kind: Kind, routing: Routing = "parallel") {
  const { input, selectedOrigin } = grantFixture(kind, routing);
  return grantJournalFixture(input, selectedOrigin);
}

describe.each(kinds)("%s grant journal", (kind) => {
  it.each(["serial", "parallel"] as const)(
    "reconciles the exact partial and complete %s prefixes",
    (routing) => {
      const run = setup(kind, routing);
      const [first, second] = run.assignmentIds;
      run.append("signed", first, {
        reviewRevisionId: id(39_000),
        sourceCommitment: "a".repeat(64),
      });
      expect(run.verify()).toMatchObject({
        success: true,
        stage: {
          stage: "individual-signing",
          eligibleAssignmentIds:
            routing === "serial" ? [first] : [first, second].sort(),
        },
        signatures: [],
      });
      const finishSecond =
        routing === "parallel" ? run.consentFor(run.start(second)) : undefined;
      const firstPair = run.sign(first);
      expect(run.verify()).toMatchObject({
        success: true,
        origin: { kind },
        stage: { stage: "individual-signing", eligibleAssignmentIds: [second] },
        signatures: [
          {
            assignmentId: first,
            contactVersionId: firstPair.verification.contactVersionId,
            signerPrincipalId: firstPair.verification.signerPrincipalId,
            verification: {
              operationId: firstPair.verification.operationId,
              sequence: firstPair.verification.sequence,
              evidenceId: firstPair.verification.evidenceId,
            },
            consent: { receiptId: firstPair.consent.receiptId },
            signature: { receiptId: firstPair.signature.receiptId },
          },
        ],
      });
      if (finishSecond) {
        run.signatures.push(finishSecond());
      } else {
        run.sign(second);
      }
      const result = run.verify();
      expect(result).toMatchObject({
        success: true,
        checkpoint: run.checkpoint(),
        stage: { stage: "standard-signatures-committed" },
        signatures: [{ assignmentId: first }, { assignmentId: second }],
        pendingConsents: [],
      });
      if (!result.success) throw new Error("Expected a complete grant prefix.");
      expect(result.signatures.every(Object.isFrozen)).toBe(true);
      expect(Object.isFrozen(result.signatures[0].verification)).toBe(true);
      firstPair.verification.evidenceId = id(39_001);
      run.rows[0].event.evidenceId = id(39_002);
      expect(result.signatures[0].verification.evidenceId).not.toBe(id(39_001));
      expect(result.checkpoint).toEqual(run.checkpoint());
    },
  );
});

describe("grant journal rejection boundaries", () => {
  it("rejects crossed verification and receipts", () => {
    const run = setup("pending-equity-grant");
    const [first, second] = run.assignmentIds;
    const firstPair = run.sign(first);
    const secondPair = run.sign(second);
    const changes: Record<string, (pair: typeof firstPair) => void> = {
      "verification principal": (pair) => {
        pair.verification.signerPrincipalId =
          secondPair.verification.signerPrincipalId;
      },
      "verification contact": (pair) => {
        pair.verification.contactVersionId =
          secondPair.verification.contactVersionId;
      },
      "verification operation": (pair) => {
        pair.verification.operationId = secondPair.verification.operationId;
      },
      "verification sequence": (pair) => {
        pair.verification.sequence = secondPair.verification.sequence;
      },
      "consent session": (pair) => {
        pair.consentBinding.sessionId = secondPair.consentBinding.sessionId;
      },
      "signature session": (pair) => {
        pair.signatureBinding.sessionId = secondPair.signatureBinding.sessionId;
      },
      "disclosure operation": (pair) => {
        pair.signatureBinding.disclosureOperationId =
          secondPair.signatureBinding.disclosureOperationId;
      },
      "consent acceptance": (pair) => {
        pair.consentBinding.accepted = false;
      },
      "consent receipt": (pair) => {
        pair.signature.consentReceiptId = secondPair.consent.receiptId;
      },
      "duplicate receipt ID": (pair) => {
        pair.signature.receiptId = secondPair.signature.receiptId;
      },
      "signature event digest": (pair) => {
        pair.signatureBinding.eventDigest =
          secondPair.signatureBinding.eventDigest;
      },
      "verification source commitment": (pair) => {
        pair.verification.reviewCommitment = "b".repeat(64);
      },
      "consent source commitment": (pair) => {
        pair.consent.reviewCommitment = "b".repeat(64);
      },
      "verification tenant": (pair) => {
        pair.verification.companyId = id(39_003);
      },
      "signature tenant": (pair) => {
        pair.signature.companyId = id(39_003);
      },
    };
    for (const [label, change] of Object.entries(changes)) {
      const proof = structuredClone(run.history());
      change(proof.signatures[0]);
      expect(run.verify({ proof }), label).toEqual(invalid);
    }
  });

  it("requires verification and every committed signature", () => {
    const run = setup("posted-equity-grant");
    const [first, second] = run.assignmentIds;
    const pair = run.sign(first);
    expect(run.verify()).toMatchObject({ success: true });
    const anchor = run.checkpoint();
    const events = structuredClone(run.rows);
    events[0].event.type = "viewed";
    expect(run.verify({ anchor, events })).toEqual(invalid);
    expect(run.verify({ anchor, events: events.slice(1) })).toEqual(invalid);
    const proof = run.history();
    expect(
      run.verify({
        proof: {
          ...proof,
          signatures: [{ ...pair, verification: undefined }],
        },
      }),
    ).toEqual(invalid);
    run.sign(second);
    expect(run.verify({ proof })).toEqual(invalid);
    expect(
      run.verify({ proof: { ...run.history(), signatures: [pair] } }),
    ).toEqual(invalid);
    run.append("verified", second, { evidenceId: pair.signature.evidenceId });
    expect(run.verify()).toEqual(invalid);

    const missing = setup("posted-equity-grant");
    missing.signatures.push(
      missing.consentFor(missing.start(missing.assignmentIds[0], "viewed"))(),
    );
    expect(missing.verify()).toEqual(invalid);
  });

  it("rejects repeated signers and wrong serial order", () => {
    const parallel = setup("pending-equity-grant");
    parallel.sign(parallel.assignmentIds[0]);
    parallel.sign(parallel.assignmentIds[0]);
    expect(parallel.verify()).toEqual(invalid);

    const serial = setup("posted-equity-grant", "serial");
    serial.sign(serial.assignmentIds[1]);
    serial.sign(serial.assignmentIds[0]);
    expect(serial.verify()).toEqual(invalid);
  });

  it("rejects a serial verification before the preceding signature", () => {
    const run = setup("pending-equity-grant", "serial");
    const [first, second] = run.assignmentIds;
    const verification = run.start(second);
    run.sign(first);
    run.signatures.push(run.consentFor(verification)());
    expect(run.verify()).toEqual(invalid);
  });

  it.each(["verified", "consented"] as const)(
    "rejects an out-of-order pending %s event during serial progress",
    (type) => {
      const run = setup("posted-equity-grant", "serial");
      run.append(type, run.assignmentIds[1]);
      expect(run.verify()).toEqual(invalid);
    },
  );

  it("requires the exact selected origin and scoped inventory", () => {
    const run = setup("posted-equity-grant");
    const origin = structuredClone(run.selectedOrigin);
    origin.binding.ledgerRevision = "9007199254740994";
    expect(run.verify({ origin })).toEqual(invalid);
    const reviewInput = structuredClone(run.input);
    reviewInput.linkInventory.links.length = 0;
    expect(run.verify({ reviewInput })).toEqual(invalid);
  });

  it("bounds inputs and rejects accessors without reading their values", () => {
    const run = setup("posted-equity-grant");
    const pair = run.sign(run.assignmentIds[0]);
    expect(
      run.verify({
        proof: {
          ...run.history(),
          signatures: Array.from(
            { length: envelopePlanLimits.recipients + 1 },
            () => pair,
          ),
        },
      }),
    ).toEqual(invalid);
    const getter = vi.fn(() => pair.verification);
    const wrapped = Object.defineProperty({ ...pair }, "verification", {
      get: getter,
    });
    const unavailable = verifyGrantRecipientJournalProgress(
      null,
      null,
      null,
      null,
      null,
      null,
    );
    expect(
      run.verify({ proof: { ...run.history(), signatures: [wrapped] } }),
    ).toBe(unavailable);
    expect(getter).not.toHaveBeenCalled();
    expect(run.verify({ events: new Proxy(run.rows, {}) })).toEqual(invalid);
  });

  it("keeps v1 stages private to legacy reviews", () => {
    const run = setup("pending-equity-grant");
    const history = run.history();
    expect(deriveRecipientStage(run.input, run.stored, history)).toEqual({
      success: false,
      code: "invalid_review",
    });
    expect(
      verifyRecipientJournalProgress(
        run.input,
        run.stored,
        run.checkpoint(),
        run.rows,
        history,
      ),
    ).toEqual(invalid);

    for (const legacy of [
      fixture("standard"),
      fixture("sealed"),
      fixture("standard", "secure-send"),
      linkedFixture("standard"),
    ]) {
      const stored = storedReview(legacy);
      expect(
        verifyGrantRecipientJournalProgress(
          legacy,
          stored,
          run.selectedOrigin,
          run.checkpoint(),
          run.rows,
          history,
        ),
      ).toEqual(invalid);
      expect(
        verifyRecipientJournalProgress(
          legacy,
          stored,
          run.checkpoint(),
          run.rows,
          history,
        ),
      ).toMatchObject({ success: true });
    }
  });
});
