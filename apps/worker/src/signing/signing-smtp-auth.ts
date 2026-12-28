// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import type { SMTPConnectionCustomAuthContext } from "nodemailer/lib/smtp-connection";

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

function eligibleCredential(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > credentialLimit ||
    value.includes("\0")
  ) {
    return false;
  }
  const bytes = Buffer.from(value, "utf8");
  return bytes.length <= credentialLimit && bytes.toString("utf8") === value;
}

// The transport must check the pair before creating its login settings.
export function readSigningSmtpCredentials(user: unknown, pass: unknown) {
  if (
    !eligibleCredential(user) ||
    !eligibleCredential(pass) ||
    Buffer.byteLength(user) + Buffer.byteLength(pass) + 2 > saslLimit
  ) {
    return undefined;
  }
  return { user, pass };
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
  const response = ownValue(reply, "response");
  return (
    ownValue(reply, "status") === 235 &&
    typeof response === "string" &&
    response.length <= smtpLineLimit &&
    Buffer.byteLength(response) <= smtpLineLimit &&
    response.startsWith("235 ") &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(response.replaceAll("\t", ""))
  );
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

// Allocate this handler once per connection. The private caller supplies a
// live TLS check bound to that connection, independently of the login context.
export function createSigningSmtpAuth(
  hasVerifiedTls: () => boolean,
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
        verified = success && hasVerifiedTls() === true;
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
        hasVerifiedTls() !== true ||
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
      let dispatching = true;
      let accepted: boolean | undefined;
      context.sendCommand(authPrefix + initial, (error, reply) => {
        if (settled || accepted !== undefined) return;
        accepted = error === null && exactCompletion(reply);
        if (!dispatching) settle(accepted);
      });
      dispatching = false;
      if (accepted !== undefined) settle(accepted);
    } catch {
      settle(false);
    }
  };
}
