// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  flowId,
  time,
  uuid,
} from "../guest-browser/contracts.ts";
import {
  binding,
  challenge,
  codeEntry,
  digest,
  family,
  generation,
} from "../guest-proofs/contracts.ts";
import {
  active,
  durable,
  type Session,
} from "../guest-proofs/verified-contracts.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import { receiptTarget } from "./contracts.ts";
import type { RecoverReceipt } from "./receipt-recovery.ts";

const keyVersion = z.int().positive();
const loginRole = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/);
const outcome = z.enum(["session_created", "metered_denial"]);

export const configuration = closed({
  companyId: uuid,
  origin: canonicalOrigin,
  proofKeyGeneration: generation,
  credentialKeyVersion: keyVersion,
  loginRole,
});

const initialScope = closed({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  assignmentId: uuid,
  purpose: z.enum(["sign", "view"]),
  attemptId: z.null(),
});

const current = closed({
  context: codeEntry,
  verify: digest,
  resend: digest,
  continue: digest,
  logout: digest,
});

export const pending = closed({
  binding,
  current,
  // These coordinates come from the live authority and credential rows, not the
  // saved proof bundle. The invitation ID is the committed issuance reference.
  live: closed({
    scope: initialScope,
    family,
    authorityExpiresAt: time,
    sessionExpiresAt: time,
    invitationState: z.literal("redeemed"),
    challengeState: z.literal("pending"),
    challenge,
    credentialKeyVersion: keyVersion,
    proofKeyGeneration: generation,
    challengeFailures: z.int().min(0).max(5),
    assignmentFailures: z.int().min(0).max(10),
    verificationAllowed: z.boolean(),
  }),
});

const selector = {
  companyId: uuid,
  origin: canonicalOrigin,
  flowId,
  challengeId: uuid,
};

const claim = closed({
  ...selector,
  operationId: flowId,
  generation,
  expiresAt: time,
});

export const admission = closed({
  claim,
  status: z.literal("committed"),
  retainedSource: z.literal("retired"),
});

export const prepared = closed({
  claim,
  transaction,
  continuationId: flowId,
  checkedAt: time,
  finishBefore: time,
  pending,
  code: closed({
    companyId: uuid,
    invitationId: uuid,
    challengeId: uuid,
    credentialKeyVersion: keyVersion,
    verifier: digest,
  }),
});

const receipt = closed({ target: receiptTarget, outcome });

export const finished = closed({
  transaction,
  continuationId: flowId,
  receipt,
});

export const commit = closed({
  source: z.literal("original"),
  claim,
  transaction,
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

export const uncertainCommit = closed({ status: z.literal("commit_unknown") });

export const committed = z.union([
  closed({
    outcome: z.literal("session_created"),
    claim,
    transaction,
    receipt,
    state: active,
    durable,
  }),
  closed({
    outcome: z.literal("metered_denial"),
    claim,
    transaction,
    receipt,
    state: pending,
  }),
]);

export type Configuration = z.output<typeof configuration>;
export type Pending = z.output<typeof pending>;
export type Claim = Readonly<z.output<typeof claim>>;
export type Transaction = Readonly<z.output<typeof transaction>>;

export type Guard = Readonly<{
  requireLive: () => number;
  signal: AbortSignal;
}>;

export type Finish = Readonly<{
  continuationId: string;
  transaction: Transaction;
  result:
    | {
        verdict: "equal";
        session: Session;
        durable: z.output<typeof durable>;
      }
    | {
        verdict: "unequal";
        // Install this candidate only if fresh T42 eligibility remains after
        // recording the exact failure in the same transaction.
        rotation: z.output<typeof current> | null;
      };
}>;

export type LockedCommands = Readonly<{
  prepare: () => Promise<unknown>;
  finish: (input: Finish, beforeSubmit: () => void) => Promise<unknown>;
}>;

/** Private, closed adapter. It never receives the code or browser secrets. */
export type VerificationAdapter = Readonly<{
  readPending: (
    input: Readonly<
      Pick<Claim, "companyId" | "origin" | "flowId" | "challengeId">
    >,
    signal: AbortSignal,
  ) => Promise<unknown>;
  admit: (claim: Claim, guard: Guard) => Promise<unknown>;
  // Set commit_unknown only after possible COMMIT dispatch. Settle after
  // closing the dedicated physical connection, including on uncertainty.
  runLocked: (
    claim: Claim,
    use: (physical: unknown, commands: LockedCommands) => Promise<void>,
    guard: Guard & Readonly<{ beforeCommit: () => void }>,
  ) => Promise<unknown>;
  recoverReceipt?: RecoverReceipt;
  observeCommitted: (
    claim: Claim,
    physical: Transaction,
    signal: AbortSignal,
  ) => Promise<unknown>;
}>;
