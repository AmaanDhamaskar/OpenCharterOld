// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { loadGuestCredentials } from "../guest-credentials.ts";
import { verificationWindow } from "../guest-proofs/contracts.ts";
import type { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  authorityReply,
  commitReply,
  custodyWindow,
  finishReply,
  issueReply,
  type FirstCodeCommands,
  type PrepareArguments,
  type ScheduledTarget,
  type pendingStart,
  type prepareReply,
} from "./contracts.ts";

export function deny(): never {
  throw new Error("Guest redemption unavailable.");
}

function sameFields(
  expected: Readonly<Record<string, unknown>>,
  actual: Readonly<Record<string, unknown>>,
) {
  return Object.entries(expected).every(
    ([key, value]) => actual[key] === value,
  );
}

function sameTarget(expected: ScheduledTarget, actual: ScheduledTarget) {
  return (
    sameFields(expected.identity, actual.identity) &&
    sameFields(expected.transaction, actual.transaction) &&
    expected.custodyExpiresAt === actual.custodyExpiresAt
  );
}

export function confirmedCommit(result: unknown, target: ScheduledTarget) {
  const reply = commitReply.safeParse(result);
  return reply.success && sameTarget(target, reply.data.target);
}

/** A qualified adapter calls this once, at the actual statement submission boundary. */
export function submission(check: () => void) {
  let submitted = false;
  return {
    requireLive() {
      if (submitted) deny();
      check();
      submitted = true;
    },
    requireSubmitted() {
      if (!submitted) deny();
    },
  };
}

export async function issueFirstCode(input: {
  args: PrepareArguments;
  prepared: ReturnType<typeof prepareReply.parse>;
  start: ReturnType<typeof pendingStart.parse>;
  servicePrincipalId: string;
  workerInstanceId: string;
  commands: FirstCodeCommands;
  credentials: ReturnType<typeof loadGuestCredentials>;
  proofs: ReturnType<typeof loadGuestProofs>;
  observe: <Value>(work: Promise<Value>) => Promise<Value>;
  liveNow: (expiresAt: number) => number;
  submitBy: number;
  finishedSubmitting: () => void;
  signal: AbortSignal;
  hold: (target: ScheduledTarget, code: string) => void;
}) {
  const {
    args,
    prepared,
    start,
    commands,
    credentials,
    proofs,
    observe,
    liveNow,
    submitBy,
    finishedSubmitting,
    signal,
    hold,
  } = input;
  const { row, transaction } = prepared;
  const identity = Object.freeze({
    ...args.scope,
    origin: args.origin,
    flowId: args.flowId,
    invitationId: row.invitationId,
    operationId: args.operationId,
    issuanceCommandId: args.issuanceCommandId,
    challengeId: args.challengeId,
    servicePrincipalId: input.servicePrincipalId,
    workerInstanceId: input.workerInstanceId,
    custodyOwnerId: randomUUID(),
    invitationKeyVersion: args.invitationKeyVersion,
    proofKeyGeneration: args.proofKeyGeneration,
    authorityExpiresAt: args.authorityExpiresAt,
  });
  const pinned = Object.freeze({
    identity,
    transaction: Object.freeze(transaction),
  });
  const admissionLimit = Math.min(
    row.admissionExpiresAt,
    row.challengeExpiresAt,
  );
  const beforeAuthority = liveNow(admissionLimit);
  if (performance.now() >= submitBy) deny();
  const observed = authorityReply.safeParse(
    await observe(commands.checkAuthority(pinned, signal)),
  );
  const afterAuthority = liveNow(admissionLimit);
  if (!observed.success) deny();
  const { authority, stage, contact, source, release } = observed.data;
  if (
    !sameFields(identity, observed.data.identity) ||
    !sameFields(transaction, observed.data.transaction) ||
    [authority, stage, contact, source, release].some(
      ({ checkedAt, expiresAt }) =>
        checkedAt < beforeAuthority ||
        checkedAt > afterAuthority ||
        expiresAt <= afterAuthority,
    )
  ) {
    deny();
  }

  const bundleLimit = Math.min(
    start.binding.expiresAt,
    authority.expiresAt,
    args.authorityExpiresAt,
  );
  if (
    bundleLimit >
      Math.min(
        stage.expiresAt,
        contact.expiresAt,
        source.expiresAt,
        release.expiresAt,
      ) ||
    row.admissionExpiresAt !==
      Math.min(bundleLimit, args.invitationExpiresAt) ||
    row.challengeExpiresAt !==
      Math.min(bundleLimit, row.checkedAt + verificationWindow)
  ) {
    deny();
  }

  const target = Object.freeze({
    ...pinned,
    custodyExpiresAt: Math.min(admissionLimit, row.checkedAt + custodyWindow),
  });
  const beforeIssue = liveNow(target.custodyExpiresAt);
  if (performance.now() >= submitBy) deny();
  function requireSubmission() {
    liveNow(target.custodyExpiresAt);
    if (performance.now() >= submitBy) deny();
  }

  const challenge = {
    scope: args.scope,
    challengeId: args.challengeId,
    invitationVerifier: args.invitationVerifier,
    expiresAt: row.challengeExpiresAt,
  };

  function issue() {
    const { code, verifier } = credentials.issueCode(challenge, beforeIssue);
    hold(target, code);
    return Object.freeze({
      continuationId: row.continuationId,
      workerConfirmed: true as const,
      challengeVerifier: verifier,
    });
  }
  const issueGate = submission(requireSubmission);
  const reply = issueReply.safeParse(
    await observe(
      commands.issue(target, issue(), issueGate.requireLive, signal),
    ),
  );
  const issuedNow = liveNow(target.custodyExpiresAt);
  issueGate.requireSubmitted();
  if (
    !reply.success ||
    !sameTarget(target, reply.data.target) ||
    reply.data.issuedAt < beforeIssue ||
    reply.data.issuedAt > issuedNow ||
    reply.data.challengeExpiresAt !== row.challengeExpiresAt ||
    reply.data.bundleExpiresAt !== bundleLimit
  ) {
    deny();
  }

  const { issuedAt } = reply.data;
  const { tab, durable } = proofs.issueCodeEntry(
    start.binding,
    start.current,
    {
      ...challenge,
      issuedAt,
      invitationId: row.invitationId,
      invitationExpiresAt: args.invitationExpiresAt,
    },
    bundleLimit,
    issuedAt,
  );
  const { context } = durable.current;
  Object.freeze(context.challenge.scope);
  Object.freeze(context.challenge);
  Object.freeze(context);
  Object.freeze(durable.current);
  const finishGate = submission(() => {
    requireSubmission();
    finishedSubmitting();
  });
  requireSubmission();
  const finished = finishReply.safeParse(
    await observe(
      commands.finish(
        target,
        Object.freeze({
          continuationId: row.continuationId,
          durable: Object.freeze(durable),
        }),
        finishGate.requireLive,
        signal,
      ),
    ),
  );
  liveNow(target.custodyExpiresAt);
  finishGate.requireSubmitted();
  if (!finished.success || !sameTarget(target, finished.data.target)) deny();

  return {
    target,
    issuedAt,
    challengeExpiresAt: row.challengeExpiresAt,
    reply: { expiresAt: target.custodyExpiresAt, tab },
  };
}
