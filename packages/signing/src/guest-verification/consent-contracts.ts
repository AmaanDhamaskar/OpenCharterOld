// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { closed, flowId, time, uuid } from "../guest-browser/contracts.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import { reviewInstantSchema } from "../review-commitment-projections.ts";
import {
  committedNoticeAudit,
  guestServiceRoles,
  guestServiceSettings,
  hexDigest,
  positive,
  lockedGuestSession,
  noticeProofReceipt,
  noticeReviewInputs,
  reviewedDocuments,
  reviewedNoticeScope,
  scopedJournal,
} from "./notice-contracts.ts";

export const consentConfiguration = closed({
  ...guestServiceSettings,
  ...guestServiceRoles,
});

const acceptance = {
  command: z.literal("consent"),
  version: z.literal(1),
  accepted: z.literal(true),
};
const selector = closed({
  ...guestServiceSettings,
  flowId,
  sessionId: uuid,
  operationId: flowId,
  requestExpiresAt: time,
  selection: closed(acceptance),
});
const scope = closed({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  assignmentId: uuid,
  purpose: z.literal("sign"),
  attemptId: z.null(),
});
const proofCheck = closed({
  stage: z.literal("verified"),
  command: acceptance.command,
  operationId: flowId,
  companyId: uuid,
  flowId,
  sessionId: uuid,
  principal: uuid,
  backendPid: positive,
  xid: z.string().max(20),
  loginRole: guestServiceRoles.loginRole,
  executionRole: guestServiceRoles.executionRole,
  workloadExpiresAt: time,
  requestExpiresAt: time,
  checkedAt: reviewInstantSchema,
  projection: hexDigest,
});

export const preparedConsent = closed({
  locked: lockedGuestSession,
  access: closed({
    scope,
    expiresAt: reviewInstantSchema,
    checkedAt: reviewInstantSchema,
  }),
  receipt: noticeProofReceipt,
  review: reviewedNoticeScope,
  journal: scopedJournal,
  selection: closed({ ...acceptance, documents: reviewedDocuments }),
  signer: closed({
    assignmentId: uuid,
    signerPrincipalId: uuid,
    contactVersionId: uuid,
    verificationOperationId: flowId,
  }),
  proofCheck,
});

export const consentAuthorization = closed({
  review: noticeReviewInputs,
  disclosure: committedNoticeAudit,
});

export const finishedConsent = closed({
  status: z.literal("recorded"),
  operationId: flowId,
  receiptId: flowId,
  evidenceId: flowId,
  occurredAt: z.string().length(24),
  journal: scopedJournal,
});

export const consentCommit = closed({
  selector,
  transaction,
  result: finishedConsent,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

export type ConsentConfiguration = z.output<typeof consentConfiguration>;
export type PreparedConsent = z.output<typeof preparedConsent>;
export type ConsentVerdict = Readonly<
  PreparedConsent["proofCheck"] & {
    verified: true;
    review: PreparedConsent["review"];
    journal: PreparedConsent["journal"];
    signer: PreparedConsent["signer"];
    disclosureOperationId: string;
    stageResult: "individual-signing";
    eligible: true;
    selection: PreparedConsent["selection"];
  }
>;
type Selector = Readonly<z.output<typeof selector>>;
type Live = Readonly<{ signal: AbortSignal; requireLive: () => number }>;
type ConsentCommands = Readonly<{
  prepare: () => Promise<unknown>;
  readAuthorization: (
    scope: Readonly<
      Pick<
        PreparedConsent["review"],
        "companyId" | "envelopeId" | "reviewRevisionId"
      >
    >,
  ) => Promise<unknown>;
  finish: (
    verdict: ConsentVerdict,
    beforeSubmit: () => void,
  ) => Promise<unknown>;
}>;

/**
 * Own one qualified Read Committed T113 connection and close it on every path.
 * Read the complete review, history and committed disclosure independently on
 * that connection. After finish, submit only COMMIT or ROLLBACK. Call the guards
 * immediately before the respective writes and report the original protocol
 * outcome. Cancel and retire the connection on interruption without retry.
 */
export type ConsentAdapter = Readonly<{
  runLocked: (
    selector: Selector,
    use: (connection: unknown, commands: ConsentCommands) => Promise<void>,
    guard: Live & Readonly<{ beforeCommit: () => void }>,
  ) => Promise<unknown>;
}>;
