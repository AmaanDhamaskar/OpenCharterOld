// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  mailBinding,
  type MailBinding,
  type TransportResult,
} from "./initial-delivery-contracts.ts";
import { same } from "./invitation-checks.ts";

type TakeLateAcceptance = Extract<
  TransportResult,
  { status: "unknown" }
>["takeLateAcceptance"];

const outcome = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("denied") }),
  z.strictObject({ status: z.literal("accepted"), binding: z.unknown() }),
  z.strictObject({
    status: z.literal("unknown"),
    binding: z.unknown(),
    takeLateAcceptance: z.custom<TakeLateAcceptance>(
      (value) => typeof value === "function",
    ),
  }),
]);

// T281 emits frozen, closed records. Read only fixed own data properties.
function frozenFields(value: unknown) {
  if (!value || typeof value !== "object" || !Object.isFrozen(value)) return;
  const fields: [string, unknown][] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") return;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !("value" in field)) return;
    fields.push([key, field.value]);
  }
  return Object.fromEntries(fields);
}

export function snapshotTransportResult(
  value: unknown,
  expected: MailBinding,
  didTransfer: boolean,
): TransportResult | undefined {
  try {
    const parsed = outcome.safeParse(frozenFields(value));
    if (!parsed.success) return;
    const result = parsed.data;
    if (result.status === "denied") return Object.freeze(result);
    if (!didTransfer) return;

    const reported = frozenFields(result.binding);
    const binding = mailBinding.safeParse({
      ...reported,
      scope: frozenFields(reported?.scope),
    });
    if (!binding.success || !same(binding.data, expected)) return;

    return result.status === "accepted"
      ? Object.freeze({ status: result.status, binding: expected })
      : Object.freeze({
          status: result.status,
          binding: expected,
          takeLateAcceptance: result.takeLateAcceptance,
        });
  } catch {
    // A hostile projection can throw during inspection. Keep fixed uncertainty.
    return undefined;
  }
}
