// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import type { SMTPConnectionCustomAuthContext } from "nodemailer/lib/smtp-connection";
import { z } from "zod";

export const signingSmtpAuthMethod = "X-SIGNING-PLAIN";

const authFailure = "Signing SMTP authentication failed";
const authPrefix = "AUTH PLAIN ";
const credentialLimit = 255;
const smtpLineLimit = 512 - 2; // Exclude CRLF.
const saslLimit = Math.floor((smtpLineLimit - authPrefix.length) / 4) * 3;

function ownValue(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null || types.isProxy(input)) {
    return undefined;
  }
  const property = Object.getOwnPropertyDescriptor(input, key);
  return property && Object.hasOwn(property, "value")
    ? (property.value as unknown)
    : undefined;
}

function boundedString(value: unknown, limit: number): string | undefined {
  return typeof value === "string" && value.length <= limit ? value : undefined;
}

const credentialSchema = z
  .string()
  .min(1)
  .refine((value) => {
    if (value.includes("\0")) return false;
    const bytes = Buffer.from(value, "utf8");
    return bytes.length <= credentialLimit && bytes.toString("utf8") === value;
  });
const credentialsSchema = z
  .strictObject({ user: credentialSchema, pass: credentialSchema })
  .refine(({ user, pass }) => {
    return Buffer.byteLength(user) + Buffer.byteLength(pass) + 2 <= saslLimit;
  });
const responseSchema = z.string().refine((value) => {
  return (
    value.startsWith("235 ") &&
    Buffer.byteLength(value) <= smtpLineLimit &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value.replaceAll("\t", ""))
  );
});
const completionSchema = z.strictObject({
  status: z.literal(235),
  response: responseSchema,
});

// The transport must check the pair before creating its login settings.
export function readSigningSmtpCredentials(user: unknown, pass: unknown) {
  const parsed = credentialsSchema.safeParse({
    user: boundedString(user, credentialLimit),
    pass: boundedString(pass, credentialLimit),
  });
  return parsed.success ? parsed.data : undefined;
}

function advertisesPlain(methods: unknown): boolean {
  if (types.isProxy(methods) || !Array.isArray(methods) || methods.length > 4) {
    return false;
  }
  for (let index = 0; index < methods.length; index++) {
    if (ownValue(methods, String(index)) === "PLAIN") return true;
  }
  return false;
}

function exactCompletion(reply: unknown): boolean {
  const status = ownValue(reply, "status");
  return completionSchema.safeParse({
    status: typeof status === "number" ? status : undefined,
    response: boundedString(ownValue(reply, "response"), smtpLineLimit),
  }).success;
}

function deny(context: SMTPConnectionCustomAuthContext): void {
  const error = new Error(authFailure);
  // The pin decorates this Error in place before calling the login callback.
  // Discard the reply-derived fields and keep the server text out of the message.
  const discard = { set() {} };
  Object.defineProperties(error, {
    message: { get: () => authFailure, ...discard },
    response: discard,
    responseCode: discard,
    command: discard,
    permanent: discard,
  });
  try {
    context.reject(error);
  } catch {
    // A failing callback supplies no authentication evidence.
  }
}

interface SigningSmtpAuthConnection {
  hasVerifiedTls(): boolean;
  // Arm a fresh observation of this exact command, without CRLF, on the
  // verified socket. Its check starts false and confirms a reply only if the
  // complete write preceded all of that reply's bytes on the same socket.
  observeAuthWrite(command: string): () => boolean;
}

// Allocate this handler once per connection, independently of the login context.
export function createSigningSmtpAuth(
  connection: SigningSmtpAuthConnection,
  signal: AbortSignal,
): (context: SMTPConnectionCustomAuthContext) => void {
  let started = false;
  const seen = new WeakSet<SMTPConnectionCustomAuthContext>();

  return (context) => {
    if (seen.has(context)) return;
    seen.add(context);
    if (started) {
      deny(context);
      return;
    }
    started = true;

    let settled = false;
    const settle = (success: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      let verified = false;
      try {
        verified = success && connection.hasVerifiedTls() === true;
      } catch {
        // Treat an unavailable TLS check as a refusal.
      }
      if (!verified || signal.aborted) {
        deny(context);
        return;
      }
      try {
        context.resolve();
      } catch {
        // Do not forward a callback exception or attempt a second settlement.
      }
    };
    const abort = () => settle(false);

    try {
      if (
        signal.aborted ||
        connection.hasVerifiedTls() !== true ||
        ownValue(context, "method") !== signingSmtpAuthMethod ||
        !advertisesPlain(ownValue(context, "authMethods"))
      ) {
        return settle(false);
      }
      const auth = ownValue(context, "auth");
      const credentials = ownValue(auth, "credentials");
      const eligible = readSigningSmtpCredentials(
        ownValue(credentials, "user"),
        ownValue(credentials, "pass"),
      );
      if (!eligible) return settle(false);

      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) return settle(false);

      const initial = Buffer.from(
        "\0" + eligible.user + "\0" + eligible.pass,
        "utf8",
      ).toString("base64");
      const command = authPrefix + initial;
      const authWritePrecedesReply = connection.observeAuthWrite(command);
      if (
        typeof authWritePrecedesReply !== "function" ||
        authWritePrecedesReply() !== false
      ) {
        return settle(false);
      }
      if (settled) return;

      let dispatching = true;
      let accepted: boolean | undefined;
      context.sendCommand(command, (error, reply) => {
        if (settled || accepted !== undefined) return;
        accepted = false;
        try {
          accepted =
            error === null &&
            authWritePrecedesReply() === true &&
            exactCompletion(reply);
        } catch {
          // An unavailable write observation supplies no evidence.
        }
        if (!dispatching) settle(accepted);
      });
      dispatching = false;
      if (accepted !== undefined) settle(accepted);
    } catch {
      settle(false);
    }
  };
}
