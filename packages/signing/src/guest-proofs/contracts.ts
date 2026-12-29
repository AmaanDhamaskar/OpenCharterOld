// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";

export const bindingWindow = 15 * 60 * 1000;
export const verificationWindow = 10 * 60 * 1000;
export const secretBytes = 32;

export function closed<Shape extends z.ZodRawShape>(shape: Shape) {
  const keys = Object.keys(shape);
  return z.preprocess((value) => {
    if (value === null || typeof value !== "object" || types.isProxy(value)) {
      return undefined;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (
      (prototype !== null && prototype !== Object.prototype) ||
      Reflect.ownKeys(value).length !== keys.length
    ) {
      return undefined;
    }
    const fields: Record<string, unknown> = {};
    for (const key of keys) {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value")) {
        return undefined;
      }
      fields[key] = field.value;
    }
    return fields;
  }, z.strictObject(shape));
}

export const id = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const flowId = id.regex(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/,
);
export const time = z.int().nonnegative();
export const generation = z.int().min(1).max(0xffff_ffff);
export const family = z.enum(["signer", "viewer"]);

export const digest = z
  .string()
  .length(43)
  .refine((value) => {
    if (value.length !== 43) return false;
    const bytes = Buffer.from(value, "base64url");
    return (
      bytes.length === secretBytes && bytes.toString("base64url") === value
    );
  });

export const origin = z
  .string()
  .max(512)
  .refine((value) => {
    if (value.length > 512 || !value.startsWith("https://")) return false;
    try {
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  });

export const configuration = closed({
  companyId: id,
  origin,
  keyGeneration: generation,
});

const anchorShape = {
  companyId: id,
  origin,
  family,
  flowId,
  keyGeneration: generation,
  bindingGeneration: z.literal(1),
  startedAt: time,
  expiresAt: time,
};

function hasBindingLifetime(value: { startedAt: number; expiresAt: number }) {
  return value.expiresAt - value.startedAt === bindingWindow;
}

export const anchor = closed(anchorShape).refine(hasBindingLifetime);

export const binding = closed({
  ...anchorShape,
  cookieVerifier: digest,
  tabVerifier: digest,
}).refine(hasBindingLifetime);

const scope = closed({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  assignmentId: id,
  purpose: z.enum(["sign", "view", "final-confirmation"]),
  attemptId: id.nullable(),
}).refine(
  (value) =>
    (value.purpose === "final-confirmation") === (value.attemptId !== null),
);

export const challenge = closed({
  scope,
  invitationId: id,
  invitationVerifier: digest,
  invitationExpiresAt: time,
  challengeId: id,
  issuedAt: time,
  expiresAt: time,
}).refine(
  (value) =>
    value.expiresAt > value.issuedAt &&
    value.expiresAt - value.issuedAt <= verificationWindow,
);

const initial = closed({
  stage: z.literal("redeem"),
  flowId,
  generation: z.literal(1),
  issuedAt: time,
  expiresAt: time,
});

export const codeEntry = closed({
  stage: z.literal("code"),
  flowId,
  generation: generation.min(2),
  issuedAt: time,
  expiresAt: time,
  challenge,
});

const stage = z.union([initial, codeEntry]);

export const current = z.union([
  closed({
    context: initial,
    redeem: digest,
    continue: digest,
    logout: digest,
  }),
  closed({
    context: codeEntry,
    verify: digest,
    resend: digest,
    continue: digest,
    logout: digest,
  }),
]);

export const retained = closed({
  source: stage,
  verifier: digest,
  resultInvitationId: id,
  resultChallengeId: id,
  firstResultGeneration: generation.min(2),
  expiresAt: time,
});

export const live = closed({
  expiresAt: time,
  challenge: closed({
    id,
    state: z.enum(["pending", "exhausted", "retired"]),
  }).nullable(),
});

export const request = closed({
  origin,
  flowId,
  challengeId: id.nullable(),
  cookie: z.string().length(84),
  tab: z.string().length(47),
  proof: z.string().length(47),
});

export const ordinaryCommand = z.enum(["redeem", "verify", "resend", "logout"]);

export type Anchor = z.output<typeof anchor>;
export type Binding = z.output<typeof binding>;
export type Configuration = z.output<typeof configuration>;
export type Family = z.output<typeof family>;
export type Challenge = z.output<typeof challenge>;
export type Stage = z.output<typeof stage>;
export type Current = z.output<typeof current>;
export type Retained = z.output<typeof retained>;
export type Live = z.output<typeof live>;
export type OrdinaryCommand = z.output<typeof ordinaryCommand>;
export type ProofRequest = z.output<typeof request>;

export function readCookie(value: unknown) {
  if (typeof value !== "string" || value.length !== 84) return undefined;
  const [prefix, id, secret, extra] = value.split(".");
  if (prefix !== "gb1" || extra !== undefined || !flowId.safeParse(id).success)
    return undefined;
  return digest.safeParse(secret).success ? { id, secret } : undefined;
}

export function readProof(value: string, prefix: "gt1" | "gc1") {
  if (value.startsWith(prefix + ".")) {
    const secret = value.slice(4);
    if (digest.safeParse(secret).success) return secret;
  }
  return undefined;
}

export function invitationFields(value: Challenge) {
  const { scope } = value;
  return [
    scope.companyId,
    scope.envelopeId,
    scope.reviewRevisionId,
    scope.assignmentId,
    scope.purpose,
    scope.attemptId,
    value.invitationId,
    value.invitationVerifier,
    value.invitationExpiresAt,
  ];
}

export function challengeFields(value: Challenge) {
  return [
    ...invitationFields(value),
    value.challengeId,
    value.issuedAt,
    value.expiresAt,
  ];
}
