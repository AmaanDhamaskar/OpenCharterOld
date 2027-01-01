// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { prepareStandardSigningSubmission } from "../draft/standard-submission.ts";
import { closed, flowId, time, uuid } from "../guest-browser/contracts.ts";
import type { DraftContext } from "../guest-proofs/draft-context.ts";
import { observeAbort, transaction } from "../guest-redemption/contracts.ts";
import { readRecipientJournalProgressSnapshot } from "../recipient-journal-progress.ts";
import { digestSigningEvent } from "../signing-events.ts";
import type { TakeConfirmationPresentation } from "./confirmation-presentation.ts";
import type { loadCheckedDraft } from "./draft-worker-preview.ts";
import {
  issuanceSelector,
  type DraftGuard,
  type IssuanceSelector,
} from "./field-plan-contracts.ts";
import { requireFieldPlan } from "./field-plan-issuance.ts";
import {
  guestServiceRoles,
  lockedGuestSession,
  noticeReviewInputs,
  scopedJournal,
} from "./notice-contracts.ts";

type Physical = z.output<typeof transaction>;
type Options = Parameters<typeof prepareStandardSigningSubmission>[0];
type Protected = Extract<
  ReturnType<typeof prepareStandardSigningSubmission>,
  { success: true }
>;
type Preview = NonNullable<Awaited<ReturnType<typeof loadCheckedDraft>>>;
type PageSlot = ReturnType<Preview["readChecked"]>["slots"][number];

const signed = closed({
  status: z.literal("signed"),
  operationId: flowId,
  receiptId: flowId,
  evidenceId: flowId,
  journal: scopedJournal,
});
const connectionProfile = closed({
  transaction,
  executionRole: guestServiceRoles.executionRole,
});
const commit = closed({
  selector: issuanceSelector,
  transaction,
  executionRole: guestServiceRoles.executionRole,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
  result: signed,
});
const committed = closed({
  reader: transaction,
  checkedAt: time,
  locked: lockedGuestSession,
  inputs: noticeReviewInputs,
  receipt: closed({
    selector: issuanceSelector,
    transaction,
    executionRole: guestServiceRoles.executionRole,
    confirmationOperationId: flowId,
    draftVersion: flowId,
    displayReference: flowId,
    consentReceiptId: flowId,
    signerPrincipalId: uuid,
    contactVersionId: uuid,
    deadline: time,
    result: signed,
  }),
  consumption: closed({
    selector: issuanceSelector,
    transaction,
    executionRole: guestServiceRoles.executionRole,
    action: z.literal("consume"),
    predecessorOperationId: flowId,
    draftVersion: flowId,
    draftExpiresAt: time,
    consentReceiptId: flowId,
  }),
  active: z.null(),
});

type Consume = Readonly<{
  verified: true;
  action: "consume";
  command: "confirm-draft";
  operationId: string;
  requestId: string;
  scopeDigest: string;
  verifiedAt: number;
  transaction: Physical;
  executionRole: string;
  workloadExpiresAt: number;
  responseExpiresAt: number;
  consentOperationId: string;
  consentTransaction: Physical;
  predecessorOperationId: string;
  draftVersion: string;
  draftExpiresAt: number;
  token: null;
}>;
type Display = Readonly<{
  reference: string;
  operationId: string;
  requestId: string;
  confirmationOperationId: string;
  draftVersion: string;
  sessionId: string;
  assignmentId: string;
  reviewRevisionId: string;
  reviewCommitment: string;
  expiresAt: number;
  journal: DraftContext["journal"];
  slots: readonly (Omit<PageSlot, "pageDigests"> & {
    accessReleaseId: string;
    pageCount: number;
  })[];
}>;
type SignatureVerdict = Readonly<{
  confirmation: Readonly<{
    command: "confirm-draft";
    intent: "confirm-signature";
    operationId: string;
    requestId: string;
    predecessorOperationId: string;
    draftVersion: string;
    sessionId: string;
    displayReference: string;
  }>;
  stage: "individual-signing";
  eligibleAssignmentId: string;
  pendingConsent: Readonly<{
    assignmentId: string;
    receiptId: string;
    sequence: number;
    evidenceId: string;
    occurredAt: string;
  }>;
  journal: z.output<typeof scopedJournal>;
  consume: Consume;
  display: Display;
  protected: Readonly<{
    evidenceId: string;
    fieldKeyVersion: number;
    enteredFields: string;
    addressEvidence: string;
  }>;
}>;

export type SignaturePreparation = Readonly<{
  context: DraftContext;
  prepared: Protected;
  consume: Consume;
  display: Display;
  deadline: number;
  requireBoundDeadline: () => void;
}>;

type Commands = Readonly<{
  readLocked: () => Promise<unknown>;
  // Dispatch only T249 finish, with the fixed T255 consume and T87 verdict.
  finish: (
    consume: Consume,
    display: Display,
    prepared: Protected,
    verdict: SignatureVerdict,
    beforeSubmit: () => void,
  ) => Promise<unknown>;
  // The scoped adapter retains custody of key bytes and the original ingress
  // address. The synchronous callback must finish before custody is released.
  protect: (
    use: (
      material: Pick<Options, "envelopeKey" | "companyKey" | "address">,
    ) => void,
  ) => void;
}>;

export type SignatureAdapter = Readonly<{
  takePresentation: TakeConfirmationPresentation;
  runSignature: (
    selector: IssuanceSelector,
    use: (connection: unknown, commands: Commands) => Promise<void>,
    guard: DraftGuard & Readonly<{ beforeCommit: () => void }>,
  ) => Promise<unknown>;
  // A distinct current authority read which independently queries the receipt,
  // consumed slot, locked session, and authenticated journal/checkpoint.
  readCommitted: (
    selector: IssuanceSelector,
    guard: DraftGuard,
  ) => Promise<unknown>;
}>;

function wrapperDigest({ nonce, ciphertext, tag }: Protected["enteredFields"]) {
  return createHash("sha256")
    .update([nonce, ciphertext, tag].join(":"))
    .digest("hex");
}

function previousJournal({ consent, journal }: DraftContext) {
  return {
    companyId: consent.companyId,
    envelopeId: consent.envelopeId,
    ...journal,
  };
}

/** Use a single qualified physical transaction and check its independent readback. */
export async function commitGuestSignature(
  adapter: SignatureAdapter,
  selector: IssuanceSelector,
  roles: Readonly<{ loginRole: string; executionRole: string }>,
  guard: DraftGuard,
  prepare: (
    physical: Physical,
    commands: Commands,
  ) => Promise<SignaturePreparation>,
  consumed: () => void,
) {
  type Finished = SignaturePreparation & {
    transaction: Physical;
    result: z.output<typeof signed>;
  };
  const selected = Object.freeze({
    ...selector,
  });
  let entered = false;
  let submitted = false;
  let committing = false;
  let closed = false;
  let invalid = false;
  let finished: Finished | undefined;

  function reject(): never {
    invalid = true;
    throw new Error("Guest signature unavailable.");
  }

  try {
    guard.requireLive();
    const reply = await observeAbort(
      adapter.runSignature(
        selected,
        async (connection, commands) => {
          try {
            if (entered || closed || invalid) reject();
            entered = true;
            guard.requireLive();
            const profile = connectionProfile.parse(connection);
            const physical = Object.freeze(profile.transaction);
            requireFieldPlan(
              physical.loginRole === roles.loginRole &&
                profile.executionRole === roles.executionRole,
            );
            const work = await prepare(physical, commands);
            const { context, prepared, display, consume } = work;
            const { consent } = context;
            const journal = previousJournal(context);
            const verdict: SignatureVerdict = {
              confirmation: {
                command: "confirm-draft",
                intent: "confirm-signature",
                operationId: selected.operationId,
                requestId: selected.requestId,
                predecessorOperationId: consume.predecessorOperationId,
                draftVersion: consume.draftVersion,
                sessionId: selected.sessionId,
                displayReference: display.reference,
              },
              stage: "individual-signing",
              eligibleAssignmentId: consent.assignmentId,
              pendingConsent: {
                assignmentId: consent.assignmentId,
                receiptId: consent.receiptId,
                sequence: consent.eventSequence,
                evidenceId: consent.evidenceId,
                occurredAt: consent.occurredAt,
              },
              journal,
              consume,
              display,
              protected: {
                evidenceId: prepared.evidenceId,
                fieldKeyVersion: prepared.fieldKeyVersion,
                enteredFields: wrapperDigest(prepared.enteredFields),
                addressEvidence: wrapperDigest(prepared.addressEvidence),
              },
            };
            guard.requireLive();
            const result = signed.parse(
              await commands.finish(
                structuredClone(consume),
                structuredClone(display),
                prepared,
                structuredClone(verdict),
                () => {
                  if (submitted || closed || invalid) reject();
                  work.requireBoundDeadline();
                  submitted = true;
                },
              ),
            );
            guard.requireLive();
            requireFieldPlan(
              submitted &&
                result.operationId === selected.operationId &&
                result.evidenceId === prepared.evidenceId &&
                result.receiptId !== prepared.evidenceId &&
                same(result.journal, {
                  ...journal,
                  count: journal.count + 1,
                  head: result.journal.head,
                }) &&
                result.journal.head !== journal.head,
            );
            finished = { ...work, transaction: physical, result };
          } catch {
            reject();
          }
        },
        Object.freeze({
          ...guard,
          beforeCommit() {
            if (committing || closed || invalid || !finished) reject();
            finished.requireBoundDeadline();
            committing = true;
          },
        }),
      ),
      guard.signal,
    );
    closed = true;
    guard.requireLive();
    requireFieldPlan(finished && committing && !invalid);
    const observed = commit.parse(reply);
    requireFieldPlan(
      same(observed.selector, selected) &&
        same(observed.transaction, finished.transaction) &&
        observed.executionRole === roles.executionRole &&
        same(observed.result, finished.result),
    );
    consumed();

    const readStarted = guard.requireLive();
    const audit = committed.parse(
      await observeAbort(adapter.readCommitted(selected, guard), guard.signal),
    );
    checkCommitted(
      audit,
      finished,
      selected,
      roles.executionRole,
      readStarted,
      guard.requireLive(),
    );
    guard.requireLive();
  } finally {
    closed = true;
  }
}

function checkCommitted(
  {
    reader,
    checkedAt,
    locked,
    inputs,
    receipt,
    consumption,
  }: z.output<typeof committed>,
  {
    context,
    transaction: physical,
    result,
    display,
    consume,
    deadline,
  }: SignaturePreparation & {
    transaction: Physical;
    result: z.output<typeof signed>;
  },
  selector: IssuanceSelector,
  executionRole: string,
  readStarted: number,
  now: number,
) {
  const { consent, previewSnapshot } = context;
  requireFieldPlan(
    reader.loginRole === physical.loginRole &&
      reader.xid !== physical.xid &&
      reader.backendPid !== physical.backendPid &&
      locked.checkedAt >= readStarted &&
      locked.checkedAt <= checkedAt &&
      checkedAt <= now &&
      same(locked.state, context.locked.state) &&
      same(locked.durable, context.locked.durable) &&
      same(receipt, {
        selector,
        transaction: physical,
        executionRole,
        confirmationOperationId: consume.predecessorOperationId,
        draftVersion: consume.draftVersion,
        displayReference: display.reference,
        consentReceiptId: consent.receiptId,
        signerPrincipalId: consent.signerPrincipalId,
        contactVersionId: consent.contactVersionId,
        deadline,
        result,
      }) &&
      same(consumption, {
        selector,
        transaction: physical,
        executionRole,
        action: "consume",
        predecessorOperationId: consume.predecessorOperationId,
        draftVersion: consume.draftVersion,
        draftExpiresAt: consume.draftExpiresAt,
        consentReceiptId: consent.receiptId,
      }) &&
      same(inputs.review, previewSnapshot.reviewInput) &&
      same(inputs.storedReview, previewSnapshot.storedReview),
  );
  const journal = readRecipientJournalProgressSnapshot(
    inputs.review,
    inputs.storedReview,
    inputs.checkpoint,
    inputs.events,
    inputs.history,
  );
  requireFieldPlan(journal.success);
  const pair = journal.progress.signatures.find(
    ({ assignmentId }) => assignmentId === consent.assignmentId,
  );
  const event = journal.events[result.journal.count - 1];
  requireFieldPlan(
    pair?.consent.receiptId === consent.receiptId &&
      pair.consent.evidenceId === consent.evidenceId &&
      pair.consent.sequence === consent.eventSequence &&
      pair.signature.receiptId === result.receiptId &&
      pair.signature.evidenceId === result.evidenceId &&
      pair.signature.sequence === result.journal.count &&
      event &&
      digestSigningEvent(event) === result.journal.head &&
      event.previousDigest === context.journal.head &&
      Date.parse(event.occurredAt) >= consume.verifiedAt &&
      Date.parse(event.occurredAt) < deadline &&
      Date.parse(event.occurredAt) <= checkedAt,
  );
}
