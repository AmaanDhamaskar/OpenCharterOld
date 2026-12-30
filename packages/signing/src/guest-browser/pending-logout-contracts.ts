// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  binding,
  codeEntry,
  digest,
  generation,
  live,
  readCookie,
  readProof,
  request,
  retained,
} from "../guest-proofs/contracts.ts";
import { pendingStart, transaction } from "../guest-redemption/contracts.ts";
import {
  canonicalOrigin,
  closed,
  flowId,
  landingFamily,
  time,
  uuid,
} from "./contracts.ts";

const command = z.literal("logout");
const role = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/);
const purpose = z.enum(["sign", "view"]);
const credentialKeyVersion = z.int().positive();

export const pendingLogoutHandoff = closed({ command, request }).refine(
  ({ request }) =>
    readCookie(request.cookie)?.id === request.flowId &&
    readProof(request.tab, "gt1") !== undefined &&
    readProof(request.proof, "gc1") !== undefined,
);

const hintSelector = {
  companyId: uuid,
  origin: canonicalOrigin,
  flowId,
  proofKeyGeneration: generation,
};

const selection = {
  ...hintSelector,
  command,
  operationId: flowId,
  servicePrincipalId: uuid,
  authorityExpiresAt: time,
};

const stage = z.union([
  closed({ stage: z.literal("redeem"), challengeId: z.null() }),
  closed({ stage: z.literal("code"), challengeId: uuid }),
]);

const selector = z.union([
  closed({
    ...selection,
    stage: z.literal("redeem"),
    family: landingFamily,
    challengeId: z.null(),
  }),
  closed({
    ...selection,
    stage: z.literal("code"),
    purpose,
    challengeId: uuid,
    credentialKeyVersion,
    sequence: z.null(),
  }),
]);

const correlation = closed({
  operationId: uuid,
  issuanceCommandId: uuid,
  credentialKeyVersion,
});

export const codeLogoutEntry = closed({
  binding,
  current: closed({
    context: codeEntry,
    verify: digest,
    resend: digest,
    continue: digest,
    logout: digest,
  }),
  retained: retained.nullable(),
  correlation,
});

const clock = { checkedAt: time, eligibleUntil: time };
const proofCheck = {
  ...clock,
  command,
  operationId: flowId,
  transactionId: z.string().min(1).max(20),
  backend: z.int().positive().max(0x7fff_ffff),
  login: role,
  role,
};

export const preparedStartLogout = closed({
  ...clock,
  entry: pendingStart,
  proofCheck: closed({
    ...proofCheck,
    stage: z.literal("redeem"),
    sourceOrChallengeId: z.null(),
    projection: z.string().regex(/^[0-9a-f]{64}$/),
  }),
});

export const preparedCodeLogout = closed({
  ...clock,
  entry: codeLogoutEntry,
  live,
  proofCheck: closed({
    ...proofCheck,
    ...hintSelector,
    sourceOrChallengeId: uuid,
    sequence: z.null(),
    purpose,
    credentialKeyVersion,
    servicePrincipalId: uuid,
    authorityExpiresAt: time,
    generation: generation.min(2),
    live,
    correlation,
  }),
});

const commitEvidence = {
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
};

export const pendingLogoutCommit = closed({
  selector,
  transaction,
  ...commitEvidence,
});

const exchangeOperation = {
  requestId: flowId,
  origin: canonicalOrigin,
  flowId,
  selection: stage,
  operationId: flowId,
  companyId: uuid,
  transaction,
};
export const pendingLogoutPin = closed({
  ...exchangeOperation,
  expiresAt: time,
});
export const pendingLogoutReply = closed({
  ...exchangeOperation,
  status: z.literal("revoked"),
});
export const pendingLogoutConfirmation = closed({
  reply: pendingLogoutReply,
  ...commitEvidence,
});

export type PendingLogoutSelector = Readonly<z.output<typeof selector>>;
type HintSelector = Pick<PendingLogoutSelector, keyof typeof hintSelector>;
type Hint = z.output<typeof pendingStart> | z.output<typeof codeLogoutEntry>;
type ProofCheck =
  | z.output<typeof preparedStartLogout>["proofCheck"]
  | z.output<typeof preparedCodeLogout>["proofCheck"];
type Verdict = Readonly<ProofCheck & { verified: true }>;
type Commands = Readonly<{
  prepare: (hint: Hint) => Promise<unknown>;
  finish: (verdict: Verdict, beforeSubmit: () => void) => Promise<unknown>;
}>;

/**
 * Use the fixed SQL pair for the selected stage on one qualified connection.
 * Supply a null durable payload for code logout. Always close the connection.
 */
export type PendingLogoutAdapter = Readonly<{
  readStart: (selector: HintSelector, signal: AbortSignal) => Promise<unknown>;
  readCode: (selector: HintSelector, signal: AbortSignal) => Promise<unknown>;
  runLocked: (
    selector: PendingLogoutSelector,
    use: (physical: unknown, commands: Commands) => Promise<void>,
    guard: Readonly<{
      signal: AbortSignal;
      requireLive: () => number;
      beforeCommit: () => void;
    }>,
  ) => Promise<unknown>;
}>;

export type PendingLogoutWorker = (
  dispatch: Readonly<
    z.output<typeof pendingLogoutHandoff> & { requestId: string }
  >,
  exchange: Readonly<{
    pin: (input: unknown) => void;
    confirm: (input: unknown) => void;
    requireLive: (earlierDeadline?: number) => number;
    signal: AbortSignal;
  }>,
) => Promise<unknown>;
