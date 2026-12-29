// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  flowId,
  time,
  uuid,
} from "../guest-browser/contracts.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import { digest, readCookie, readProof } from "../guest-proofs/contracts.ts";
import { codeEntryReply, transaction } from "../guest-redemption/contracts.ts";

const tabProof = z
  .string()
  .length(47)
  .refine((value) => readProof(value, "gt1") !== undefined);

const commandProof = z
  .string()
  .length(47)
  .refine((value) => readProof(value, "gc1") !== undefined);

export const verifyHandoff = closed({
  command: z.literal("verify"),
  code: z.string().regex(/^[0-9]{8}$/),
  request: closed({
    origin: canonicalOrigin,
    flowId,
    challengeId: uuid,
    cookie: z.string().length(84),
    tab: tabProof,
    proof: commandProof,
  }),
}).refine(({ request }) => readCookie(request.cookie)?.id === request.flowId);

export const receiptTarget = closed({
  command: z.literal("verify_code"),
  operationId: flowId,
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  assignmentId: uuid,
  purpose: z.enum(["sign", "view", "final-confirmation"]),
  attemptId: uuid.nullable(),
  challengeId: uuid,
  loginRole: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-z_][a-z0-9_]*$/),
}).refine(
  ({ purpose, attemptId }) =>
    (purpose === "final-confirmation") === (attemptId !== null),
);

const correlation = { requestId: flowId, origin: canonicalOrigin, flowId };

const operation = {
  ...correlation,
  target: receiptTarget,
  transaction,
};

export const operationPin = closed({
  ...operation,
  expiresAt: time,
}).refine(
  ({ target, transaction }) => target.loginRole === transaction.loginRole,
);

export const operationConfirmation = closed({
  ...operation,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
  outcome: z.enum(["session_created", "metered_denial"]),
  resultDigest: digest,
});

const verificationResult = z.union([
  closed({
    outcome: z.literal("session_created"),
    sessionId: uuid,
    cookie: z.string().length(84),
    expiresAt: time,
    tab: closed({
      flowId,
      proof: tabProof,
      commands: closed({
        "open-notice": commandProof,
        logout: commandProof,
      }),
    }),
  }).refine(
    ({ cookie, sessionId }) => readGuestSessionId(cookie) === sessionId,
  ),
  closed({
    outcome: z.literal("metered_denial"),
    eligible: z.literal(true),
    codeEntry: codeEntryReply,
  }),
]);

export const verificationReply = closed({
  ...correlation,
  result: verificationResult,
});

export type VerificationResult = z.output<typeof verificationResult>;

// Compare the staged presentation to the independently checked one. The
// fingerprint is transient and carries no authority outside this exchange.
export function verificationResultDigest(result: VerificationResult) {
  const fields =
    result.outcome === "session_created"
      ? [
          result.sessionId,
          result.cookie,
          result.expiresAt,
          result.tab.flowId,
          result.tab.proof,
          result.tab.commands["open-notice"],
          result.tab.commands.logout,
        ]
      : [
          result.eligible,
          result.codeEntry.expiresAt,
          result.codeEntry.tab.flowId,
          result.codeEntry.tab.challengeId,
          result.codeEntry.tab.commands.verify,
          result.codeEntry.tab.commands.resend,
          result.codeEntry.tab.commands.continue,
          result.codeEntry.tab.commands.logout,
        ];
  const presentation = ["guest-verification", 1, result.outcome, ...fields];
  return createHash("sha256")
    .update(JSON.stringify(presentation))
    .digest("base64url");
}

type Handoff = z.output<typeof verifyHandoff>;
type Dispatch = Readonly<{
  requestId: string;
  command: Handoff["command"];
  request: Readonly<Handoff["request"]>;
  code: string;
}>;

export type VerifyWorker = (
  dispatch: Dispatch,
  exchange: Readonly<{
    // Pin the authenticated original operation once, before comparison.
    pin: (input: unknown) => void;
    // Attest once after checking the receipt, original commit and exact
    // presentation against independently observed committed state.
    confirm: (input: unknown) => void;
    requireLive: (earlierDeadline?: number) => number;
    signal: AbortSignal;
  }>,
) => Promise<unknown>;
