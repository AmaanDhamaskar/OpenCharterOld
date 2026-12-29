// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  binding,
  origin as canonicalOrigin,
  challenge,
  closed,
  codeEntry,
  digest,
  flowId,
  generation,
  initial,
  live,
  readCookie,
  readProof,
  time,
  id as uuid,
} from "../guest-proofs/contracts.ts";
import { transaction, workerState } from "./contracts.ts";

const role = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/);
const xid = z
  .string()
  .regex(/^[1-9][0-9]{0,19}$/)
  .refine((value) => value.length < 20 || value <= "18446744073709551615");
const keyVersion = z.int().positive();
const purpose = z.enum(["sign", "view"]);

export const continuationConfiguration = closed({
  companyId: uuid,
  origin: canonicalOrigin,
  invitationKeyVersion: keyVersion,
  proofKeyGeneration: generation,
  servicePrincipalId: uuid,
  purpose,
  loginRole: role,
  effectiveRole: role,
});

export const continueHandoff = closed({
  command: z.literal("continue"),
  sequence: generation,
  request: closed({
    origin: canonicalOrigin,
    flowId,
    challengeId: z.null(),
    cookie: z.string().length(84),
    tab: z.string().length(47),
    proof: z.string().length(47),
  }),
}).refine(
  ({ request }) =>
    readCookie(request.cookie)?.id === request.flowId &&
    readProof(request.tab, "gt1") !== undefined &&
    readProof(request.proof, "gc1") !== undefined,
);

const current = closed({
  context: codeEntry,
  verify: digest,
  resend: digest,
  continue: digest,
  logout: digest,
});

const retained = closed({
  source: initial,
  verifier: digest,
  resultInvitationId: uuid,
  resultChallengeId: uuid,
  firstResultGeneration: z.literal(2),
  expiresAt: time,
});

const correlation = closed({
  operationId: uuid,
  issuanceCommandId: uuid,
  credentialKeyVersion: keyVersion,
});

export const entry = closed({ binding, current, retained, correlation });

export const issuance = closed({
  status: z.literal("committed"),
  issuanceTransactionId: xid,
  servicePrincipalId: uuid,
  binding,
  challenge,
  retained,
  correlation,
  generation: generation.min(2),
  lastContinueSequence: z.int().min(0).max(0xffff_ffff),
});

const proofCheck = closed({
  operationId: flowId,
  command: z.literal("continue"),
  sourceOrChallengeId: z.null(),
  sequence: generation,
  transactionId: xid,
  login: role,
  role,
  backend: z.int().positive().max(0x7fff_ffff),
  companyId: uuid,
  origin: canonicalOrigin,
  flowId,
  purpose,
  proofKeyGeneration: generation,
  credentialKeyVersion: keyVersion,
  servicePrincipalId: uuid,
  authorityExpiresAt: time,
  generation: generation.min(2),
  checkedAt: time,
  eligibleUntil: time,
  live,
  correlation,
});

export const prepared = closed({
  arrivedAt: z.number().nonnegative(),
  row: closed({
    entry,
    checkedAt: time,
    eligibleUntil: time,
    live,
    proofCheck,
  }),
});

export const lockedAuthority = closed({
  operationId: flowId,
  transaction,
  issuance,
  checkedAt: time,
  reviewExpiresAt: time,
  stageExpiresAt: time,
  contactExpiresAt: time,
  sourceExpiresAt: time,
  releaseExpiresAt: time,
});

const target = closed({ transaction, proofCheck });
export const finished = closed({ target, entry });
export const committed = closed({
  target,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

export type Entry = z.output<typeof entry>;
export type Issuance = z.output<typeof issuance>;
export type ContinueHandoff = z.output<typeof continueHandoff>;
type Selector = Readonly<{
  companyId: string;
  origin: string;
  flowId: string;
  proofKeyGeneration: number;
}>;
type Prepare = Readonly<
  Selector & {
    credentialKeyVersion: number;
    servicePrincipalId: string;
    purpose: "sign" | "view";
    command: "continue";
    challengeId: null;
    authorityExpiresAt: number;
    operationId: string;
    sequence: number;
    hint: Entry;
  }
>;
export type Target = Readonly<z.output<typeof target>>;

type LockedCommands = Readonly<{
  prepare: (args: Prepare, signal: AbortSignal) => Promise<unknown>;
  checkAuthority: (target: Target, signal: AbortSignal) => Promise<unknown>;
  finish: (
    args: Prepare,
    verdict: Readonly<z.output<typeof proofCheck> & { verified: true }>,
    durable: Readonly<{ current: Entry["current"] }>,
    beforeSubmit: () => void,
    signal: AbortSignal,
  ) => Promise<unknown>;
}>;

export type ContinuationAdapter = Readonly<{
  readState: () => z.output<typeof workerState>;
  readInitialEntry: (
    selector: Selector,
    signal: AbortSignal,
  ) => Promise<unknown>;
  readCommittedIssuance: (
    selector: Selector,
    signal: AbortSignal,
  ) => Promise<unknown>;
  // Close the same qualified Read Committed connection on every outcome.
  runTransition: (
    use: (
      physical: unknown,
      commands: LockedCommands,
    ) => Promise<Readonly<{ target: Target; beforeCommit: () => void }>>,
    signal: AbortSignal,
  ) => Promise<unknown>;
}>;
