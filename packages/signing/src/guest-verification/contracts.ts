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
import { readCookie, readProof } from "../guest-proofs/contracts.ts";
import { codeEntryReply } from "../guest-redemption/contracts.ts";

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
  code: z.string().length(8).regex(/^[0-9]{8}$/),
  request: closed({
    origin: canonicalOrigin,
    flowId,
    challengeId: uuid,
    cookie: z.string().length(84),
    tab: tabProof,
    proof: commandProof,
  }),
}).refine(({ request }) => readCookie(request.cookie)?.id === request.flowId);

const receiptTarget = closed({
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

export const operationPin = closed({
  ...correlation,
  target: receiptTarget,
  expiresAt: time,
});

export const verificationReply = closed({
  ...correlation,
  confirmation: closed({
    source: z.literal("original"),
    commandTag: z.literal("COMMIT"),
    readyStatus: z.literal("I"),
    target: receiptTarget,
    outcome: z.enum(["session_created", "metered_denial"]),
  }),
  result: z.union([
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
  ]),
});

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
    requireLive: (earlierDeadline?: number) => number;
    signal: AbortSignal;
  }>,
) => Promise<unknown>;
