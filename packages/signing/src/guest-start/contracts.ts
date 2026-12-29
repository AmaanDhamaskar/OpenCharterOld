// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  flowId,
  landingFamily,
  time,
} from "../guest-browser/contracts.ts";
import { readCookie, readProof } from "../guest-proofs/contracts.ts";

const admission = {
  command: z.literal("start"),
  origin: canonicalOrigin,
  family: landingFamily,
};

export const startAdmission = closed(admission);
export const startDispatch = closed({ ...admission, operationId: flowId });

export const startCommit = closed({
  operationId: flowId,
  flowId,
  creation: z.literal("create_signing_guest_start"),
  outcome: z.literal("committed"),
});

const tabProof = z
  .string()
  .length(47)
  .refine((value) => readProof(value, "gt1") !== undefined);
const commandProof = z
  .string()
  .length(47)
  .refine((value) => readProof(value, "gc1") !== undefined);

const tab = closed({
  flowId,
  proof: tabProof,
  commands: closed({
    redeem: commandProof,
    continue: commandProof,
    logout: commandProof,
  }).refine((value) => new Set(Object.values(value)).size === 3),
});

export const startProjection = closed({
  operationId: flowId,
  expiresAt: time,
  cookie: z.string().length(84),
  tab,
}).refine((value) => readCookie(value.cookie)?.id === value.tab.flowId);

export type StartDispatch = Readonly<z.output<typeof startDispatch>>;
