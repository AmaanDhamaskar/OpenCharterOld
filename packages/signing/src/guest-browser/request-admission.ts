// SPDX-License-Identifier: AGPL-3.0-or-later

import { TextDecoder, types } from "node:util";
import { z } from "zod";
import { fixedByteViewSchema } from "../byte-views.ts";
import type { sessionRequest } from "../guest-proofs/verified-contracts.ts";
import {
  closed,
  encodedSecret,
  landingFamily,
  maxOriginLength,
} from "./contracts.ts";
import { readDisclosedCommandBody } from "./disclosed-command.ts";
import {
  draftCommand,
  readDraftCommandBody,
  type DraftCommand,
} from "./draft-command.ts";
import { readFlowCommandBody } from "./flow-command.ts";
import { loadGuestLandingProofs } from "./landing-proof.ts";
import { makePendingCommand, readPendingBody } from "./pending-command.ts";
import { cookieFields, selectGuestCookie } from "./pending-cookie.ts";

type OpenNoticeHandoff = Readonly<{
  command: "open-notice";
  request: Readonly<z.output<typeof sessionRequest>>;
}>;
const admittedNotices = new WeakSet<object>();
type ConsentHandoff = Readonly<{
  command: "consent";
  version: number;
  accepted: true;
  request: Readonly<z.output<typeof sessionRequest>>;
}>;
const admittedConsents = new WeakSet<object>();

type DocumentHandoff = Readonly<{
  command: "preview" | "download";
  ordinal: number;
  request: Readonly<z.output<typeof sessionRequest>>;
}>;
const admittedDocuments = new WeakSet<object>();

/** Take the exact preview or download handoff once from authenticated ingress. */
export function takeAdmittedDocument(input: unknown): input is DocumentHandoff {
  return (
    input !== null &&
    typeof input === "object" &&
    admittedDocuments.delete(input)
  );
}

const admittedDrafts = new WeakSet<object>();
type DraftSelection = NonNullable<ReturnType<typeof readDraftCommandBody>>;
type DraftHandoff = {
  [Command in DraftCommand]: Readonly<
    Omit<Extract<DraftSelection, { command: Command }>, "flowId"> & {
      request: Readonly<z.output<typeof sessionRequest>>;
    }
  >;
}[DraftCommand];

/** Take the exact private draft handoff from this ingress once. */
export function takeAdmittedDraft(input: unknown) {
  if (
    input !== null &&
    typeof input === "object" &&
    admittedDrafts.delete(input)
  ) {
    return input as DraftHandoff;
  }
}

/** Transfer the exact affirmative handoff once from the authenticated ingress. */
export function takeAdmittedConsent(input: unknown): input is ConsentHandoff {
  return (
    input !== null &&
    typeof input === "object" &&
    admittedConsents.delete(input)
  );
}

/** Transfer the exact open-notice handoff owned by the authenticated ingress. */
export function takeAdmittedOpenNotice(
  input: unknown,
): input is OpenNoticeHandoff {
  return (
    input !== null && typeof input === "object" && admittedNotices.delete(input)
  );
}

const commandByPath = {
  "/signing/guest/start": "start",
  "/signing/guest/redeem": "redeem",
  "/signing/guest/verify": "verify",
  "/signing/guest/resend": "resend",
  "/signing/guest/continue": "continue",
  "/signing/guest/logout": "logout",
  "/signing/guest/open-notice": "open-notice",
  "/signing/guest/preview": "preview",
  "/signing/guest/download": "download",
  "/signing/guest/consent": "consent",
  "/signing/guest/field-plan": "field-plan",
  "/signing/guest/submit-draft": "submit-draft",
  "/signing/guest/confirm-draft": "confirm-draft",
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

const gateHeaders = {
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
};
const requestMetadata = {
  method: z.literal("POST"),
  authority: z.string().max(maxOriginLength),
  path: z.enum(Object.keys(commandByPath) as CommandPath[]),
  redirected: z.literal(false),
};
const maxStartBytes = 64;
export const maxGuestMetadataBytes = 64 * 1024;

const observation = closed({
  ...requestMetadata,
  headers: closed(gateHeaders),
  rawStartBody: z.string().max(maxStartBytes).optional(),
});
const commandObservation = closed({
  ...requestMetadata,
  headers: closed({
    ...gateHeaders,
    "content-type": singleHeader(z.literal("application/json")),
    "content-length": singleHeader(z.string().max(5)).optional(),
    cookie: cookieFields.optional(),
  }),
  body: z.custom<Uint8Array>(types.isUint8Array),
});

function readBody(
  input: Uint8Array,
  maxBytes: number,
  contentLength: string | undefined,
) {
  try {
    const view = fixedByteViewSchema.parse(input);
    if (
      types.isSharedArrayBuffer(view.buffer) ||
      view.byteLength === 0 ||
      view.byteLength > maxBytes ||
      (contentLength !== undefined && contentLength !== String(view.byteLength))
    ) {
      return undefined;
    }

    // Copy only the observed view. Preserve a BOM so the wire grammar rejects it.
    const bytes = new Uint8Array(view);
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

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

function readCommandBody(command: Exclude<Command, "start">, body: string) {
  switch (command) {
    case "field-plan":
    case "submit-draft":
    case "confirm-draft":
      return readDraftCommandBody(command, body);
    case "preview":
    case "download":
    case "consent":
      return readDisclosedCommandBody(command, body);
    case "logout":
    case "open-notice":
      return readFlowCommandBody(command, body);
    default:
      return readPendingBody(command, body);
  }
}

export function loadGuestBrowserBoundary(config: unknown) {
  const proofs = loadGuestLandingProofs(config);

  function checkAdmission(
    request: z.output<typeof observation>,
    now: unknown,
  ): Admission | undefined {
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

  /** Classify the path and proof headers before selecting any logout stage. */
  function admitGuestCommand(input: unknown, now: unknown) {
    const parsed = observation.safeParse(input);
    if (parsed.success) return checkAdmission(parsed.data, now);
  }

  /** Build the private dispatch input from one complete authenticated observation. */
  function readGuestCommand(input: unknown, now: unknown) {
    const parsed = commandObservation.safeParse(input);
    if (!parsed.success) return undefined;

    const { body, headers, path, ...metadata } = parsed.data;
    const starting = commandByPath[path] === "start";
    const raw = readBody(
      body,
      starting ? maxStartBytes : maxGuestMetadataBytes,
      headers["content-length"],
    );
    if (raw === undefined) return undefined;

    const admission = checkAdmission(
      { ...metadata, path, headers, rawStartBody: starting ? raw : undefined },
      now,
    );
    if (!admission) return undefined;

    const fields = headers.cookie ?? [];
    const { command } = admission;
    if (command === "start") {
      if (!selectGuestCookie(fields)) return undefined;
      return Object.freeze({
        command,
        origin: proofs.origin,
        family: admission.family,
      });
    }

    const selected = readCommandBody(command, raw);
    if (!selected) return undefined;

    const pending = "challengeId" in selected;
    const cookie = selectGuestCookie(fields, {
      flowId: selected.flowId,
      kind: pending ? "pending" : "session",
    })?.cookie;
    const tab = headers["x-opencharter-guest-tab"];
    if (cookie === undefined || tab === undefined) return undefined;

    const proofHeaders = {
      origin: proofs.origin,
      tab,
      proof: headers["x-opencharter-csrf"],
    };
    if (pending) return makePendingCommand(selected, proofHeaders, cookie);

    const { flowId, ...selection } = selected;
    const request: Readonly<z.output<typeof sessionRequest>> = Object.freeze({
      ...proofHeaders,
      flowId,
      cookie,
    });
    const handoff = Object.freeze({ ...selection, request });
    if (handoff.command === "open-notice") admittedNotices.add(handoff);
    if (handoff.command === "consent") admittedConsents.add(handoff);
    if (handoff.command === "preview" || handoff.command === "download") {
      admittedDocuments.add(handoff);
    }
    if (draftCommand.safeParse(handoff.command).success) {
      admittedDrafts.add(handoff);
    }
    return handoff;
  }

  return {
    issueLandingProof: proofs.issue,
    admitGuestCommand,
    readGuestCommand,
  };
}
