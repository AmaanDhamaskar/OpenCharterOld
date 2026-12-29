// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  binding,
  closed,
  digest,
  family,
  flowId,
  generation,
  id,
  origin,
  time,
} from "../../../../packages/signing/src/guest-proofs/contracts.ts";

const version = "oc-guest-start-v1";

// Two copies of the coordinates, two generation-one fields, four safe
// integers for times, a stage, a context flow UUID and five verifiers.
const coordinatesBytes = 36 + 512 + 6 + 36 + 10;
export const maxSigningGuestStartFrameBytes =
  version.length + 2 * coordinatesBytes + 2 + 4 * 16 + 6 + 36 + 5 * 43 + 23;

export const signingGuestStartSuccess = "created";
export const signingGuestStartStatement =
  "SELECT opencharter_private.create_signing_guest_start_frame($1::bytea) AS outcome";

const creation = closed({
  operationId: flowId,
  companyId: id,
  origin,
  family,
  flowId,
  keyGeneration: generation,
  durable: closed({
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
  }),
}).refine((input) => {
  const { binding, current } = input.durable;
  return (
    input.companyId === binding.companyId &&
    input.origin === binding.origin &&
    input.family === binding.family &&
    input.flowId === binding.flowId &&
    input.keyGeneration === binding.keyGeneration &&
    binding.flowId === current.context.flowId &&
    binding.startedAt === current.context.issuedAt &&
    binding.expiresAt === current.context.expiresAt &&
    new Set([
      binding.cookieVerifier,
      binding.tabVerifier,
      current.redeem,
      current.continue,
      current.logout,
    ]).size === 5
  );
});

/** Own the exact confirmation coordinates and the private bind together. */
export function createSigningGuestStartCommand(input: unknown) {
  const checked = creation.safeParse(input);
  if (!checked.success) return undefined;

  const {
    operationId,
    companyId,
    origin,
    family,
    flowId,
    keyGeneration,
    durable,
  } = checked.data;
  const { binding, current } = durable;
  const { context } = current;
  const frame = Buffer.from(
    [
      version,
      companyId,
      origin,
      family,
      flowId,
      keyGeneration,
      binding.companyId,
      binding.origin,
      binding.family,
      binding.flowId,
      binding.keyGeneration,
      binding.bindingGeneration,
      binding.startedAt,
      binding.expiresAt,
      binding.cookieVerifier,
      binding.tabVerifier,
      context.stage,
      context.flowId,
      context.generation,
      context.issuedAt,
      context.expiresAt,
      current.redeem,
      current.continue,
      current.logout,
    ].join("\n"),
    "utf8",
  );

  if (frame.length > maxSigningGuestStartFrameBytes) {
    frame.fill(0);
    return undefined;
  }

  return {
    operationId,
    flowId,
    startedAt: binding.startedAt,
    expiresAt: binding.expiresAt,
    query: {
      text: signingGuestStartStatement,
      values: [frame] satisfies [Buffer],
      rowMode: "array" as const,
      queryMode: "extended" as const,
    },
  };
}

/** Build the private bind. The caller owns the returned buffer and its teardown. */
export function createSigningGuestStartQuery(input: unknown) {
  return createSigningGuestStartCommand(input)?.query;
}
