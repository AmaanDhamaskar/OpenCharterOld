// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

export const invitationId = z
  .string()
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const invitationTime = z.int().nonnegative();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const mode = z.enum(["standard", "sealed"]);
const purpose = z.enum(["sign", "view"]);
const role = z.enum(["signer", "viewer"]);

const operationBinding = z.strictObject({
  companyId: invitationId,
  operationId: invitationId,
});

export const invitationOperation = operationBinding.extend({
  claimCommandId: invitationId,
  closureCommandId: invitationId,
  workerInstanceId: invitationId,
  workloadPrincipalId: invitationId,
  deploymentVersionId: invitationId,
  expiresAtUs: invitationTime,
});

const reviewedScope = z.strictObject({
  companyId: invitationId,
  envelopeId: invitationId,
  reviewRevisionId: invitationId,
  reviewRevisionNumber: z.int().positive(),
  mode,
});

const intent = reviewedScope.extend({
  operationId: invitationId,
  decisionOperationId: invitationId,
  authorizingAction: z.enum(["approve_send", "approve_share"]),
  authorizingMembershipId: invitationId,
  invitationSetVersion: z.literal(1),
  assignmentId: invitationId,
  recipientPrincipalId: invitationId,
  deliveryVersionId: invitationId,
  role,
  purpose,
  generation: z.literal(1),
  attemptId: z.null(),
  attemptAuthorizationId: z.null(),
  predecessorId: z.null(),
  consentRevisionId: invitationId.nullable(),
});

const decision = reviewedScope.extend({
  operationId: invitationId,
  action: z.enum(["approve_send", "approve_share"]),
  invitationSetVersion: z.literal(1),
  membershipId: invitationId,
  administratorId: invitationId,
  purpose,
  membershipVersion: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/),
  reviewCommitment: digest,
  evidenceId: invitationId,
  eventSequence: z.int().positive(),
  eventDigest: digest,
});

export const checkedEligibility = z.strictObject({
  operation: invitationOperation,
  intent,
  decision,
  liveAssignment: reviewedScope.extend({
    assignmentId: invitationId,
    recipientPrincipalId: invitationId,
    deliveryVersionId: invitationId,
    role,
    purpose,
  }),
  checkedAtUs: invitationTime,
  eligibleUntilUs: invitationTime,
  credentialUntilUs: invitationTime,
  keyVersion: z.int().positive(),
  recomputedReviewCommitment: digest,
  sourceBinding: digest,
  documentGrantBinding: digest,
  stageBinding: digest,
  mailbox: z.strictObject({
    deliveryVersionId: invitationId,
    binding: digest,
    directorBinding: digest.nullable(),
  }),
});

export const physicalTransaction = z.strictObject({
  connectionId: invitationId,
  transactionId: invitationId,
});

const claimBinding = operationBinding.extend({
  claimCommandId: invitationId,
  workerInstanceId: invitationId,
  fence: z.int().positive(),
});

export const claimReceipt = claimBinding.extend({
  claimedAtUs: invitationTime,
  leaseExpiresAtUs: invitationTime,
});

const closureBinding = claimBinding.extend({
  closureCommandId: invitationId,
  issuanceId: invitationId,
});

export const checkedClaim = z.strictObject({
  transaction: physicalTransaction,
  eligibility: checkedEligibility,
  nextFence: z.int().positive(),
});

export const checkedIssuance = z.strictObject({
  transaction: physicalTransaction,
  eligibility: checkedEligibility,
  latestClaim: claimReceipt,
});

export const committedClaim = z.strictObject({
  transaction: physicalTransaction,
  receipt: claimReceipt,
});

export const issuanceReceipt = z.strictObject({
  credential: operationBinding.extend({
    closureCommandId: invitationId,
    issuanceId: invitationId,
    envelopeId: invitationId,
    reviewRevisionId: invitationId,
    assignmentId: invitationId,
    purpose,
    mode,
    role,
    keyVersion: z.int().positive(),
    expiresAtUs: invitationTime,
    verifierMatched: z.literal(true),
  }),
  closure: closureBinding.extend({
    outcome: z.literal("issued"),
    issuedAtUs: invitationTime,
    dispatchDeadlineUs: invitationTime,
  }),
  custody: closureBinding.extend({
    ownerId: invitationId,
    leaseExpiresAtUs: invitationTime,
    dispatchDeadlineUs: invitationTime,
  }),
  audit: closureBinding.extend({
    auditId: invitationId,
    ownerId: invitationId,
    decisionOperationId: invitationId,
  }),
});

export const committedIssuance = z.strictObject({
  transaction: physicalTransaction,
  receipt: issuanceReceipt,
});

export const dispatchBinding = closureBinding.extend({
  ownerId: invitationId,
  deploymentVersionId: invitationId,
  workloadPrincipalId: invitationId,
  envelopeId: invitationId,
  reviewRevisionId: invitationId,
  assignmentId: invitationId,
  purpose,
  mode,
  role,
  recipientPrincipalId: invitationId,
  deliveryVersionId: invitationId,
  generation: z.literal(1),
  expiresAtUs: invitationTime,
  leaseExpiresAtUs: invitationTime,
  dispatchDeadlineUs: invitationTime,
});

export const checkedDispatch = z.strictObject({
  binding: dispatchBinding,
  dispatchId: invitationId,
  checkedAtUs: invitationTime,
});

export type InvitationOperation = Readonly<z.infer<typeof invitationOperation>>;
export type Eligibility = z.infer<typeof checkedEligibility>;
export type ClaimReceipt = z.infer<typeof claimReceipt>;
export type PhysicalTransaction = z.infer<typeof physicalTransaction>;
export type IssuanceReceipt = z.infer<typeof issuanceReceipt>;
export type DispatchBinding = Readonly<z.infer<typeof dispatchBinding>>;

export type ClaimCommand = Readonly<z.infer<typeof claimBinding>>;

export type IssuanceCommand = Readonly<
  ClaimCommand & {
    closureCommandId: string;
    envelopeId: string;
    reviewRevisionId: string;
    assignmentId: string;
    purpose: z.infer<typeof purpose>;
    mode: z.infer<typeof mode>;
    role: z.infer<typeof role>;
    keyVersion: number;
    expiresAtUs: number;
    dispatchDeadlineUs: number;
    verifier: string;
  }
>;

/** The private implementation owns the physical transaction and calls both gates at submission. */
type LockedTransaction<Command> = {
  lock(): Promise<unknown>;
  write(command: Command, requireLive: () => void): Promise<unknown>;
};

/** Register one cancellation notification and return its unsubscribe function. */
export type SubscribeInvitationCancellation = (
  listener: () => void | Promise<void>,
) => () => void;

export type RunTransaction<Command> = (
  operation: InvitationOperation,
  execute: (transaction: LockedTransaction<Command>) => Promise<void>,
  beforeCommit: () => void,
  onCancel: SubscribeInvitationCancellation,
) => Promise<unknown>;

export type InvitationAdapters = {
  authenticate(
    reference: unknown,
    onCancel: SubscribeInvitationCancellation,
  ): Promise<unknown>;
  claim: RunTransaction<ClaimCommand>;
  // Owner metadata is for T98 evidence, separate from the T142 command.
  issue(
    ownerId: string,
    ...transaction: Parameters<RunTransaction<IssuanceCommand>>
  ): Promise<unknown>;
  clock(): unknown;
  confirmDispatch(
    reference: unknown,
    expected: DispatchBinding,
    onCancel: SubscribeInvitationCancellation,
  ): Promise<unknown>;
  acceptDispatch(
    dispatchId: string,
    binding: DispatchBinding,
    credential: string,
  ): undefined;
};
