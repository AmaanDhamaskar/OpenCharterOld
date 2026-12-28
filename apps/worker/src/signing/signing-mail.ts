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

const dispatchFields = Object.keys(dispatch.shape);
const scopeFields = Object.keys(scope.shape);
const custodyFields = Object.keys(custody.shape);
const resultFields = [
  "accepted",
  "rejected",
  "rejectedErrors",
  "response",
  "envelope",
  "messageId",
  "envelopeTime",
  "messageTime",
  "messageSize",
  "ehlo",
  "serverMessageId",
];
const envelopeFields = ["from", "to"];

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

function readArray(value: unknown, limit: number) {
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
  const array: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const entry = ownValue(value, String(index));
    if (entry === undefined) return undefined;
    array.push(entry);
  }
  return array;
}

function whole(value: unknown, minimum: number): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= minimum
  );
}

function isFinalAcceptance(reply: unknown) {
  if (typeof reply !== "string" || reply.length > 8192) return false;
  const lines = reply.split("\n");
  return lines.every((line, index) => {
    const final = index === lines.length - 1;
    const format = final ? /^250(?: [ -~]+)?$/ : /^250-[ -~]*$/;
    // Enhanced 4.x.x and 5.x.x statuses contradict a successful completion.
    return (
      line.length <= 510 &&
      format.test(line) &&
      !/^[45]\.\d{1,3}\.\d{1,3}(?: |$)/.test(line.slice(4))
    );
  });
}

function createClassifier(
  sender: string,
  recipient: string,
  messageId: string,
) {
  return (error: unknown, info: unknown): MailOutcome => {
    if (error !== null) return "unknown";
    const result = readRecord(info, resultFields);
    const envelope = readRecord(result?.envelope, envelopeFields);
    if (
      !result ||
      result.messageId !== messageId ||
      envelope?.from !== sender ||
      readArray(envelope.to, 1)?.[0] !== recipient ||
      readArray(result.accepted, 1)?.[0] !== recipient ||
      readArray(result.rejected, 0)?.length !== 0 ||
      !isFinalAcceptance(result.response) ||
      !whole(result.envelopeTime, 0) ||
      !whole(result.messageTime, 0) ||
      !whole(result.messageSize, 1)
    ) {
      return "unknown";
    }

    if (
      "rejectedErrors" in result &&
      readArray(result.rejectedErrors, 0)?.length !== 0
    ) {
      return "unknown";
    }
    if ("ehlo" in result) {
      const ehlo = readArray(result.ehlo, 128);
      if (
        !ehlo ||
        !ehlo.every((line) => typeof line === "string" && line.length <= 510)
      ) {
        return "unknown";
      }
    }
    if (
      "serverMessageId" in result &&
      (typeof result.serverMessageId !== "string" ||
        result.serverMessageId.length > 510)
    ) {
      return "unknown";
    }
    return "accepted";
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
