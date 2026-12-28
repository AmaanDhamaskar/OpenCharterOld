// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createHmac,
  createSecretKey,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { types } from "node:util";
import { z } from "zod";

const formatVersion = 1;
const secretBytes = 32;
const maxInvitationLength = 329; // Includes two 16-digit safe integers.
const sessionLength = 84;
const maxCodeLifetimeMs = 10 * 60 * 1000;
const maxSessionLifetimeMs = 15 * 60 * 1000;
const invalidIssue = "Unable to issue guest credential.";
const invalidKey = "Invalid guest credential key configuration.";
const keyEncoding = /^[A-Za-z0-9+/]{43}=$/;

const idSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const timeSchema = z.int().nonnegative();
const keyVersionSchema = z.int().positive();
const encoded32 = z.string().refine(isCanonicalCredentialEncoding);
const codeLengthSchema = z.string().length(8);
const codeSchema = codeLengthSchema.regex(/^[0-9]{8}$/);

const initialScopeSchema = z.strictObject({
  companyId: idSchema,
  envelopeId: idSchema,
  reviewRevisionId: idSchema,
  assignmentId: idSchema,
  purpose: z.enum(["sign", "view"]),
  attemptId: z.null(),
});
const scopeSchema = z.discriminatedUnion("purpose", [
  initialScopeSchema,
  initialScopeSchema.extend({
    purpose: z.literal("final-confirmation"),
    attemptId: idSchema,
  }),
]);
const scopeFields = Object.keys(initialScopeSchema.shape);
const accessSchema = z.strictObject({
  scope: z.unknown().transform(parseScope),
  challengeId: idSchema,
  expiresAt: timeSchema,
});
const challengeSchema = accessSchema.extend({
  invitationVerifier: encoded32,
});
const accessFields = Object.keys(accessSchema.shape);
const challengeFields = Object.keys(challengeSchema.shape);

export type GuestCredentialScope = Readonly<z.output<typeof scopeSchema>>;
export type GuestSessionContext = Readonly<z.output<typeof accessSchema>>;
export type GuestChallengeContext = Readonly<z.output<typeof challengeSchema>>;

type MacPurpose = "invite-sign" | "invite-store" | "email-code" | "session";
type SessionToken = { id: string; nonce: string };
type GuestCodeComparison = "equal" | "unequal" | "rejected";

function isCanonicalCredentialEncoding(value: string): boolean {
  if (value.length !== 43) return false;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === secretBytes && bytes.toString("base64url") === value;
}

function readFields(input: unknown, fields: readonly string[]) {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    throw new Error(invalidIssue);
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  const isPlain = prototype === null || prototype === Object.prototype;
  if (!isPlain || Reflect.ownKeys(input).length !== fields.length) {
    throw new Error(invalidIssue);
  }

  return Object.fromEntries(
    fields.map((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error(invalidIssue);
      }
      return [field, descriptor.value];
    }),
  );
}

function parseScope(input: unknown) {
  return scopeSchema.parse(readFields(input, scopeFields));
}

function scopeText(scope: GuestCredentialScope) {
  return [
    scope.companyId,
    scope.envelopeId,
    scope.reviewRevisionId,
    scope.assignmentId,
    scope.purpose,
    scope.attemptId ?? "-",
  ].join(".");
}

function active(expiresAt: number, now: number): boolean {
  return timeSchema.parse(now) < expiresAt;
}

function assertLifetime(expiresAt: number, now: number, maxAgeMs: number) {
  if (!active(expiresAt, now) || expiresAt - now > maxAgeMs) {
    throw new Error(invalidIssue);
  }
}

function parseSession(credential: unknown) {
  if (typeof credential !== "string") return undefined;
  if (credential.length !== sessionLength) return undefined;
  const fields = credential.split(".");
  if (fields.length !== 3 || fields[0] !== "gs1") return undefined;
  const id = fields[1];
  const nonce = fields[2];
  if (!idSchema.safeParse(id).success) return undefined;
  if (!encoded32.safeParse(nonce).success) return undefined;
  return { id, nonce };
}

/** An untrusted locator for a lookup in the configured company. */
export function readGuestSessionId(credential: unknown) {
  return parseSession(credential)?.id;
}

function readKey(configuredKey: string) {
  const keyBytes = Buffer.from(configuredKey, "base64");
  try {
    if (keyBytes.toString("base64") !== configuredKey) {
      throw new Error(invalidKey);
    }
    return createSecretKey(keyBytes);
  } catch {
    throw new Error(invalidKey);
  } finally {
    keyBytes.fill(0);
  }
}

/** Load a dedicated deployment key in the worker. */
export function loadGuestCredentials(keyVersion = 1) {
  const version = keyVersionSchema.safeParse(keyVersion);
  const secret = process.env.APP_SIGNING_GUEST_KEY;
  if (!version.success || !secret || secret.length !== 44) {
    throw new Error(invalidKey);
  }
  if (!keyEncoding.test(secret)) throw new Error(invalidKey);
  const key = readKey(secret);
  const activeKeyVersion = version.data;
  const domain = ["opencharter", "guest-credentials", formatVersion];
  const prefix = [...domain, activeKeyVersion].join(":");

  function mac(purpose: MacPurpose, ...fields: string[]) {
    const input = [prefix, purpose, ...fields].join(":");
    return createHmac("sha256", key).update(input).digest();
  }

  function matches(expected: Buffer, verifier: unknown) {
    const actual = Buffer.from(encoded32.parse(verifier), "base64url");
    return timingSafeEqual(expected, actual);
  }

  function codeMac(context: GuestChallengeContext, code: string) {
    return mac(
      "email-code",
      scopeText(context.scope),
      context.challengeId,
      context.invitationVerifier,
      String(context.expiresAt),
      code,
    );
  }

  /** Use the trusted context and verifier of the same locked challenge. */
  function compareCode(
    code: unknown,
    context: GuestChallengeContext,
    verifier: unknown,
    now: number,
  ): GuestCodeComparison {
    try {
      const fields = readFields(context, challengeFields);
      const parsed = challengeSchema.parse(fields);
      if (!active(parsed.expiresAt, now)) return "rejected";
      const expected = codeMac(parsed, codeSchema.parse(code));
      return matches(expected, verifier) ? "equal" : "unequal";
    } catch {
      return "rejected";
    }
  }

  function sessionMac(context: GuestSessionContext, token: SessionToken) {
    return mac(
      "session",
      scopeText(context.scope),
      context.challengeId,
      String(context.expiresAt),
      token.id,
      token.nonce,
    );
  }

  return {
    issueInvitation(scope: GuestCredentialScope, end: number, now: number) {
      try {
        const parsed = parseScope(scope);
        if (!active(timeSchema.parse(end), now)) {
          throw new Error(invalidIssue);
        }
        const nonce = randomBytes(secretBytes).toString("base64url");
        const header = ["gi1", activeKeyVersion, scopeText(parsed)];
        const claims = [...header, end, nonce].join(".");
        const tag = mac("invite-sign", claims).toString("base64url");
        const verifier = mac("invite-store", claims).toString("base64url");
        return { credential: claims + "." + tag, verifier };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    /** Prove the lookup scope against trusted company and flow settings. */
    verifyInvitation(
      credential: unknown,
      expectedCompanyId: string,
      expectedPurpose: GuestCredentialScope["purpose"],
      now: number,
    ) {
      try {
        if (typeof credential !== "string") return undefined;
        if (credential.length > maxInvitationLength) return undefined;
        const fields = credential.split(".");
        if (fields.length !== 11 || fields[0] !== "gi1") return undefined;
        if (fields[1] !== String(activeKeyVersion)) return undefined;

        const attempt = fields[7];
        const scope = scopeSchema.parse({
          companyId: fields[2],
          envelopeId: fields[3],
          reviewRevisionId: fields[4],
          assignmentId: fields[5],
          purpose: fields[6],
          attemptId: attempt === "-" ? null : attempt,
        });
        if (scope.companyId !== expectedCompanyId) return undefined;
        if (scope.purpose !== expectedPurpose) return undefined;
        const expiresAt = timeSchema.parse(Number(fields[8]));
        if (String(expiresAt) !== fields[8]) return undefined;
        if (!active(expiresAt, now)) return undefined;
        if (!encoded32.safeParse(fields[9]).success) return undefined;
        const tag = fields[10];
        const claims = fields.slice(0, -1).join(".");
        if (!matches(mac("invite-sign", claims), tag)) {
          return undefined;
        }
        const verifier = mac("invite-store", claims).toString("base64url");
        return { scope, expiresAt, verifier };
      } catch {
        return undefined;
      }
    },

    issueCode(context: GuestChallengeContext, now: number) {
      try {
        const fields = readFields(context, challengeFields);
        const parsed = challengeSchema.parse(fields);
        assertLifetime(parsed.expiresAt, now, maxCodeLifetimeMs);
        const code = String(randomInt(100_000_000)).padStart(8, "0");
        const verifier = codeMac(parsed, code).toString("base64url");
        return { code, verifier };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    compareCode,

    verifyCode(
      code: unknown,
      context: GuestChallengeContext,
      verifier: unknown,
      now: number,
    ) {
      return compareCode(code, context, verifier, now) === "equal";
    },

    issueSession(context: GuestSessionContext, now: number) {
      try {
        const fields = readFields(context, accessFields);
        const parsed = accessSchema.parse(fields);
        assertLifetime(parsed.expiresAt, now, maxSessionLifetimeMs);
        const sessionId = randomUUID();
        const nonce = randomBytes(secretBytes).toString("base64url");
        const token = { id: sessionId, nonce };
        const credential = ["gs1", sessionId, nonce].join(".");
        const verifier = sessionMac(parsed, token).toString("base64url");
        return { credential, sessionId, verifier };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    verifySession(
      credential: unknown,
      context: GuestSessionContext,
      verifier: unknown,
      now: number,
    ) {
      try {
        const token = parseSession(credential);
        if (!token) return false;
        const fields = readFields(context, accessFields);
        const parsed = accessSchema.parse(fields);
        if (!active(parsed.expiresAt, now)) return false;
        const expected = sessionMac(parsed, token);
        return matches(expected, verifier);
      } catch {
        return false;
      }
    },
  };
}
