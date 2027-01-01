// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { DraftProjection } from "../draft/presentation-projection.ts";
import { prepareStandardSigningSubmission } from "../draft/standard-submission.ts";
import type { DraftContext } from "../guest-proofs/draft-context.ts";
import type { createDraftProofs } from "../guest-proofs/draft-proofs.ts";
import { custodyWindow } from "../guest-redemption/contracts.ts";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { bindConfirmationPresentation } from "./confirmation-presentation.ts";
import { readAssignedPreviewAccess } from "./draft-preview-access.ts";
import type { loadCheckedDraft } from "./draft-worker-preview.ts";
import type {
  DraftToken,
  IssuanceConfiguration,
} from "./field-plan-contracts.ts";
import {
  requireFieldPlan,
  type loadFieldPlanIssuance,
} from "./field-plan-issuance.ts";
import { sendFieldPlanReply } from "./field-plan-response.ts";
import { unavailable, watchRequest, type Options } from "./response.ts";
import {
  commitGuestSignature,
  type SignatureAdapter,
  type SignaturePreparation,
} from "./signature-transaction.ts";

type Claim = NonNullable<
  ReturnType<ReturnType<typeof createDraftProofs>["claim"]>
>;
type Preview = NonNullable<Awaited<ReturnType<typeof loadCheckedDraft>>>;
type Submission = ReturnType<typeof prepareStandardSigningSubmission>;
type PendingConfirmation = Readonly<{
  preview: Preview;
  token: DraftToken;
  displayExpiresAt: number;
  access: ReturnType<typeof readAssignedPreviewAccess>;
  projection: DraftProjection;
  current: () => boolean;
  take: () => void;
  committed: () => void;
}>;

function submissionConsent(context: DraftContext) {
  const { consent } = context;
  const row = readData(context.events, String(consent.eventSequence - 1));
  const event = isRecord(row) ? readData(row, "event") : undefined;
  requireFieldPlan(isRecord(event));
  return {
    companyId: consent.companyId,
    envelopeId: consent.envelopeId,
    reviewRevisionId: consent.reviewRevisionId,
    reviewRevisionNumber: consent.reviewRevisionNumber,
    reviewCommitment: consent.reviewCommitment,
    mode: consent.mode,
    purpose: consent.purpose,
    assignmentId: consent.assignmentId,
    signerPrincipalId: consent.signerPrincipalId,
    contactVersionId: consent.contactVersionId,
    flowId: consent.flowId,
    sessionId: consent.sessionId,
    verificationOperationId: consent.verificationOperationId,
    disclosureOperationId: consent.disclosureOperationId,
    operationId: consent.operationId,
    receiptId: consent.receiptId,
    evidenceId: consent.evidenceId,
    accepted: consent.accepted,
    consentVersion: consent.consentVersion,
    documents: consent.assignedDocuments,
    sequence: consent.eventSequence,
    previousDigest: readData(event, "previousDigest"),
    eventDigest: consent.eventDigest,
    occurredAt: consent.occurredAt,
  };
}

/** Hold the original ingress, display and lease through the private write. */
export async function confirmGuestDraft(
  input: unknown,
  claimed: Claim,
  state: PendingConfirmation,
  config: IssuanceConfiguration,
  issuer: ReturnType<typeof loadFieldPlanIssuance>,
  adapter: SignatureAdapter,
  options: Options,
) {
  const { projection, token, preview } = state;
  const { origin, loginRole, executionRole } = config;
  const { trustedNow, requestExpiresAt, signal } = options;
  const ingress = watchRequest(trustedNow, requestExpiresAt, signal);
  let writing = false;
  let bridge: ReturnType<typeof bindConfirmationPresentation> | undefined;
  let watch: ReturnType<typeof watchRequest> | undefined;

  try {
    const startedAt = performance.now();
    const epoch = ingress.requireLive();
    // This synchronous observation belongs to the affirmative action itself.
    const captured = adapter.takePresentation(input);
    requireFieldPlan(
      captured &&
        state.current() &&
        claimed.origin === origin &&
        claimed.flowId === projection.flowId &&
        claimed.sessionId === projection.sessionId &&
        !signal.aborted,
    );
    const write = captured.write.bind(captured);
    preview.requireLive();
    const presentation = bindConfirmationPresentation(
      captured,
      projection,
      preview,
      epoch,
      startedAt,
    );
    bridge = presentation;
    const expiry = Math.min(
      requestExpiresAt,
      epoch + custodyWindow,
      preview.expiresAt,
      token.expiresAt,
      state.displayExpiresAt,
      presentation.deadline,
    );
    const request = watchRequest(
      ingress.requireLive,
      expiry,
      AbortSignal.any([ingress.signal, presentation.signal]),
    );
    watch = request;
    let deadline = expiry;

    function requireLive(earlier = deadline) {
      deadline = Math.min(deadline, earlier);
      const observed = request.requireLive(deadline);
      preview.requireLive();
      requireFieldPlan(state.current());
      deadline = Math.min(deadline, presentation.requireLive(observed));
      return request.requireLive(deadline);
    }

    requireLive();
    state.take();
    const guard = Object.freeze({ signal: request.signal, requireLive });
    const scope = issuer.select(
      { flowId: claimed.flowId, sessionId: claimed.sessionId },
      deadline,
    );
    const selector = Object.freeze({
      ...scope,
      requestId: presentation.requestId,
      operationId: randomUUID(),
    });

    await commitGuestSignature(
      adapter,
      selector,
      { loginRole, executionRole },
      guard,
      async (physical, commands): Promise<SignaturePreparation> => {
        const fresh = await issuer.read(selector, guard, () =>
          commands.readLocked(),
        );
        const { context, snapshot } = fresh;
        const { consent, disclosure } = context;
        const checked = preview.readChecked(context);
        const access = readAssignedPreviewAccess(
          snapshot.previewAccess,
          context,
          scope,
        );
        requireFieldPlan(
          same(snapshot.active?.token, token) &&
            same(access, state.access) &&
            physical.xid !== token.transaction.xid &&
            physical.xid !== consent.transaction.xid &&
            physical.xid !== disclosure.transaction.xid &&
            selector.requestId !== token.requestId &&
            token.checkedDraft,
        );
        const verdict = claimed.authorize(
          context.withCheckedDraft(checked),
          token,
          requireLive(),
          {
            responseExpiresAt: selector.responseExpiresAt,
            signal: request.signal,
          },
        );
        requireFieldPlan(
          verdict?.command === "confirm-draft" &&
            verdict.draftVersion === projection.draftVersion,
        );
        deadline = Math.min(deadline, verdict.deadline, snapshot.deadline);

        const consume = Object.freeze({
          verified: true as const,
          action: "consume" as const,
          command: "confirm-draft" as const,
          operationId: selector.operationId,
          requestId: selector.requestId,
          scopeDigest: snapshot.scopeDigest,
          verifiedAt: requireLive(),
          transaction: physical,
          executionRole,
          workloadExpiresAt: selector.workloadExpiresAt,
          responseExpiresAt: selector.responseExpiresAt,
          consentOperationId: consent.operationId,
          consentTransaction: consent.transaction,
          predecessorOperationId: token.operationId,
          draftVersion: verdict.draftVersion,
          draftExpiresAt: token.checkedDraft.expiresAt,
          token: null,
        });

        const live = Object.freeze({
          authority: preview.display.authority,
          operationId: selector.operationId,
          flowId: scope.flowId,
          verificationOperationId: consent.verificationOperationId,
          disclosureOperationId: consent.disclosureOperationId,
          snapshot: context.previewSnapshot,
          consent: submissionConsent(context),
        });
        let protectedSubmission: Submission | undefined;
        let preparing = true;
        let uses = 0;
        try {
          commands.protect((material) => {
            requireFieldPlan(++uses === 1 && preparing);
            const now = requireLive();
            requireFieldPlan(now >= consume.verifiedAt);
            protectedSubmission = prepareStandardSigningSubmission({
              ...material,
              lease: preview.lease,
              display: presentation.display,
              confirmation: Object.freeze({
                command: "confirm-signature",
                accepted: true,
                operationId: selector.operationId,
                sessionId: scope.sessionId,
                consentReceiptId: consent.receiptId,
                draftVersion: preview.display.draftVersion,
                presentation: presentation.ready,
              }),
              current() {
                requireLive();
                return live;
              },
              signal: request.signal,
            });
          });
        } finally {
          preparing = false;
        }
        requireFieldPlan(uses === 1 && protectedSubmission?.success);
        const capturedDeadline = deadline;
        const display = Object.freeze({
          reference: randomUUID(),
          operationId: selector.operationId,
          requestId: selector.requestId,
          confirmationOperationId: token.operationId,
          draftVersion: verdict.draftVersion,
          sessionId: scope.sessionId,
          assignmentId: consent.assignmentId,
          reviewRevisionId: consent.reviewRevisionId,
          reviewCommitment: consent.reviewCommitment,
          expiresAt: capturedDeadline,
          journal: checked.journal,
          slots: checked.slots.map(({ pageDigests, ...slot }, index) => ({
            ...slot,
            accessReleaseId: access[index].release.releaseId,
            pageCount: pageDigests.length,
          })),
        });
        return {
          context,
          prepared: protectedSubmission,
          consume,
          display,
          deadline: capturedDeadline,
          requireBoundDeadline() {
            requireLive();
            requireFieldPlan(deadline === capturedDeadline);
          },
        };
      },
      state.committed,
    );

    requireLive();
    await sendFieldPlanReply(
      { signed: true },
      { expiresAt: deadline, requireLive, delivered: () => undefined },
      request,
      (response, writerGuard) => {
        requireLive();
        writing = true;
        return write(
          response,
          Object.freeze({
            signal: writerGuard.signal,
            requireLive() {
              requireLive();
              return writerGuard.requireLive();
            },
          }),
        ).then(() => {
          requireLive();
        });
      },
    );
  } catch {
    // Only the qualified recovery read may resolve an uncertain commit.
  } finally {
    claimed.discard();
    bridge?.close();
    watch?.dispose();
    ingress.dispose();
    if (bridge) preview.retire("cancel");
  }
  if (!writing) return unavailable();
}
