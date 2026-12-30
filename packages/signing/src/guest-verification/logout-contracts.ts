// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  flowId,
  time,
  uuid,
} from "../guest-browser/contracts.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import { generation, readProof } from "../guest-proofs/contracts.ts";
import {
  active,
  durable,
  sessionRequest,
} from "../guest-proofs/verified-contracts.ts";
import { transaction } from "../guest-redemption/contracts.ts";

const command = z.literal("session-logout");
const loginRole = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/);
const selectorConfiguration = {
  companyId: uuid,
  origin: canonicalOrigin,
  proofKeyGeneration: generation,
  credentialKeyVersion: z.int().positive(),
  servicePrincipalId: uuid,
  purpose: z.enum(["sign", "view"]),
  authorityExpiresAt: time,
};

export const logoutConfiguration = closed({
  ...selectorConfiguration,
  loginRole,
  executionRole: loginRole,
});

export const logoutHandoff = closed({
  command,
  request: sessionRequest,
}).refine(
  ({ request }) =>
    readGuestSessionId(request.cookie) !== undefined &&
    readProof(request.tab, "gt1") !== undefined &&
    readProof(request.proof, "gc1") !== undefined,
);

const logoutSelector = closed({
  ...selectorConfiguration,
  command,
  operationId: flowId,
  flowId,
  sessionId: uuid,
});

const proofCheck = closed({
  stage: z.literal("verified"),
  command,
  operationId: flowId,
  backendPid: z.int().positive(),
  xid: z.string().max(20),
  loginRole,
  executionRole: loginRole,
  checkedAt: time,
  projection: z.string().length(64).regex(/^[0-9a-f]+$/),
});

export const preparedLogout = closed({
  checkedAt: time,
  state: active,
  durable,
  proofCheck,
});
const revoked = { status: z.literal("revoked") };
export const finishedLogout = closed(revoked);

const commitEvidence = {
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
};

export const logoutCommit = closed({
  selector: logoutSelector,
  transaction,
  ...commitEvidence,
});

const resultTarget = closed({
  command,
  operationId: flowId,
  companyId: uuid,
  sessionId: uuid,
  challengeId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  assignmentId: uuid,
  purpose: selectorConfiguration.purpose,
});

const exchangeOperation = {
  requestId: flowId,
  origin: canonicalOrigin,
  flowId,
  target: resultTarget,
  transaction,
};

export const logoutPin = closed({ ...exchangeOperation, expiresAt: time });
export const logoutReply = closed({ ...exchangeOperation, ...revoked });
export const logoutConfirmation = closed({
  reply: logoutReply,
  ...commitEvidence,
});

export type LogoutOperation = Pick<
  z.output<typeof logoutReply>,
  "target" | "transaction"
>;

export type LogoutConfiguration = z.output<typeof logoutConfiguration>;
type LogoutHandoff = Readonly<z.output<typeof logoutHandoff>>;
type Selector = Readonly<z.output<typeof logoutSelector>>;
type Verdict = Readonly<z.output<typeof proofCheck> & { verified: true }>;
export type LogoutCommands = Readonly<{
  prepare: () => Promise<unknown>;
  finish: (verdict: Verdict, beforeSubmit: () => void) => Promise<unknown>;
}>;

/** Own one qualified Read Committed transaction and pass only the closed T207 inputs. */
export type LogoutAdapter = Readonly<{
  runLocked: (
    selector: Selector,
    use: (physical: unknown, commands: LogoutCommands) => Promise<void>,
    guard: Readonly<{
      signal: AbortSignal;
      requireLive: () => number;
      beforeCommit: () => void;
    }>,
  ) => Promise<unknown>;
}>;

export type LogoutWorker = (
  dispatch: LogoutHandoff & Readonly<{ requestId: string }>,
  exchange: Readonly<{
    pin: (input: unknown) => void;
    confirm: (input: unknown) => void;
    requireLive: (earlierDeadline?: number) => number;
    signal: AbortSignal;
  }>,
) => Promise<unknown>;
