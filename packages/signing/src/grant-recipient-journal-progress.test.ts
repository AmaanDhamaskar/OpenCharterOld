// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { verifyGrantRecipientJournalProgress } from "./grant-recipient-journal-progress.ts";
import { verifyRecipientJournalProgress } from "./recipient-journal-progress.ts";
import { deriveRecipientStage } from "./recipient-stage.ts";
import {
  fixture,
  id,
  linkedFixture,
  storedReview,
} from "./review-commitment.fixture.ts";
import { computeReviewCommitment } from "./review-commitment.ts";
import {
  grantFixture,
  kinds,
  type Kind,
  type Routing,
} from "./review-grant-link.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "./signing-events.ts";

const invalid = { success: false, code: "invalid_journal_progress" };

function setup(kind: Kind, routing: Routing = "parallel") {
  const { input, selectedOrigin } = grantFixture(kind, routing);
  const computed = computeReviewCommitment(input, selectedOrigin);
  if (!computed.success) throw new Error("Invalid grant fixture.");
  const { context, assignments, review } = input.assignment;
  const { purpose, ...identity } = context;
  const stored = { ...identity, reviewCommitment: computed.commitment };
  const reviewCommitment = Buffer.from(computed.commitment).toString("hex");
  const assignmentIds =
    review.plan.routing.kind === "serial"
      ? review.plan.routing.recipientIds
      : assignments.map(({ assignmentId }) => assignmentId);
  const rows: { event: SigningEvent; digest: string }[] = [];

  function checkpoint() {
    return {
      companyId: context.companyId,
      envelopeId: context.envelopeId,
      head: rows.at(-1)?.digest ?? SIGNING_EVENT_GENESIS,
      count: rows.length,
    };
  }

  function append(
    type: SigningEvent["type"],
    principalId: string,
    patch: Partial<SigningEvent> = {},
  ) {
    const { companyId, envelopeId, count, head } = checkpoint();
    const sequence = count + 1;
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId: context.reviewRevisionId,
      sequence,
      occurredAt: new Date(
        Date.UTC(2027, 0, 1, 0, 0, 0, sequence),
      ).toISOString(),
      type,
      principalKind: "recipient",
      principalId,
      sourceCommitment: reviewCommitment,
      evidenceId: id(30_000 + sequence),
      previousDigest: head,
      ...patch,
    };
    const digest = digestSigningEvent(event);
    if (digest === undefined) throw new Error("Invalid event fixture.");
    const row = { event, digest };
    rows.push(row);
    return row;
  }

  function start(
    assignmentId: string,
    eventType: "verified" | "viewed" = "verified",
  ) {
    const assignment = assignments.find(
      (row) => row.assignmentId === assignmentId,
    );
    if (!assignment) throw new Error("Unknown fixture assignment.");
    const { principalId: signerPrincipalId, contactVersionId } = assignment;
    const { event } = append(eventType, assignmentId);
    return {
      ...identity,
      purpose,
      assignmentId,
      signerPrincipalId,
      contactVersionId,
      reviewCommitment,
      evidenceId: event.evidenceId,
      sequence: event.sequence,
      outcome: "session_created" as const,
      operationId: id(31_000 + event.sequence),
      flowId: id(32_000 + event.sequence),
      sessionId: id(33_000 + event.sequence),
    };
  }

  function consentFor(verification: ReturnType<typeof start>) {
    const {
      flowId,
      sessionId,
      operationId: verificationOperationId,
      assignmentId,
      signerPrincipalId,
      contactVersionId,
    } = verification;
    const { event, digest } = append("consented", assignmentId);
    const scope = {
      ...context,
      assignmentId,
      signerPrincipalId,
      contactVersionId,
      reviewCommitment,
    };
    const binding = {
      flowId,
      sessionId,
      verificationOperationId,
      disclosureOperationId: id(34_000 + event.sequence),
    };
    const consent = {
      ...scope,
      receiptId: id(35_000 + event.sequence),
      type: "consented",
      evidenceId: event.evidenceId,
      sequence: event.sequence,
      consentVersion: 1,
    };
    const consentBinding = {
      ...binding,
      operationId: id(36_000 + event.sequence),
      accepted: true,
      eventDigest: digest,
    };
    return () => {
      const { event, digest } = append("signed", assignmentId);
      return {
        verification,
        consent,
        consentBinding,
        signature: {
          ...scope,
          receiptId: id(37_000 + event.sequence),
          type: "signed",
          evidenceId: event.evidenceId,
          sequence: event.sequence,
          consentReceiptId: consent.receiptId,
          consentEvidenceId: consent.evidenceId,
        },
        signatureBinding: {
          ...binding,
          operationId: id(38_000 + event.sequence),
          eventDigest: digest,
        },
      };
    };
  }

  const signatures: ReturnType<ReturnType<typeof consentFor>>[] = [];
  function sign(assignmentId: string) {
    const pair = consentFor(start(assignmentId))();
    signatures.push(pair);
    return pair;
  }
  const history = () => ({ journalCount: rows.length, signatures });

  function verify(
    options: {
      reviewInput?: unknown;
      origin?: unknown;
      anchor?: unknown;
      events?: unknown;
      proof?: unknown;
    } = {},
  ) {
    return verifyGrantRecipientJournalProgress(
      options.reviewInput ?? input,
      stored,
      options.origin ?? selectedOrigin,
      options.anchor ?? checkpoint(),
      options.events ?? rows,
      options.proof ?? history(),
    );
  }

  return {
    input,
    stored,
    selectedOrigin,
    assignmentIds,
    append,
    checkpoint,
    start,
    consentFor,
    sign,
    history,
    rows,
    signatures,
    verify,
  };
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
