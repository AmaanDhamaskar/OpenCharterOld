// SPDX-License-Identifier: AGPL-3.0-or-later

import { domainToASCII } from "node:url";
import { types } from "node:util";
import { z } from "zod";
import { signingMailboxSchema } from "../../../../packages/signing/src/signing-mailbox.ts";

const dispatchLimitMs = 30_000;
const invitationLimitMs = 24 * 60 * 60 * 1000;
const codeLimitMs = 10 * 60 * 1000;
const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const canonical32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

const id = z
  .string()
  .length(36)
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const time = z.int().nonnegative().max(8_640_000_000_000_000);
const kind = z.enum(["invitation", "code"]);
const purpose = z.enum(["sign", "view", "final-confirmation"]);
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
  origin: z.string().max(300),
  sender: mailbox,
  reviewedRecipient: mailbox,
  messageId: z.string().max(291),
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
  value: z.string().max(329),
});

const ehloLimit = 128;
const ehloLine = z
  .string()
  .max(510)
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
  response: z.string().max(8192),
  envelope: smtpEnvelope,
  messageId: z.string().max(291),
  envelopeTime: z.int().nonnegative(),
  messageTime: z.int().nonnegative(),
  messageSize: z.int().positive(),
  ehlo: z.array(ehloLine).min(1).max(ehloLimit).optional(),
  serverMessageId: z
    .string()
    .max(510)
    .regex(/^<[^<>@\s]+@[^<>@\s]+>$/)
    .optional(),
});

const dispatchFields = Object.keys(dispatch.shape);
const scopeFields = Object.keys(scope.shape);
const custodyFields = Object.keys(custody.shape);
const resultFields = Object.keys(smtpResult.shape);
const envelopeFields = Object.keys(smtpEnvelope.shape);

type Dispatch = z.infer<typeof dispatch>;
type MailOutcome = "accepted" | "unknown";

function ownValue(input: object, key: string) {
  const property = Object.getOwnPropertyDescriptor(input, key);
  return property?.enumerable && Object.hasOwn(property, "value")
    ? (property.value as unknown)
    : undefined;
}

function readRecord(input: unknown, allowed: readonly string[]) {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return undefined;

  const keys = Reflect.ownKeys(input);
  if (keys.length > allowed.length) return undefined;
  const record: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) return undefined;
    const value = ownValue(input, key);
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

function readStringArray(value: unknown, limit: number) {
  if (
    typeof value !== "object" ||
    value === null ||
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > limit ||
    Reflect.ownKeys(value).length !== value.length + 1
  ) {
    return undefined;
  }
  const array: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const entry = ownValue(value, String(index));
    if (typeof entry !== "string") return undefined;
    array.push(entry);
  }
  return array;
}

function isFinalAcceptance(reply: string, ehlo: readonly string[] | undefined) {
  const requiresStatus = ehlo?.some((line) =>
    /^ENHANCEDSTATUSCODES(?: |$)/i.test(line),
  );
  const lines = reply.split("\n");
  let firstStatus: string | undefined;
  for (const [index, line] of lines.entries()) {
    const final = index === lines.length - 1;
    const format = final ? /^250(?: [ -~]+)?$/ : /^250-[ -~]*$/;
    if (line.length > 510 || !format.test(line)) return false;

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
    const result = readRecord(info, resultFields);
    // Keep non-string values out of Zod's checked response field.
    if (!result || typeof result.response !== "string") return "unknown";
    const envelope = readRecord(result.envelope, envelopeFields);
    if (!envelope) return "unknown";

    // An accepted single recipient cannot produce rejectedErrors.
    // Keep malformed EHLO evidence distinct from an absent field.
    const parsed = smtpResult.safeParse({
      ...result,
      accepted: readStringArray(result.accepted, 1),
      rejected: readStringArray(result.rejected, 0),
      envelope: { ...envelope, to: readStringArray(envelope.to, 1) },
      ehlo:
        "ehlo" in result
          ? (readStringArray(result.ehlo, ehloLimit) ?? null)
          : undefined,
    });
    if (!parsed.success) return "unknown";
    const observed = parsed.data;
    if (!isFinalAcceptance(observed.response, observed.ehlo)) return "unknown";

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
  };
}

/** Use only a current, committed T98 dispatch snapshot and its exact private custody. */
export function prepareSigningMail(snapshot: unknown, material: unknown) {
  const record = readRecord(snapshot, dispatchFields);
  if (!record) return undefined;
  const parsed = dispatch.safeParse({
    ...record,
    scope: readRecord(record.scope, scopeFields),
  });
  const held = custody.safeParse(readRecord(material, custodyFields));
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
    }),
    classify: createClassifier(sender, recipient, messageId),
  });
}
