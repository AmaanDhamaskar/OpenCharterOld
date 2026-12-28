// SPDX-License-Identifier: AGPL-3.0-or-later

import { setImmediate } from "node:timers/promises";
import type { NodemailerError, SMTPTransportOptions } from "nodemailer";
import SMTPConnection, {
  type SMTPConnectionCustomAuthCommandCallback,
  type SMTPConnectionCustomAuthContext,
  type SMTPConnectionCustomAuthResponse,
} from "nodemailer/lib/smtp-connection";
import SMTPTransport from "nodemailer/lib/smtp-transport";
import { describe, expect, it } from "vitest";
import {
  createSigningSmtpAuth,
  readSigningSmtpCredentials,
  signingSmtpAuthMethod,
} from "./signing-smtp-auth.ts";

const user = "fixture-user";
const pass = "fixture-é";
const failure = "Signing SMTP authentication failed";

function matchesCommand(command: string, login = user, password = pass) {
  return (
    command ===
    "AUTH PLAIN " +
      Buffer.from("\0" + login + "\0" + password, "utf8").toString("base64")
  );
}

function reply(response = "235 2.7.0 complete", status = 235) {
  return { command: "", response, status, text: "" };
}

function closed(error: Error | string | undefined) {
  return (
    error instanceof Error &&
    error.message === failure &&
    !("cause" in error) &&
    !("response" in error && error.response !== undefined) &&
    !("command" in error && error.command !== undefined)
  );
}

function fixture(hasVerifiedTls = () => true, login = user, password = pass) {
  const abort = new AbortController();
  const handler = createSigningSmtpAuth(hasVerifiedTls, abort.signal);
  const commands = { count: 0, matched: false };
  const calls = { resolved: 0, denied: 0, closed: false };
  let done: SMTPConnectionCustomAuthCommandCallback | undefined;

  function sendCommand(
    command: string,
  ): Promise<SMTPConnectionCustomAuthResponse>;
  function sendCommand(
    command: string,
    callback: SMTPConnectionCustomAuthCommandCallback,
  ): void;
  function sendCommand(
    command: string,
    callback?: SMTPConnectionCustomAuthCommandCallback,
  ): Promise<SMTPConnectionCustomAuthResponse> | void {
    if (!callback) throw new Error("Unexpected promise-based command.");
    commands.count++;
    commands.matched = matchesCommand(command, login, password);
    done = callback;
  }

  const context: SMTPConnectionCustomAuthContext = {
    auth: { credentials: { user: login, pass: password } },
    method: signingSmtpAuthMethod,
    authMethods: ["PLAIN", "LOGIN"],
    extensions: [],
    maxAllowedSize: false,
    sendCommand,
    resolve: () => calls.resolved++,
    reject: (error) => {
      calls.denied++;
      calls.closed = closed(error);
    },
  };

  return {
    abort,
    calls,
    commands,
    context,
    start() {
      try {
        expect(handler(context)).toBeUndefined();
      } catch {
        throw new Error("The handler did not return void without throwing.");
      }
    },
    respond(data = reply(), error: Error | null = null) {
      if (!done) throw new Error("No pending authentication callback.");
      try {
        done(error, data);
      } catch {
        throw new Error("Authentication callback threw.");
      }
    },
  };
}

describe("private signing SMTP authentication", () => {
  it("sends one PLAIN initial response and waits for the callback", () => {
    const f = fixture();
    f.start();
    f.start();
    expect(f.commands).toEqual({ count: 1, matched: true });
    expect(f.calls).toEqual({ resolved: 0, denied: 0, closed: false });
    f.respond();
    f.respond(reply("535 denied", 535));
    f.abort.abort();
    f.start();
    expect(f.commands.count).toBe(1);
    expect(f.calls).toEqual({ resolved: 1, denied: 0, closed: false });
  });

  it("requires the exact method, PLAIN advertisement and verified TLS", () => {
    const plaintext = fixture(() => false);
    const missing = fixture();
    missing.context.authMethods = ["LOGIN", "CRAM-MD5"];
    const partial = fixture();
    partial.context.authMethods = ["XPLAIN", "plain"];
    const wrong = fixture();
    wrong.context.method = "PLAIN";
    for (const f of [plaintext, missing, partial, wrong]) {
      f.start();
      expect(f.commands.count).toBe(0);
      expect(f.calls).toEqual({ resolved: 0, denied: 1, closed: true });
    }
  });

  it("rejects invalid SASL fields before the command", () => {
    const invalidFields = [
      undefined,
      null,
      false,
      1,
      {},
      "",
      "\0",
      "has\0separator",
      "\uD800",
      "a".repeat(256),
      "é".repeat(128),
    ];
    for (const field of invalidFields) {
      for (const credentials of [
        { user: field, pass },
        { user, pass: field },
      ]) {
        const f = fixture();
        Object.defineProperty(f.context.auth, "credentials", {
          value: credentials,
        });
        f.start();
        expect(f.commands.count).toBe(0);
        expect(f.calls).toEqual({ resolved: 0, denied: 1, closed: true });
      }
    }
  });

  it("bounds each UTF-8 field and the combined encoded command", () => {
    const maxUser = "é".repeat(127) + "a";
    const maxPass = "p".repeat(115);
    const withinLimit = readSigningSmtpCredentials(maxUser, maxPass);
    const beyondLimit = readSigningSmtpCredentials(maxUser, maxPass + "p");
    expect(withinLimit !== undefined).toBe(true);
    expect(beyondLimit === undefined).toBe(true);
    const fit = fixture(() => true, maxUser, maxPass);
    fit.start();
    expect(fit.commands).toEqual({ count: 1, matched: true });
    fit.respond();
    expect(fit.calls.resolved).toBe(1);

    const long = fixture();
    long.context.auth.credentials = { user: maxUser, pass: maxPass + "p" };
    long.start();
    expect(long.commands.count).toBe(0);
    expect(long.calls).toEqual({ resolved: 0, denied: 1, closed: true });
  });

  it("ignores accessors and proxy traps in credentials and responses", () => {
    let invoked = false;
    const getter = () => {
      invoked = true;
      throw new Error("Unexpected fixture getter.");
    };
    const credentials = fixture();
    Object.defineProperty(credentials.context.auth.credentials, "user", {
      get: getter,
    });
    credentials.start();
    expect(credentials.commands.count).toBe(0);
    expect(credentials.calls.closed).toBe(true);

    const f = fixture();
    f.start();
    f.respond(new Proxy(reply(), { getOwnPropertyDescriptor: getter }));
    expect(invoked).toBe(false);
    expect(f.calls).toEqual({ resolved: 0, denied: 1, closed: true });
  });

  it("rejects wrong codes, formats, bounds and callback errors", () => {
    for (const data of [
      reply("250 other success", 250),
      reply("334 continue", 334),
      reply("535 bad credentials", 535),
      reply("235 mismatched status", 250),
      reply("250 mismatched response"),
      reply("235"),
      reply("235\tbad separator"),
      reply(" 235 bad prefix"),
      reply("235-bad delimiter"),
      reply("235-first\r\n235 second"),
      reply("235 first\n235 second"),
      reply("235 first\r235 second"),
      reply("235 first\u2028second"),
      reply("235 " + "é".repeat(254)),
    ]) {
      const f = fixture();
      f.start();
      f.respond(data);
      f.respond();
      expect(f.commands.count).toBe(1);
      expect(f.calls).toEqual({ resolved: 0, denied: 1, closed: true });
    }

    const f = fixture();
    f.start();
    f.respond(reply(), new Error("Synthetic private callback error."));
    f.respond();
    expect(f.commands.count).toBe(1);
    expect(f.calls).toEqual({ resolved: 0, denied: 1, closed: true });
  });

  it("denies cancellation and lost TLS before admitting authentication", () => {
    const preAbort = fixture();
    preAbort.abort.abort();
    preAbort.start();
    expect(preAbort.commands.count).toBe(0);
    expect(preAbort.calls).toEqual({ resolved: 0, denied: 1, closed: true });

    const inFlight = fixture();
    inFlight.start();
    inFlight.abort.abort();
    inFlight.respond();
    expect(inFlight.commands.count).toBe(1);
    expect(inFlight.calls).toEqual({ resolved: 0, denied: 1, closed: true });

    let verified = true;
    const lost = fixture(() => verified);
    lost.start();
    verified = false;
    lost.respond();
    expect(lost.commands.count).toBe(1);
    expect(lost.calls).toEqual({ resolved: 0, denied: 1, closed: true });
  });

  it("closes transport faults and suppresses callback exceptions", () => {
    const broken = fixture();
    broken.context.sendCommand = () => {
      throw new Error("Synthetic private command error.");
    };
    broken.start();
    expect(broken.calls).toEqual({ resolved: 0, denied: 1, closed: true });

    const rejected = fixture(() => false);
    rejected.context.reject = () => {
      throw new Error("Synthetic private rejection error.");
    };
    rejected.start();
    expect(rejected.commands.count).toBe(0);

    const resolved = fixture();
    resolved.context.resolve = () => {
      resolved.calls.resolved++;
      throw new Error("Synthetic private resolution error.");
    };
    resolved.start();
    resolved.respond();
    resolved.respond();
    expect(resolved.calls).toEqual({ resolved: 1, denied: 0, closed: false });
  });
});

async function pinnedLogin(postTls: string, replyText: string) {
  const abort = new AbortController();
  let verified = false;
  const handler = createSigningSmtpAuth(() => verified, abort.signal);
  const options = {
    host: "relay.example",
    servername: "relay.example",
    port: 587,
    secure: false,
    requireTLS: true,
    ignoreTLS: false,
    opportunisticTLS: false,
    tls: { rejectUnauthorized: true },
    connectionTimeout: 1000,
    greetingTimeout: 1000,
    socketTimeout: 1000,
    pool: false,
    forceAuth: true,
    auth: { method: signingSmtpAuthMethod, user, pass },
    customAuth: { [signingSmtpAuthMethod]: handler },
    logger: false,
    debug: false,
    transactionLog: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  } satisfies SMTPTransportOptions;
  const transport = new SMTPTransport(options);
  // The published declarations omit these internal parser and I/O methods.
  const connection = new SMTPConnection(options) as SMTPConnection & {
    _upgradeConnection(
      callback: (error: Error | null, secured?: boolean) => void,
    ): void;
    _sendCommand(command: string): void;
    _onData(chunk: Buffer): void;
    _actionEHLO(response: string): void;
  };

  let startTls = 0;
  let freshEhlo = 0;
  let authCommands = 0;
  let exactCommand = false;
  // Drive the installed parser and login in memory.
  connection._upgradeConnection = (callback) => {
    verified = true;
    connection.secure = true;
    callback(null, true);
  };
  connection._sendCommand = (command) => {
    if (command === "STARTTLS") {
      startTls++;
    } else if (command.startsWith("EHLO ")) {
      freshEhlo++;
    } else {
      authCommands++;
      exactCommand = matchesCommand(command);
      connection._onData(Buffer.from(replyText + "\r\n"));
    }
  };
  connection._actionEHLO("250-relay.example\n250-AUTH PLAIN\n250 STARTTLS");
  connection._onData(Buffer.from("220 ready\r\n"));
  const postTlsReply = "250-relay.example\r\n250 " + postTls + "\r\n";
  connection._onData(Buffer.from(postTlsReply));
  const auth = transport.getAuth();
  const login = await new Promise<{ error: NodemailerError | null }>(
    (resolve) => {
      connection.login(auth || undefined, (error) => resolve({ error }));
    },
  );
  await setImmediate();
  const error = login.error;
  return {
    pinned:
      connection.version === "11.4.1" &&
      transport.version === "11.4.1[client:11.4.1]" &&
      transport.options.forceAuth === true &&
      auth !== false &&
      auth?.method === signingSmtpAuthMethod,
    upgraded: startTls === 1 && freshEhlo === 1 && verified,
    authenticated: connection.authenticated && error === null,
    denied:
      closed(error ?? undefined) &&
      error?.code === "EAUTH" &&
      error.responseCode === undefined &&
      error.permanent === undefined,
    authCommands,
    exactCommand,
  };
}

describe("installed Nodemailer SMTP login contract", () => {
  it("uses the exact private method after STARTTLS", async () => {
    const result = await pinnedLogin("AUTH PLAIN LOGIN", "235 2.7.0 ready");
    expect(result).toEqual({
      pinned: true,
      upgraded: true,
      authenticated: true,
      denied: false,
      authCommands: 1,
      exactCommand: true,
    });
  });

  it("denies login with PLAIN advertised only before TLS", async () => {
    const result = await pinnedLogin("AUTH LOGIN", "235 2.7.0 ready");
    expect(result).toEqual({
      pinned: true,
      upgraded: true,
      authenticated: false,
      denied: true,
      authCommands: 0,
      exactCommand: false,
    });
  });

  it("denies without raw reply fields or mechanism fallback", async () => {
    for (const response of [
      "250 2.0.0 wrong success",
      "334 continue",
      "535 fixture rejection",
      "235-first\r\n235 second",
    ]) {
      const result = await pinnedLogin("AUTH PLAIN LOGIN", response);
      expect(result).toEqual({
        pinned: true,
        upgraded: true,
        authenticated: false,
        denied: true,
        authCommands: 1,
        exactCommand: true,
      });
    }
  });
});
