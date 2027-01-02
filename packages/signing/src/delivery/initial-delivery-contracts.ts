// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  scheduledIdentity,
  transaction as codeTransaction,
  type ScheduledTarget,
} from "../guest-redemption/contracts.ts";
import type { OriginalDelivery } from "./initial-delivery-custody.ts";
import {
  invitationId as id,
  invitationTime as time,
  physicalTransaction,
  type SubscribeInvitationCancellation,
} from "./invitation-contracts.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const mailBinding = z.strictObject({
  kind: z.enum(["invitation", "code"]),
  scope: z.strictObject({
    companyId: id,
    envelopeId: id,
    reviewRevisionId: id,
    assignmentId: id,
    purpose: z.enum(["sign", "view"]),
    attemptId: z.null(),
  }),
  operationId: id,
  issuanceCommandId: id,
  issuanceId: id,
  assignedFlowId: id.nullable(),
  claimId: id,
  dispatchId: id,
  workerId: id,
  audience: id,
  servicePrincipalId: id,
  custodyOwnerId: id,
  invocationId: id,
  credentialId: id,
  claimFence: z.int().positive(),
  generation: z.literal(1),
  recipientVersionId: id,
});

export const mailChannel = z.strictObject({
  audience: id,
  invocationId: id,
  recipientVersionId: id,
});

export const committedMarker = z.strictObject({
  binding: mailBinding,
  command: z.enum(["T147", "T174"]),
  markedAt: time,
  sendBy: time,
});

const issuer = z.union([physicalTransaction, codeTransaction]);
const eligibility = z.strictObject({
  role: z.enum(["signer", "viewer"]),
  mode: z.enum(["standard", "sealed"]),
  deploymentVersionId: id,
  decisionOperationId: id,
  membershipId: id,
  membershipVersion: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/),
  recipientPrincipalId: id,
  recipientVersionId: id,
  reviewCommitment: digest,
  sources: digest,
  release: digest,
  stage: digest,
  mailbox: digest,
  consentRevisionId: id.nullable(),
  roster: digest.nullable(),
});

const codeParent = eligibility.pick({
  role: true,
  mode: true,
  decisionOperationId: true,
  membershipId: true,
  membershipVersion: true,
  recipientPrincipalId: true,
  recipientVersionId: true,
  reviewCommitment: true,
  mailbox: true,
  consentRevisionId: true,
});

export const originalCode = z.strictObject({
  target: scheduledIdentity,
  parent: codeParent,
});

export const currentCodeParent = z.object(codeParent.shape);

const issuance = z.strictObject({
  binding: mailBinding,
  keyVersion: z.int().positive(),
  issuedAt: time,
  expiresAt: time,
  leaseEndsAt: time,
});

export const lockedEligibility = z.strictObject({
  transaction: physicalTransaction,
  issuanceTransaction: issuer,
  issuance,
  assignedFlowId: id.nullable(),
  eligibility,
  sendBy: time,
  custodyExpiresAt: time,
  checkedAt: time,
  endsAt: time,
  uncertaintyMs: z.int().nonnegative().max(30_000),
});

export const markerRead = z.strictObject({
  current: lockedEligibility,
  marker: committedMarker,
  originalTransaction: physicalTransaction,
});

export const openedAuthority = z.strictObject({
  version: id,
  reviewedRecipient: z.string().max(254),
  recipientVersionId: id,
  mailboxBinding: digest,
  rosterBinding: digest.nullable(),
});

export const observation = z.strictObject({
  binding: mailBinding,
  command: z.enum(["T148", "T175"]),
  commandId: id,
  observerId: id,
  status: z.enum(["accepted", "unknown", "failed"]),
  evidenceId: id,
  receiptId: id.nullable(),
  reviewCommitment: digest,
});
const journal = z.strictObject({
  companyId: id,
  envelopeId: id,
  assignmentId: id,
  dispatchId: id,
  kind: z.enum(["invitation", "code"]),
  type: z.enum(["delivery_accepted", "delivery_unknown", "delivery_failed"]),
  sequence: z.int().positive(),
  digest,
  recordedAt: time,
  evidenceId: id,
  reviewCommitment: digest,
});
export const recordedObservation = z.strictObject({
  observation,
  journal,
  transaction: physicalTransaction,
});
export const foundObservation = recordedObservation.extend({
  lookupTransaction: physicalTransaction,
});

export type CodeOrigin = z.infer<typeof originalCode>;
export type MailBinding = z.infer<typeof mailBinding>;
export type LiveEligibility = z.infer<typeof lockedEligibility>;
export type Marker = z.infer<typeof committedMarker>;
export type Observation = z.infer<typeof observation>;
export type RecordedObservation = z.infer<typeof recordedObservation>;

type Accepted = Readonly<{
  status: "accepted";
  binding: Readonly<MailBinding>;
}>;
type Unknown = Readonly<{
  status: "unknown";
  binding: Readonly<MailBinding>;
  takeLateAcceptance(
    confirmation: Promise<unknown>,
  ): Promise<Accepted | undefined>;
}>;
type Denied = Readonly<{ status: "denied" }>;
export type TransportResult = Accepted | Unknown | Denied;
type UnknownEvidence = Omit<Unknown, "takeLateAcceptance">;
export type TransportEvidence = Accepted | UnknownEvidence | Denied;

type Authority = {
  version: string;
  reviewedRecipient: string;
  binding: MailBinding;
  checkedAt: number;
  endsAt: number;
  uncertaintyMs: number;
};
type MaterialObservation = { binding: MailBinding; expiresAt: number };
type HeldSlot = { observation: MaterialObservation; slot: object };
type Material = { observation: MaterialObservation; bytes: Buffer };
type Issued = LiveEligibility["issuance"];

export type MailHandoff = Readonly<{
  binding: MailBinding;
  slot: object;
  deploymentVersionId: string;
  authenticate: (channel: unknown, signal: AbortSignal) => Promise<unknown>;
  readCommittedDispatch: (signal: AbortSignal) => Promise<Marker>;
  readCurrentIssuance: (signal: AbortSignal) => Promise<Issued>;
  readCurrentAuthority: (signal: AbortSignal) => Promise<Authority>;
  readCurrentCustody: () => HeldSlot | undefined;
  takeMaterial: (slot: object) => Material | undefined;
  discardMaterial: (slot: object) => void;
  verifyUnknownCommit: (confirmation: unknown) => Promise<unknown>;
}>;

type LockedMarker = {
  lock(): Promise<unknown>;
  write(
    marker: Readonly<{
      binding: MailBinding;
      command: Marker["command"];
      sendBy: number;
    }>,
    beforeWrite: () => void,
  ): Promise<unknown>;
};

export type InitialDeliveryAdapters = Readonly<{
  // Authenticate the opaque channel and pin the T98 invocation and mailbox.
  authenticate: (
    channel: unknown,
    original: OriginalDelivery,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<unknown>;
  // Resolve the exact immutable T161-to-T124 parent independently of the
  // authenticated channel and the T174 marker. Return after closing the read.
  readCodeOrigin: (
    target: ScheduledTarget,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<unknown>;
  // Each transaction is T88 authenticated, T87 redacted and T113 qualified.
  // Hold the exact T98 current-state locks across the callback and commit gate.
  mark: (
    binding: MailBinding,
    use: (locked: LockedMarker) => Promise<void>,
    beforeCommit: () => void,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<"committed" | "rolled-back" | "unknown">;
  // Independently resolve the prior commit, current issuance and renewed live
  // eligibility on a new qualified primary connection. Close before returning.
  findMarker: (
    marker: Marker,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<unknown>;
  // Open only the exact protected T15 mailbox from the checked live binding.
  openMailbox: (
    current: LiveEligibility,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<unknown>;
  invalidation: (binding: MailBinding) => AbortSignal;
  databaseTimeUpperBound: () => number;
  authenticateHandoff: (
    channel: unknown,
    binding: MailBinding,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<unknown>;
  // The worker owns the configured T281 receiver and its qualified transport.
  handoff: (
    channel: unknown,
    expected: MailHandoff,
    onCancel: SubscribeInvitationCancellation,
  ) => Promise<TransportResult>;
  // Attest the bounded result for this marker in protected storage.
  attest: (
    marker: Marker,
    status: Observation["status"],
    evidence: TransportEvidence | undefined,
  ) => Promise<{ observerId: string; evidenceId: string }>;
  // Invoke T148 or T175 once and close the physical transaction. A tentative
  // record can survive a lost acknowledgement for independent historical lookup.
  record: (
    observation: Observation,
    retain: (tentative: unknown) => void,
  ) => Promise<void>;
  // Match a committed historical observation on a new physical transaction.
  // For provider success this read must additionally enforce current T115 access.
  findObservation: (
    observation: Observation,
    forProvider: boolean,
  ) => Promise<unknown>;
}>;
