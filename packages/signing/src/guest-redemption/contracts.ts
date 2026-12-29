// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  flowId,
  time,
  uuid,
} from "../guest-browser/contracts.ts";
import { readPendingBody } from "../guest-browser/pending-command.ts";
import type { GuestCredentialScope } from "../guest-credentials.ts";
import type { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  binding,
  digest,
  readCookie,
  readProof,
} from "../guest-proofs/contracts.ts";

export const custodyWindow = 30_000;

const versions = {
  invitationKeyVersion: z.int().positive(),
  proofKeyGeneration: z.int().min(1).max(0xffff_ffff),
};

export const configuration = closed({
  companyId: uuid,
  origin: canonicalOrigin,
  ...versions,
  servicePrincipalId: uuid,
  workerInstanceId: uuid,
});

export const workerState = closed({
  ...versions,
  now: time,
  authorityExpiresAt: time,
});

export const redeemHandoff = closed({
  command: z.literal("redeem"),
  invitation: z.string().max(329),
  request: closed({
    origin: canonicalOrigin,
    flowId,
    challengeId: z.null(),
    cookie: z.string().length(84),
    tab: z.string().length(47),
    proof: z.string().length(47),
  }),
}).refine(({ invitation, request }) => {
  const { flowId, cookie, tab, proof } = request;
  return (
    readCookie(cookie)?.id === flowId &&
    readProof(tab, "gt1") !== undefined &&
    readProof(proof, "gc1") !== undefined &&
    readPendingBody("redeem", JSON.stringify({ flowId, invitation })) !==
      undefined
  );
});

export const pendingStart = closed({
  binding,
  current: closed({
    context: closed({
      stage: z.literal("redeem"),
      flowId,
      generation: z.literal(1),
      issuedAt: time,
      expiresAt: time,
    }),
    redeem: digest,
    continue: digest,
    logout: digest,
  }),
}).refine(({ binding, current }) => {
  const { cookieVerifier, tabVerifier } = binding;
  return (
    new Set([
      cookieVerifier,
      tabVerifier,
      current.redeem,
      current.continue,
      current.logout,
    ]).size === 5
  );
});

export const preparedFirstCode = closed({
  continuationId: flowId,
  invitationId: uuid,
  checkedAt: time,
  admissionExpiresAt: time,
  challengeExpiresAt: time,
  startedAt: time,
  expiresAt: time,
  cookieVerifier: digest,
  tabVerifier: digest,
  redeemVerifier: digest,
  continueVerifier: digest,
  logoutVerifier: digest,
});

type PendingStart = z.output<typeof pendingStart>;
type PreparedFirstCode = Readonly<z.output<typeof preparedFirstCode>>;
type InitialScope = Extract<GuestCredentialScope, { attemptId: null }>;

export type PrepareArguments = Readonly<{
  companyId: string;
  origin: string;
  family: PendingStart["binding"]["family"];
  flowId: string;
  bindingGeneration: 1;
  commandGeneration: 1;
  proofKeyGeneration: number;
  invitationKeyVersion: number;
  scope: InitialScope;
  invitationExpiresAt: number;
  invitationVerifier: string;
  operationId: string;
  issuanceCommandId: string;
  challengeId: string;
  authorityExpiresAt: number;
}>;

export const transaction = closed({
  backendPid: z.int().positive().max(0x7fff_ffff),
  xid: z
    .string()
    .regex(/^[1-9][0-9]{0,19}$/)
    .refine((value) => value.length < 20 || value <= "18446744073709551615"),
  loginRole: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-z_][a-z0-9_]*$/),
});

export const prepareReply = closed({
  transaction,
  arrivedAt: z.number().nonnegative(),
  row: preparedFirstCode,
});

const identity = closed({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  assignmentId: uuid,
  purpose: z.enum(["sign", "view"]),
  attemptId: z.null(),
  origin: canonicalOrigin,
  flowId,
  invitationId: uuid,
  operationId: flowId,
  issuanceCommandId: flowId,
  challengeId: flowId,
  servicePrincipalId: uuid,
  workerInstanceId: uuid,
  custodyOwnerId: flowId,
  invitationKeyVersion: versions.invitationKeyVersion,
  proofKeyGeneration: versions.proofKeyGeneration,
  authorityExpiresAt: time,
});

const scheduledIdentity = closed({
  identity,
  transaction,
  custodyExpiresAt: time,
});

const window = closed({
  confirmed: z.literal(true),
  checkedAt: time,
  expiresAt: time,
});

export const authorityReply = closed({
  identity,
  transaction,
  authority: window,
  stage: window,
  contact: window,
  source: window,
  release: window,
});

export const issueReply = closed({
  target: scheduledIdentity,
  command: z.literal("issue_signing_guest_first_code"),
  issuedAt: time,
  challengeExpiresAt: time,
  bundleExpiresAt: time,
});

export const finishReply = closed({
  target: scheduledIdentity,
  command: z.literal("finish_signing_guest_first_code"),
});

export const commitReply = closed({
  target: scheduledIdentity,
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

const commandProof = z
  .string()
  .length(47)
  .refine((value) => readProof(value, "gc1") !== undefined);

const tab = closed({
  flowId,
  challengeId: flowId,
  commands: closed({
    verify: commandProof,
    resend: commandProof,
    continue: commandProof,
    logout: commandProof,
  }),
}).refine(({ commands }) => new Set(Object.values(commands)).size === 4);

export const codeEntryReply = closed({ expiresAt: time, tab });

type Target = Readonly<{
  identity: Readonly<z.output<typeof identity>>;
  transaction: Readonly<z.output<typeof transaction>>;
}>;

export type ScheduledTarget = Readonly<Target & { custodyExpiresAt: number }>;

type CodeEntry = ReturnType<
  ReturnType<typeof loadGuestProofs>["issueCodeEntry"]
>;

export type FirstCodeCommands = Readonly<{
  prepare: (args: PrepareArguments, signal: AbortSignal) => Promise<unknown>;
  checkAuthority: (target: Target, signal: AbortSignal) => Promise<unknown>;
  issue: (
    target: ScheduledTarget,
    request: Readonly<{
      continuationId: string;
      workerConfirmed: true;
      challengeVerifier: string;
    }>,
    requireLive: () => void,
    signal: AbortSignal,
  ) => Promise<unknown>;
  finish: (
    target: ScheduledTarget,
    request: Readonly<{
      continuationId: string;
      durable: CodeEntry["durable"];
    }>,
    requireLive: () => void,
    signal: AbortSignal,
  ) => Promise<unknown>;
}>;

export type CommitAuthorization = Readonly<{
  target: ScheduledTarget;
  requireLive: () => void;
}>;

export type RedemptionAdapter = Readonly<{
  readState: () => z.output<typeof workerState>;
  readStart: (
    selector: Readonly<{ companyId: string; flowId: string }>,
    signal: AbortSignal,
  ) => Promise<PendingStart | undefined>;
  // Own and close one qualified physical transaction and attest its result.
  runFirstCodeTransaction: (
    use: (commands: FirstCodeCommands) => Promise<CommitAuthorization>,
    signal: AbortSignal,
  ) => Promise<unknown>;
}>;

export type CodeEntryReply = z.output<typeof codeEntryReply>;
export type RedeemHandoff = z.output<typeof redeemHandoff>;

export async function observeAbort<Value>(
  work: Promise<Value>,
  signal: AbortSignal,
) {
  let cancel: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error("Guest redemption unavailable."));
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
  try {
    return await Promise.race([work, interrupted]);
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}
