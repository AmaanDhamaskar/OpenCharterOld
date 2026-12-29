// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import {
  closed,
  encodedSecret,
  landingFamily,
  maxOriginLength,
} from "./contracts.ts";
import { loadGuestLandingProofs } from "./landing-proof.ts";

const commandByPath = {
  "/signing/guest/start": "start",
  "/signing/guest/redeem": "redeem",
  "/signing/guest/verify": "verify",
  "/signing/guest/resend": "resend",
  "/signing/guest/continue": "continue",
  "/signing/guest/logout": "logout",
} as const;
type CommandPath = keyof typeof commandByPath;
type Command = (typeof commandByPath)[CommandPath];

type Admission =
  | { command: "start"; family: z.output<typeof landingFamily> }
  | { command: Exclude<Command, "start"> };

function singleHeader<Schema extends z.ZodType>(schema: Schema) {
  return z.preprocess((values) => {
    if (
      types.isProxy(values) ||
      !Array.isArray(values) ||
      Object.getPrototypeOf(values) !== Array.prototype ||
      values.length !== 1 ||
      Reflect.ownKeys(values).length !== 2
    ) {
      return undefined;
    }
    const field = Object.getOwnPropertyDescriptor(values, "0");
    return field?.enumerable && Object.hasOwn(field, "value")
      ? field.value
      : undefined;
  }, schema);
}

const headers = closed({
  host: singleHeader(z.string().max(maxOriginLength)).optional(),
  origin: singleHeader(z.string().max(maxOriginLength)),
  "sec-fetch-site": singleHeader(z.literal("same-origin")).optional(),
  "sec-fetch-mode": singleHeader(z.literal("cors")).optional(),
  "sec-fetch-dest": singleHeader(z.literal("empty")).optional(),
  "sec-fetch-user": z.never().optional(),
  "sec-purpose": z.never().optional(),
  purpose: z.never().optional(),
  "x-moz": z.never().optional(),
  "content-type": singleHeader(z.string().max(64)).optional(),
  "x-opencharter-csrf": singleHeader(z.string().max(132)),
  "x-opencharter-guest-tab": singleHeader(z.string().length(47)).optional(),
});
const observation = closed({
  method: z.literal("POST"),
  authority: z.string().max(maxOriginLength),
  path: z.enum(Object.keys(commandByPath) as CommandPath[]),
  redirected: z.literal(false),
  headers,
  rawStartBody: z.string().max(64).optional(),
});

// Restrict start to its one JSON field before a parser can collapse duplicates.
const startBody =
  /^[\t\n\r ]*\{[\t\n\r ]*"family"[\t\n\r ]*:[\t\n\r ]*"(signer|viewer)"[\t\n\r ]*\}[\t\n\r ]*$/;

function hasProofSpelling(value: string | undefined, prefix: string) {
  return (
    value?.length === 47 &&
    value.startsWith(prefix) &&
    encodedSecret.safeParse(value.slice(4)).success
  );
}

export function loadGuestBrowserBoundary(config: unknown) {
  const proofs = loadGuestLandingProofs(config);

  /** Call only with an observation from the authenticated ingress adapter. */
  function admitGuestCommand(
    input: unknown,
    now: unknown,
  ): Admission | undefined {
    const parsed = observation.safeParse(input);
    if (!parsed.success) return undefined;
    const request = parsed.data;
    const observed = request.headers;
    if (
      request.authority !== proofs.authority ||
      (observed.host !== undefined && observed.host !== proofs.authority) ||
      observed.origin !== proofs.origin
    ) {
      return undefined;
    }

    if (
      observed["sec-fetch-site"] === undefined &&
      (observed["sec-fetch-mode"] !== undefined ||
        observed["sec-fetch-dest"] !== undefined)
    ) {
      return undefined;
    }

    const command = commandByPath[request.path];
    const csrf = observed["x-opencharter-csrf"];
    const tab = observed["x-opencharter-guest-tab"];
    if (command === "start") {
      if (
        observed["content-type"] !== "application/json" ||
        tab !== undefined
      ) {
        return undefined;
      }
      const match = startBody.exec(request.rawStartBody ?? "");
      const family = landingFamily.safeParse(match?.[1]);
      if (
        !family.success ||
        !proofs.verify({ family: family.data, proof: csrf, now })
      ) {
        return undefined;
      }
      return { command, family: family.data };
    }

    if (
      request.rawStartBody !== undefined ||
      !hasProofSpelling(csrf, "gc1.") ||
      !hasProofSpelling(tab, "gt1.")
    ) {
      return undefined;
    }
    return { command };
  }

  return { issueLandingProof: proofs.issue, admitGuestCommand };
}
