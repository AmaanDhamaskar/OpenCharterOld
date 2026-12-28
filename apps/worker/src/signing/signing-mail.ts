// SPDX-License-Identifier: AGPL-3.0-or-later

import { domainToASCII } from "node:url";
import { types } from "node:util";
import type { SendMailOptions } from "nodemailer";
import { z } from "zod";
import {
  maxSigningMailboxBytes,
  signingMailboxSchema,
} from "../../../../packages/signing/src/signing-mailbox.ts";

const dispatchLimitMs = 30_000;
const invitationLimitMs = 24 * 60 * 60 * 1000;
const codeLimitMs = 10 * 60 * 1000;
const timeLimitMs = 8_640_000_000_000_000;
const idLength = 36;
const originLimit = 300;
const messageIdLimit = 291;
const credentialLimit = 329;
const responseLimit = 8192;
const smtpLineLimit = 510;
const ehloLimit = 128;
const mailKinds = ["invitation", "code"] as const;
const mailPurposes = ["sign", "view", "final-confirmation"] as const;
const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const canonical32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

const id = z
  .string()
  .length(idLength)
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const time = z.int().nonnegative().max(timeLimitMs);
const kind = z.enum(mailKinds);
const purpose = z.enum(mailPurposes);
const scope = z.strictObject({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  assignmentId: id,
  purpose,
  attemptId: id.nullable(),
});
const mailbox = signingMailboxSchema.refine((value) => {
  const domain = value.slice(value.indexOf("@") + 1);
  return domainToASCII(domain) === domain;
});
const dispatch = z.strictObject({
  dispatchId: id,
  credentialId: id,
  claimFence: z.int().positive(),
  generation: z.int().positive(),
  kind,
  scope,
  keyVersion: z.int().positive(),
  origin: z.string().max(originLimit),
  sender: mailbox,
  reviewedRecipient: mailbox,
  messageId: z.string().max(messageIdLimit),
  issuedAt: time,
  checkedAt: time,
  expiresAt: time,
  authorityEndsAt: time,
  leaseEndsAt: time,
  sendBy: time,
  elapsedUpperBoundMs: time,
  transportBudgetMs: z.int().positive().max(dispatchLimitMs),
});
const custody = z.strictObject({
  dispatchId: id,
  credentialId: id,
  claimFence: z.int().positive(),
  generation: z.int().positive(),
  kind,
  value: z.string().max(credentialLimit),
});

const ehloLine = z
  .string()
  .max(smtpLineLimit)
  .regex(/^[!-~](?:[ -~]*[!-~])?$/);
const enhancedSuccess = /^(2\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2}))(?: |$)/;
const outlookMessageId = /^250 2\.0\.0 OK (<[^<>\s]+\.prod\.outlook\.com>)/i;
const smtpEnvelope = z.strictObject({
  from: mailbox,
  to: z.tuple([mailbox]),
});
const smtpResult = z.strictObject({
  accepted: z.tuple([mailbox]),
  rejected: z.tuple([]),
  response: z.string().max(responseLimit),
  envelope: smtpEnvelope,
  messageId: z.string().max(messageIdLimit),
  envelopeTime: z.int().nonnegative(),
  messageTime: z.int().nonnegative(),
  messageSize: z.int().positive(),
  ehlo: z.array(ehloLine).min(1).max(ehloLimit).optional(),
  serverMessageId: z
    .string()
    .max(smtpLineLimit)
    .regex(/^<[^<>@\s]+@[^<>@\s]+>$/)
    .optional(),
});

type Dispatch = z.infer<typeof dispatch>;
type MailOutcome = "accepted" | "unknown";
type InputReader = (input: unknown) => unknown;

function ownValue(input: object, key: string) {
  const property = Object.getOwnPropertyDescriptor(input, key);
  return property?.enumerable && Object.hasOwn(property, "value")
    ? (property.value as unknown)
    : undefined;
}

// Only bounded primitives and fresh, closed containers reach the schemas.
function readRecord(
  input: unknown,
  fields: Readonly<Record<string, InputReader>>,
) {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return undefined;

  const keys = Reflect.ownKeys(input);
  const record: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !Object.hasOwn(fields, key)) {
      return undefined;
    }
    const value = fields[key](ownValue(input, key));
    if (value === undefined) return undefined;
    record[key] = value;
  }
  return record;
}

function readOrigin(input: string) {
  const url = URL.parse(input);
  if (!url || (input !== url.origin && input !== url.origin + "/")) {
    return undefined;
  }
  if (url.protocol === "http:" && loopbackHosts.has(url.hostname)) {
    return url.origin;
  }
  if (url.protocol !== "https:") return undefined;

  const validHost =
    url.hostname.startsWith("[") ||
    url.hostname.split(".").every((label) => dnsLabel.test(label));
  return validHost ? url.origin : undefined;
}

function matchesInvitation(value: string, data: Dispatch) {
  const { scope, keyVersion, expiresAt } = data;
  const claims = [
    "gi1",
    keyVersion,
    scope.companyId,
    scope.envelopeId,
    scope.reviewRevisionId,
    scope.assignmentId,
    scope.purpose,
    scope.attemptId ?? "-",
    expiresAt,
  ].join(".");
  const [nonce, tag, ...extra] = value.startsWith(claims + ".")
    ? value.slice(claims.length + 1).split(".")
    : [];
  return (
    extra.length === 0 &&
    nonce?.length === 43 &&
    tag?.length === 43 &&
    canonical32.test(nonce) &&
    canonical32.test(tag)
  );
}

function readStringArray(
  value: unknown,
  readEntry: (input: unknown) => string | undefined,
  minLength: number,
  maxLength: number,
) {
  if (
    typeof value !== "object" ||
    value === null ||
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length < minLength ||
    value.length > maxLength ||
    Reflect.ownKeys(value).length !== value.length + 1
  ) {
    return undefined;
  }
  const array: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const entry = readEntry(ownValue(value, String(index)));
    if (entry === undefined) return undefined;
    array.push(entry);
  }
  return array;
}

function readString(maxLength: number, minLength = 0) {
  return (input: unknown) =>
    typeof input === "string" &&
    input.length >= minLength &&
    input.length <= maxLength
      ? input
      : undefined;
}

function readInteger(min: number, max = Number.MAX_SAFE_INTEGER) {
  return (input: unknown) =>
    typeof input === "number" &&
    Number.isSafeInteger(input) &&
    input >= min &&
    input <= max
      ? input
      : undefined;
}

function readEnum(values: readonly string[]) {
  return (input: unknown) =>
    typeof input === "string" && values.includes(input) ? input : undefined;
}

const readId = readString(idLength, idLength);
const readTime = readInteger(0, timeLimitMs);
const readKind = readEnum(mailKinds);
const readMailbox = readString(maxSigningMailboxBytes);
const readMessageId = readString(messageIdLimit);
const readEhloLine = readString(smtpLineLimit, 1);
const readOneMailbox = (input: unknown) =>
  readStringArray(input, readMailbox, 1, 1);

const scopeFields = {
  companyId: readId,
  envelopeId: readId,
  reviewRevisionId: readId,
  assignmentId: readId,
  purpose: readEnum(mailPurposes),
  attemptId: (input: unknown) => (input === null ? null : readId(input)),
} satisfies Record<keyof typeof scope.shape, InputReader>;

const custodyIdentityFields = {
  dispatchId: readId,
  credentialId: readId,
  claimFence: readInteger(1),
  generation: readInteger(1),
  kind: readKind,
};
const dispatchFields = {
  ...custodyIdentityFields,
  scope: (input: unknown) => readRecord(input, scopeFields),
  keyVersion: readInteger(1),
  origin: readString(originLimit),
  sender: readMailbox,
  reviewedRecipient: readMailbox,
  messageId: readMessageId,
  issuedAt: readTime,
  checkedAt: readTime,
  expiresAt: readTime,
  authorityEndsAt: readTime,
  leaseEndsAt: readTime,
  sendBy: readTime,
  elapsedUpperBoundMs: readTime,
  transportBudgetMs: readInteger(1, dispatchLimitMs),
} satisfies Record<keyof typeof dispatch.shape, InputReader>;
const custodyFields = {
  ...custodyIdentityFields,
  value: readString(credentialLimit),
} satisfies Record<keyof typeof custody.shape, InputReader>;

const envelopeFields = {
  from: readMailbox,
  to: readOneMailbox,
} satisfies Record<keyof typeof smtpEnvelope.shape, InputReader>;
const resultFields = {
  accepted: readOneMailbox,
  rejected: (input: unknown) => readStringArray(input, readMailbox, 0, 0),
  response: readString(responseLimit),
  envelope: (input: unknown) => readRecord(input, envelopeFields),
  messageId: readMessageId,
  envelopeTime: readInteger(0),
  messageTime: readInteger(0),
  messageSize: readInteger(1),
  ehlo: (input: unknown) => readStringArray(input, readEhloLine, 1, ehloLimit),
  serverMessageId: readString(smtpLineLimit, 1),
} satisfies Record<keyof typeof smtpResult.shape, InputReader>;

function isFinalAcceptance(reply: string, ehlo: readonly string[] | undefined) {
  const requiresStatus = ehlo?.some((line) =>
    /^ENHANCEDSTATUSCODES(?: |$)/i.test(line),
  );
  const lines = reply.split("\n");
  let firstStatus: string | undefined;
  for (const [index, line] of lines.entries()) {
    const final = index === lines.length - 1;
    const format = final ? /^250(?: [ -~]+)?$/ : /^250-[ -~]*$/;
    if (line.length > smtpLineLimit || !format.test(line)) return false;

    const text = line.slice(4).trimStart();
    const status = enhancedSuccess.exec(text)?.[1];
    if (!status && (requiresStatus || /^\d+\./.test(text))) return false;
    // RFC 2034 requires the same enhanced status throughout a multiline reply.
    if (index === 0) firstStatus = status;
    if (status !== firstStatus) return false;
  }
  return true;
}

function createClassifier(
  sender: string,
  recipient: string,
  messageId: string,
) {
  return (error: unknown, info: unknown): MailOutcome => {
    if (error !== null) return "unknown";
    try {
      const result = readRecord(info, resultFields);
      if (!result) return "unknown";

      // An accepted single recipient cannot produce rejectedErrors.
      const parsed = smtpResult.safeParse(result);
      if (!parsed.success) return "unknown";
      const observed = parsed.data;
      if (!isFinalAcceptance(observed.response, observed.ehlo)) {
        return "unknown";
      }

      // Only the pin's Outlook projection is verifiable from the reply alone.
      // Its SES projection requires the connection hostname.
      const serverId = outlookMessageId.exec(observed.response.trim())?.[1];
      return observed.messageId === messageId &&
        observed.envelope.from === sender &&
        observed.envelope.to[0] === recipient &&
        observed.accepted[0] === recipient &&
        observed.serverMessageId === serverId
        ? "accepted"
        : "unknown";
    } catch {
      return "unknown";
    }
  };
}

function buildSigningMail(snapshot: unknown, material: unknown) {
  const record = readRecord(snapshot, dispatchFields);
  const heldRecord = readRecord(material, custodyFields);
  if (!record || !heldRecord) return undefined;

  const parsed = dispatch.safeParse(record);
  const held = custody.safeParse(heldRecord);
  if (!parsed.success || !held.success) return undefined;

  const data = parsed.data;
  const { sender, reviewedRecipient: recipient, messageId, expiresAt } = data;
  const origin = readOrigin(data.origin);
  const isInvitation = data.kind === "invitation";
  const finalConfirmation = data.scope.purpose === "final-confirmation";
  const senderDomain = sender.slice(sender.indexOf("@") + 1);
  const lifetimeLimit = isInvitation ? invitationLimitMs : codeLimitMs;
  const remaining = data.sendBy - data.checkedAt - data.elapsedUpperBoundMs;
  if (
    !origin ||
    (data.scope.attemptId !== null) !== finalConfirmation ||
    messageId !== `<${data.dispatchId}@${senderDomain}>` ||
    held.data.dispatchId !== data.dispatchId ||
    held.data.credentialId !== data.credentialId ||
    held.data.claimFence !== data.claimFence ||
    held.data.generation !== data.generation ||
    held.data.kind !== data.kind ||
    data.checkedAt < data.issuedAt ||
    expiresAt > data.authorityEndsAt ||
    expiresAt - data.issuedAt > lifetimeLimit ||
    data.sendBy > Math.min(expiresAt, data.leaseEndsAt) ||
    data.sendBy - data.issuedAt > dispatchLimitMs ||
    remaining <= data.transportBudgetMs
  ) {
    return undefined;
  }

  const value = held.data.value;
  const validCredential = isInvitation
    ? matchesInvitation(value, data)
    : /^[0-9]{8}$/.test(value);
  if (!validCredential) {
    return undefined;
  }

  const viewer = data.scope.purpose === "view";
  const expiry = `Expires at ${new Date(expiresAt).toISOString()}.`;
  const subject = isInvitation
    ? viewer
      ? "OpenCharter secure viewing invitation"
      : finalConfirmation
        ? "OpenCharter final confirmation invitation"
        : "OpenCharter signing invitation"
    : "OpenCharter verification code";
  const text = isInvitation
    ? `Open this link to request a separate verification code.\n\n${origin}/${viewer ? "v" : "s"}#${value}\n\n${expiry}`
    : `Enter this verification code in the page where you requested it.\n\n${value}\n\n${expiry}`;

  return Object.freeze({
    message: Object.freeze({
      from: sender,
      to: recipient,
      envelope: Object.freeze({ from: sender, to: recipient }),
      messageId,
      subject,
      text,
    } satisfies SendMailOptions),
    classify: createClassifier(sender, recipient, messageId),
  });
}

/** Use only a current, committed T98 dispatch snapshot and its exact private custody. */
export function prepareSigningMail(snapshot: unknown, material: unknown) {
  try {
    return buildSigningMail(snapshot, material);
  } catch {
    return undefined;
  }
}
