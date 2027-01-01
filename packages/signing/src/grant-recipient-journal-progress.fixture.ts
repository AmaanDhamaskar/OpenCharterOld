// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import type { EnvelopePlan } from "./envelope-plan.ts";
import { verifyGrantRecipientJournalProgress } from "./grant-recipient-journal-progress.ts";
import { id, type Fixture } from "./review-commitment.fixture.ts";
import { computeReviewCommitment } from "./review-commitment.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "./signing-events.ts";

type JournalInput = {
  assignment: {
    context: Fixture["assignment"]["context"];
    assignments: readonly Pick<
      Fixture["assignment"]["assignments"][number],
      "assignmentId" | "principalId" | "contactVersionId"
    >[];
    review: { plan: { routing: EnvelopePlan["routing"] } };
  };
};

export function grantJournalFixture<Input extends JournalInput, Origin>(
  input: Input,
  selectedOrigin: Origin,
  firstEventMs = Date.UTC(2027, 0, 1),
) {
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
      occurredAt: new Date(firstEventMs + sequence).toISOString(),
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
