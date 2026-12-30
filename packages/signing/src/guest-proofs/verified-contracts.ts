// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  anchor,
  binding,
  closed,
  codeEntry,
  current,
  digest,
  flowId,
  generation,
  id,
  origin,
  request,
  time,
} from "./contracts.ts";

const keyVersion = z.int().positive();

const slot = closed({
  anchor,
  source: codeEntry,
  command: z.literal("verify"),
  operationId: id,
  credentialKeyVersion: keyVersion,
});

const session = closed({
  id,
  keyVersion,
  expiresAt: time,
  verifier: digest,
});

export const pending = closed({
  binding,
  current,
  request,
  locked: closed({
    slot,
    authorityExpiresAt: time,
    flowState: z.literal("code"),
    invitationState: z.literal("redeemed"),
    challengeState: z.literal("pending"),
  }),
  session,
});

export const active = closed({
  slot,
  session,
  generation: generation.min(3),
  verifiedAt: time,
  issuedAt: time,
  authorityExpiresAt: time,
  flowState: z.literal("verified"),
  invitationState: z.literal("redeemed"),
  challengeState: z.literal("consumed"),
  sessionState: z.literal("active"),
});

export const command = z.enum(["open-notice", "logout"]);

export const durable = closed({
  generation: generation.min(3),
  verifiedAt: time,
  tabVerifier: digest,
  "open-notice": digest,
  logout: digest,
});

export const sessionRequest = closed({
  origin,
  flowId,
  cookie: z.string().length(84),
  tab: z.string().length(47),
  proof: z.string().length(47),
});

export type SessionRequest = z.output<typeof sessionRequest>;
export type Slot = z.output<typeof slot>;
export type Session = z.output<typeof session>;
export type Active = z.output<typeof active>;
export type Command = z.output<typeof command>;
export type Durable = z.output<typeof durable>;
