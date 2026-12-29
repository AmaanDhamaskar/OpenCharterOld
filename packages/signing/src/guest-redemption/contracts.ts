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
import {
  binding,
  digest,
  readCookie,
  readProof,
} from "../guest-proofs/contracts.ts";

const versions = {
  invitationKeyVersion: z.int().positive(),
  proofKeyGeneration: z.int().min(1).max(0xffff_ffff),
};

export const configuration = closed({
  companyId: uuid,
  origin: canonicalOrigin,
  ...versions,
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

type CheckedFirstCode = Readonly<{
  args: PrepareArguments;
  prepared: PreparedFirstCode;
  start: Readonly<{
    binding: Readonly<PendingStart["binding"]>;
    current: Readonly<
      Omit<PendingStart["current"], "context"> & {
        context: Readonly<PendingStart["current"]["context"]>;
      }
    >;
  }>;
  submitBy: number;
}>;

type FirstCodeCommands = Readonly<{
  prepare: (
    args: PrepareArguments,
    signal: AbortSignal,
  ) => Promise<PreparedFirstCode | undefined>;
  continueFirstCode: (
    checked: CheckedFirstCode,
    signal: AbortSignal,
  ) => Promise<"finished">;
}>;

export type RedemptionAdapter = Readonly<{
  readState: () => z.output<typeof workerState>;
  readStart: (
    selector: Readonly<{ companyId: string; flowId: string }>,
    signal: AbortSignal,
  ) => Promise<PendingStart | undefined>;
  // The qualified adapter owns the original transaction and its locks.
  runFirstCodeTransaction: (
    use: (commands: FirstCodeCommands) => Promise<void>,
    signal: AbortSignal,
  ) => Promise<"committed">;
}>;
