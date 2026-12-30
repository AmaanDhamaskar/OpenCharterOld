// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { verifyRecipientJournalProgress } from "./recipient-journal-progress.ts";
import {
  fixture,
  id,
  linkedFixture,
  storedReview,
  type Fixture,
} from "./review-commitment.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "./signing-events.ts";

const invalid = { success: false, code: "invalid_journal_progress" };

function serialReview(mode: "standard" | "sealed") {
  const input = linkedFixture(mode);
  const { assignments, review } = input.assignment;
  const recipientIds = assignments.map((row) => row.assignmentId).reverse();
  review.plan.routing = { kind: "serial", recipientIds };
  for (const assignment of assignments) {
    assignment.routing = "serial";
    assignment.serialSlot = recipientIds.indexOf(assignment.assignmentId) + 1;
  }
  return input;
}

function setup(input: Fixture = linkedFixture("standard")) {
  const stored = storedReview(input);
  const { context, assignments } = input.assignment;
  const { companyId, envelopeId, reviewRevisionId } = context;
  const reviewCommitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const assignmentIds = assignments.map((row) => row.assignmentId);
  const rows: { event: SigningEvent; digest: string }[] = [];
  let head = SIGNING_EVENT_GENESIS;
  let count = 0;

  function checkpoint() {
    return { companyId, envelopeId, head, count };
  }

  function append(
    type: SigningEvent["type"],
    patch: Partial<SigningEvent> = {},
  ) {
    const sequence = count + 1;
    const occurredAt = new Date(
      Date.UTC(2027, 0, 1, 0, 0, 0, sequence),
    ).toISOString();
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence,
      occurredAt,
      type,
      principalKind: "recipient",
      principalId: assignmentIds[0],
      sourceCommitment: reviewCommitment,
      evidenceId: id(20_000 + sequence),
      previousDigest: head,
      ...patch,
    };
    const digest = digestSigningEvent(event);
    if (!digest) {
      throw new Error("Expected a valid synthetic event.");
    }
    rows.push({ event, digest });
    head = digest;
    count = sequence;
    return event;
  }

  function consent(index: number, patch: Partial<SigningEvent> = {}) {
    return append("consented", { principalId: assignmentIds[index], ...patch });
  }

  function sign(
    index: number,
    consentEvent: SigningEvent,
    patch: Partial<SigningEvent> = {},
  ) {
    const { assignmentId, principalId, contactVersionId } = assignments[index];
    const event = append("signed", { principalId: assignmentId, ...patch });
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
      receiptId: id(21_000 + index),
      evidenceId: consentEvent.evidenceId,
      sequence: consentEvent.sequence,
      consentVersion: 1,
    };
    return {
      consent,
      signature: {
        ...scope,
        type: "signed",
        receiptId: id(22_000 + index),
        evidenceId: event.evidenceId,
        sequence: event.sequence,
        consentReceiptId: consent.receiptId,
        consentEvidenceId: consent.evidenceId,
      },
    };
  }

  const signatures: ReturnType<typeof sign>[] = [];

  function verify(
    substitutions: {
      anchor?: unknown;
      events?: unknown;
      history?: unknown;
      selectedReview?: unknown;
    } = {},
  ) {
    const {
      anchor = checkpoint(),
      events = rows,
      history = { journalCount: count, signatures },
      selectedReview = stored,
    } = substitutions;
    return verifyRecipientJournalProgress(
      input,
      selectedReview,
      anchor,
      events,
      history,
    );
  }

  return {
    append,
    assignmentIds,
    checkpoint,
    consent,
    input,
    rows,
    sign,
    signatures,
    verify,
  };
}

describe("recipient journal progress", () => {
  it.each(["standard", "sealed"] as const)(
    "verifies interleaved %s Governance signatures against the whole prefix",
    (mode) => {
      const run = setup(linkedFixture(mode));
      const [first, second] = run.assignmentIds;
      const priorReview = id(100);
      run.append("consented", {
        reviewRevisionId: priorReview,
        sourceCommitment: "a".repeat(64),
      });
      run.append("signed", { reviewRevisionId: priorReview });
      run.append("sent", { principalKind: "service", principalId: id(101) });
      const pending = run.consent(1);
      run.consent(0);
      const confirmed = run.consent(0);
      run.append("viewed", { principalId: second });
      const firstPair = run.sign(0, confirmed);
      run.signatures.push(firstPair);
      expect(run.verify()).toEqual({
        success: true,
        checkpoint: run.checkpoint(),
        review: {
          mode,
          purpose: "signing",
          reviewRevisionId: run.input.review.reviewRevisionId,
          reviewRevisionNumber: run.input.review.reviewRevisionNumber,
          reviewCommitment: confirmed.sourceCommitment,
        },
        stage: {
          success: true,
          stage: "individual-signing",
          eligibleAssignmentIds: [second],
        },
        signatures: [
          {
            assignmentId: first,
            consent: {
              receiptId: firstPair.consent.receiptId,
              evidenceId: confirmed.evidenceId,
              sequence: confirmed.sequence,
              occurredAt: confirmed.occurredAt,
            },
            signature: {
              receiptId: firstPair.signature.receiptId,
              evidenceId: firstPair.signature.evidenceId,
              sequence: firstPair.signature.sequence,
              occurredAt: run.rows.at(-1)?.event.occurredAt,
            },
          },
        ],
        pendingConsents: [
          {
            assignmentId: second,
            evidenceId: pending.evidenceId,
            sequence: pending.sequence,
            occurredAt: pending.occurredAt,
          },
        ],
      });

      run.signatures.push(run.sign(1, pending));
      run.append("completed", { principalKind: "service" });
      const anchor = run.checkpoint();
      const events = run.rows.slice();
      const history = {
        journalCount: anchor.count,
        signatures: run.signatures,
      };
      const completion = run.verify({ anchor, events, history });
      expect(completion).toMatchObject({
        success: true,
        stage: { stage: mode + "-signatures-committed" },
        signatures: [{ assignmentId: first }, { assignmentId: second }],
        pendingConsents: [],
      });
      run.append("exported", { principalKind: "member" });
      expect(run.verify({ anchor })).toEqual(invalid);
      expect(run.verify({ events, history })).toEqual(invalid);
      expect(run.verify({ anchor, events, history })).toEqual(completion);
    },
  );

  it("derives serial eligibility in reviewed order", () => {
    const run = setup(serialReview("sealed"));
    const [first, second] = run.assignmentIds;
    expect(run.verify()).toMatchObject({
      success: true,
      stage: { stage: "individual-signing", eligibleAssignmentIds: [second] },
    });
    const secondConsent = run.consent(1);
    expect(run.verify()).toMatchObject({
      stage: { stage: "individual-signing", eligibleAssignmentIds: [second] },
      pendingConsents: [{ assignmentId: second }],
    });
    run.signatures.push(run.sign(1, secondConsent));
    expect(run.verify()).toMatchObject({
      stage: { stage: "individual-signing", eligibleAssignmentIds: [first] },
      pendingConsents: [],
    });
    run.signatures.push(run.sign(0, run.consent(0)));
    expect(run.verify()).toMatchObject({
      success: true,
      stage: { stage: "sealed-signatures-committed" },
    });

    const skipped = setup(serialReview("standard"));
    skipped.signatures.push(skipped.sign(0, skipped.consent(0)));
    expect(skipped.verify()).toEqual(invalid);
  });

  it("rejects consent and signing facts for viewers", () => {
    const run = setup(fixture("standard", "secure-send"));
    run.append("signed", { reviewRevisionId: id(99) });
    run.append("viewed");
    expect(run.verify()).toMatchObject({
      success: true,
      stage: { stage: "viewer-only" },
      signatures: [],
      pendingConsents: [],
    });
    run.consent(0);
    expect(run.verify()).toEqual(invalid);
  });

  it("requires one receipt pair per signed event", () => {
    const run = setup();
    const earlier = run.consent(0);
    const later = run.consent(1);
    const firstPair = run.sign(0, earlier);
    const partial = run.checkpoint();
    const partialEvents = run.rows.slice();
    const secondPair = run.sign(1, later);
    const journalCount = run.checkpoint().count;
    run.signatures.push(firstPair, secondPair);
    expect(run.verify().success).toBe(true);

    for (const signatures of [
      [],
      [firstPair],
      [secondPair],
      [firstPair, firstPair],
      [secondPair, firstPair],
      [
        { ...firstPair, consent: { ...firstPair.consent, sequence: 2 } },
        secondPair,
      ],
      [
        {
          ...firstPair,
          signature: { ...firstPair.signature, sequence: 4 },
        },
      ],
      [
        {
          ...firstPair,
          signature: { ...firstPair.signature, evidenceId: id(123) },
        },
        secondPair,
      ],
    ]) {
      expect(run.verify({ history: { journalCount, signatures } })).toEqual(
        invalid,
      );
    }
    expect(
      run.verify({
        anchor: partial,
        events: partialEvents,
        history: { journalCount: partial.count, signatures: [secondPair] },
      }),
    ).toEqual(invalid);
  });

  it.each([
    { type: "viewed" },
    { reviewRevisionId: id(98) },
    { principalKind: "service" },
    { principalId: id(98) },
    { sourceCommitment: "f".repeat(64) },
  ] as const)("rejects a crossed earlier consent event with %j", (patch) => {
    const run = setup();
    run.signatures.push(run.sign(0, run.consent(0, patch)));
    expect(run.verify()).toEqual(invalid);
  });

  it.each([
    { principalKind: "member" },
    { principalId: id(98) },
    { sourceCommitment: "f".repeat(64) },
  ] as const)("rejects a signed event with unsupported scope %j", (patch) => {
    const run = setup();
    run.signatures.push(run.sign(0, run.consent(0), patch));
    expect(run.verify()).toEqual(invalid);
  });

  it("keeps the latest consent for each unsigned signer", () => {
    const run = setup();
    run.consent(1);
    const latest = run.consent(1);
    run.append("downloaded");
    expect(run.verify()).toMatchObject({
      success: true,
      signatures: [],
      pendingConsents: [
        {
          assignmentId: run.assignmentIds[1],
          sequence: latest.sequence,
          evidenceId: latest.evidenceId,
          occurredAt: latest.occurredAt,
        },
      ],
    });
    run.consent(1, { evidenceId: latest.evidenceId });
    expect(run.verify()).toEqual(invalid);
  });

  it("rejects reordered, truncated and altered rows", () => {
    const run = setup();
    run.append("viewed");
    run.signatures.push(run.sign(0, run.consent(0)));
    const anchor = run.checkpoint();
    const [view, consent, signed] = run.rows;
    expect(run.verify().success).toBe(true);
    for (const events of [
      [consent, view, signed],
      [view, consent],
      [
        { ...view, event: { ...view.event, type: "downloaded" } },
        consent,
        signed,
      ],
      [{ ...view, digest: "f".repeat(64) }, consent, signed],
      [view, consent, { ...signed, digest: "f".repeat(64) }],
    ]) {
      expect(run.verify({ anchor, events })).toEqual(invalid);
    }
    expect(run.verify({ anchor: { ...anchor, head: "e".repeat(64) } })).toEqual(
      invalid,
    );
    expect(
      run.verify({ history: { journalCount: 4, signatures: run.signatures } }),
    ).toEqual(invalid);
  });

  it.each(["companyId", "envelopeId"] as const)(
    "rejects a valid chain for another %s",
    (field) => {
      const run = setup();
      const event = run.append("viewed", { [field]: id(99) });
      const anchor = { ...run.checkpoint(), [field]: event[field] };
      expect(run.verify({ anchor })).toEqual(invalid);
    },
  );

  it("rejects malformed records without reading accessors or proxies", () => {
    const run = setup();
    expect(run.verify().success).toBe(true);
    expect(
      run.verify({ anchor: { ...run.checkpoint(), head: "f".repeat(64) } }),
    ).toEqual(invalid);
    const event = run.append("viewed");
    const row = run.rows[0];
    const getter = vi.fn(() => event.evidenceId);
    const trap = vi.fn(() => Reflect.ownKeys(row));
    const accessor = Object.defineProperty({ ...event }, "evidenceId", {
      get: getter,
    });
    for (const events of [
      Array(1),
      [{ ...row, event: accessor }],
      [{ ...row, verdict: true }],
      [new Proxy(row, { ownKeys: trap })],
      Object.assign([row], { tag: "extra" }),
    ]) {
      expect(run.verify({ events })).toEqual(invalid);
    }
    expect(getter).not.toHaveBeenCalled();
    expect(trap).not.toHaveBeenCalled();
    expect(
      run.verify({
        anchor: { ...run.checkpoint(), count: -0 },
      }),
    ).toEqual(invalid);
    expect(
      run.verify({
        selectedReview: { ...storedReview(run.input), companyId: id(99) },
      }),
    ).toEqual(invalid);
  });

  it("returns detached and frozen facts and fixed errors", () => {
    const run = setup();
    const pendingEvent = run.consent(1);
    const firstPair = run.sign(0, run.consent(0));
    run.signatures.push(firstPair);
    const anchor = run.checkpoint();
    const result = run.verify({ anchor });
    if (!result.success || result.stage.stage !== "individual-signing") {
      throw new Error("Expected partial progress.");
    }
    expect(Object.isFrozen(result)).toBe(true);
    for (const value of [
      result.checkpoint,
      result.review,
      result.stage,
      result.stage.eligibleAssignmentIds,
      result.signatures,
      result.signatures[0],
      result.signatures[0].consent,
      result.signatures[0].signature,
      result.pendingConsents,
      result.pendingConsents[0],
    ]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    const evidenceId = pendingEvent.evidenceId;
    const receiptId = firstPair.consent.receiptId;
    pendingEvent.evidenceId = id(99);
    firstPair.consent.receiptId = id(99);
    anchor.head = "f".repeat(64);
    expect(result.pendingConsents[0].evidenceId).toBe(evidenceId);
    expect(result.signatures[0].consent.receiptId).toBe(receiptId);
    const failure = run.verify({ anchor });
    expect(failure).toEqual(invalid);
    expect(Object.isFrozen(failure)).toBe(true);
  });
});
