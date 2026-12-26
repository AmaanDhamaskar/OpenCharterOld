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

const idSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const timeSchema = z.int().nonnegative();
const encodedSecret = z.string().refine((value) => {
  if (value.length !== 43) return false;
  return Buffer.from(value, "base64url").toString("base64url") === value;
});
const codeSchema = z.string().length(8).regex(/^[0-9]{8}$/);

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
  invitationVerifier: encodedSecret,
});
const accessFields = Object.keys(accessSchema.shape);
const challengeFields = Object.keys(challengeSchema.shape);

export type GuestCredentialScope = Readonly<z.output<typeof scopeSchema>>;
export type GuestSessionContext = Readonly<z.output<typeof accessSchema>>;
export type GuestChallengeContext = Readonly<z.output<typeof challengeSchema>>;

type MacPurpose =
  | "invitation-signature"
  | "invitation-verifier"
  | "email-code"
  | "session";

function readFields(input: unknown, fields: readonly string[]) {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    throw new Error(invalidIssue);
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (
    (prototype !== null && prototype !== Object.prototype) ||
    Reflect.ownKeys(input).length !== fields.length
  ) {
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
  if (typeof credential !== "string" || credential.length !== sessionLength) {
    return undefined;
  }
  const [prefix, id, nonce, extra] = credential.split(".");
  if (
    prefix !== "gs1" ||
    extra !== undefined ||
    !idSchema.safeParse(id).success ||
    !encodedSecret.safeParse(nonce).success
  ) {
    return undefined;
  }
  return { id, nonce };
}

/** An untrusted locator for a lookup within the independently configured company. */
export function readGuestSessionId(credential: unknown): string | undefined {
  return parseSession(credential)?.id;
}

/** Worker-only. Load the dedicated deployment secret and pin its active version. */
export function loadGuestCredentials(keyVersion = 1) {
  const version = z.int().positive().safeParse(keyVersion);
  const configuredKey = process.env.APP_SIGNING_GUEST_KEY;
  if (
    !version.success ||
    !configuredKey ||
    configuredKey.length !== 44 ||
    !/^[A-Za-z0-9+/]{43}=$/.test(configuredKey)
  ) {
    throw new Error("Invalid guest credential key configuration.");
  }
  const activeKeyVersion = version.data;
  const keyBytes = Buffer.from(configuredKey, "base64");
  const key = (() => {
    try {
      if (keyBytes.toString("base64") !== configuredKey) {
        throw new Error("Invalid encoding.");
      }
      return createSecretKey(keyBytes);
    } catch {
      throw new Error("Invalid guest credential key configuration.");
    } finally {
      keyBytes.fill(0);
    }
  })();

  function mac(purpose: MacPurpose, ...fields: string[]) {
    const input = [
      "opencharter",
      "guest-credentials",
      formatVersion,
      activeKeyVersion,
      purpose,
      ...fields,
    ];
    return createHmac("sha256", key).update(input.join(":")).digest();
  }

  function matches(expected: Buffer, verifier: unknown) {
    const parsed = encodedSecret.safeParse(verifier);
    return (
      parsed.success &&
      timingSafeEqual(expected, Buffer.from(parsed.data, "base64url"))
    );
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

  function sessionMac(context: GuestSessionContext, id: string, nonce: string) {
    return mac(
      "session",
      scopeText(context.scope),
      context.challengeId,
      String(context.expiresAt),
      id,
      nonce,
    );
  }

  return {
    issueInvitation(scope: GuestCredentialScope, expiry: number, now: number) {
      try {
        const parsed = parseScope(scope);
        if (!active(timeSchema.parse(expiry), now)) {
          throw new Error(invalidIssue);
        }
        const nonce = randomBytes(secretBytes).toString("base64url");
        const claims = [
          "gi1",
          activeKeyVersion,
          scopeText(parsed),
          expiry,
          nonce,
        ].join(".");
        const tag = mac("invitation-signature", claims).toString("base64url");
        const verifier = mac("invitation-verifier", claims);
        return {
          credential: claims + "." + tag,
          verifier: verifier.toString("base64url"),
        };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    /** Authenticate the lookup scope against trusted deployment and flow settings. */
    verifyInvitation(
      credential: unknown,
      expectedCompanyId: string,
      expectedPurpose: GuestCredentialScope["purpose"],
      now: number,
    ) {
      try {
        if (
          typeof credential !== "string" ||
          credential.length > maxInvitationLength
        ) {
          return undefined;
        }
        const fields = credential.split(".");
        if (
          fields.length !== 11 ||
          fields[0] !== "gi1" ||
          fields[1] !== String(activeKeyVersion)
        ) {
          return undefined;
        }
        const [
          companyId,
          envelopeId,
          reviewRevisionId,
          assignmentId,
          purpose,
          attempt,
          expiry,
          nonce,
          tag,
        ] = fields.slice(2);
        const scope = scopeSchema.parse({
          companyId,
          envelopeId,
          reviewRevisionId,
          assignmentId,
          purpose,
          attemptId: attempt === "-" ? null : attempt,
        });
        const expiresAt = timeSchema.parse(Number(expiry));
        if (
          scope.companyId !== expectedCompanyId ||
          scope.purpose !== expectedPurpose ||
          String(expiresAt) !== expiry ||
          !active(expiresAt, now) ||
          !encodedSecret.safeParse(nonce).success
        ) {
          return undefined;
        }
        const claims = fields.slice(0, -1).join(".");
        if (!matches(mac("invitation-signature", claims), tag)) {
          return undefined;
        }
        const verifier = mac("invitation-verifier", claims);
        return { scope, expiresAt, verifier: verifier.toString("base64url") };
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
        return { code, verifier: codeMac(parsed, code).toString("base64url") };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    verifyCode(
      code: unknown,
      context: GuestChallengeContext,
      verifier: unknown,
      now: number,
    ) {
      try {
        const fields = readFields(context, challengeFields);
        const parsed = challengeSchema.parse(fields);
        return (
          active(parsed.expiresAt, now) &&
          matches(codeMac(parsed, codeSchema.parse(code)), verifier)
        );
      } catch {
        return false;
      }
    },

    issueSession(context: GuestSessionContext, now: number) {
      try {
        const parsed = accessSchema.parse(readFields(context, accessFields));
        assertLifetime(parsed.expiresAt, now, maxSessionLifetimeMs);
        const sessionId = randomUUID();
        const nonce = randomBytes(secretBytes).toString("base64url");
        const verifier = sessionMac(parsed, sessionId, nonce);
        return {
          credential: ["gs1", sessionId, nonce].join("."),
          sessionId,
          verifier: verifier.toString("base64url"),
        };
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
        const parsed = accessSchema.parse(readFields(context, accessFields));
        return (
          token !== undefined &&
          active(parsed.expiresAt, now) &&
          matches(sessionMac(parsed, token.id, token.nonce), verifier)
        );
      } catch {
        return false;
      }
    },
  };
}
