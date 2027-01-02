// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkServerIdentity, TLSSocket } from "node:tls";
import MailComposer from "nodemailer/lib/mail-composer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import type { prepareSigningMail } from "./signing-mail.ts";
import {
  createSigningSmtpAuth,
  readSigningSmtpCredentials,
  signingSmtpAuthMethod,
} from "./signing-smtp-auth.ts";
import {
  authAccepted,
  authReplyPrefix,
  authWritePrefix,
  expectedTlsGreeting,
  type Fault,
  host,
  type listenForSigningMail,
  login,
  type Mode,
} from "./signing-smtp-loopback-fixture.ts";

type Prepared = NonNullable<ReturnType<typeof prepareSigningMail>>;
type Relay = Awaited<ReturnType<typeof listenForSigningMail>>;

export function submitLoopbackSigningMail(
  prepared: Prepared,
  relay: Relay,
  mode: Mode,
  ca: Buffer[],
  options: {
    servername: string;
    signal: AbortSignal;
    issuedAt: number;
    budgetMs: number;
    fault?: Fault;
    admitConnection?: (transportDeadline: number) => number | undefined;
    admitMessage?: () => boolean;
    observe?: (error: unknown, result?: unknown) => void;
  },
) {
  const { servername, signal: abort, issuedAt, budgetMs, fault } = options;
  const credentials = readSigningSmtpCredentials(login.user, login.pass);
  if (!credentials) throw new Error("Synthetic SMTP credentials were denied.");

  const evidence = {
    tls: false,
    writeConfirmed: false,
    completedSplitReply: false,
    completedData: false,
    stopped: false,
  };
  let deadline = performance.now() + budgetMs;
  const expired = new AbortController();
  const signal = AbortSignal.any([abort, expired.signal]);
  const active = () => !signal.aborted && performance.now() < deadline;
  let observed: TLSSocket | undefined;
  let beforeAuth = "";
  let command: string | undefined;
  let firstReplyAfterWrite: boolean | undefined;
  let splitReply = "";
  let finishAuthWrite: (() => void) | undefined;

  function splitAuthWrite(socket: TLSSocket, expected: string) {
    const write = socket.write;
    socket.write = new Proxy(write, {
      apply(target, receiver, args: unknown[]) {
        const [chunk] = args;
        if (
          args.length !== 1 ||
          !Buffer.isBuffer(chunk) ||
          chunk.toString("latin1") !== expected + "\r\n"
        ) {
          return Reflect.apply(target, receiver, args);
        }
        socket.write = write;
        // Hold the rest of AUTH until the read observer sees the fragment.
        finishAuthWrite = () => {
          finishAuthWrite = undefined;
          socket.write(chunk.subarray(authWritePrefix.length));
        };
        return socket.write(chunk.subarray(0, authWritePrefix.length));
      },
    });
  }

  function readIncoming(chunk: Buffer) {
    if (command !== undefined && observed !== undefined) {
      firstReplyAfterWrite ??= relay.confirmedAuthWrite(observed, command);
      if (
        fault === "split-auth-reply" &&
        splitReply.length <= authAccepted.length
      ) {
        splitReply += chunk.toString("latin1");
        if (splitReply === authReplyPrefix) finishAuthWrite?.();
        evidence.completedSplitReply ||= splitReply === authAccepted;
      }
    } else if (beforeAuth.length <= 512) {
      beforeAuth += chunk.toString("latin1");
    }
  }

  function hasVerifiedTls() {
    return (
      active() &&
      observed !== undefined &&
      observed === client._socket &&
      observed.authorized &&
      !observed.destroyed
    );
  }

  const client = new SMTPConnection({
    host,
    port: relay.port,
    localAddress: host,
    name: "client.example",
    secure: mode === "implicit",
    requireTLS: true,
    ignoreTLS: false,
    opportunisticTLS: false,
    connectionTimeout: budgetMs,
    greetingTimeout: budgetMs,
    socketTimeout: budgetMs * 2,
    socketCloseTimeout: 0,
    maxResponseSize: 1024,
    logger: false,
    debug: false,
    transactionLog: false,
    tls: {
      ca,
      servername,
      rejectUnauthorized: true,
      checkServerIdentity(name, certificate) {
        const error = checkServerIdentity(name, certificate);
        if (error) return error;
        const socket = client._socket;
        if (name !== servername || !(socket instanceof TLSSocket) || observed) {
          return new Error("Could not bind the verified SMTP socket.");
        }
        observed = socket;
        // Install before the connection's SMTP listener sees any TLS bytes.
        observed.prependListener("data", readIncoming);
      },
    },
    customAuth: {
      [signingSmtpAuthMethod]: createSigningSmtpAuth(
        {
          hasVerifiedTls,
          observeAuthWrite(expected) {
            if (
              !observed ||
              command !== undefined ||
              beforeAuth !== expectedTlsGreeting(mode) ||
              relay.authReplyStarted(observed)
            ) {
              throw new Error("Uncertain SMTP authentication reply ordering.");
            }
            command = expected;
            if (fault === "split-auth-reply" || fault === "truncated-auth") {
              splitAuthWrite(observed, expected);
            }
            return () => {
              const confirmed = firstReplyAfterWrite === true;
              evidence.writeConfirmed ||= confirmed;
              return confirmed;
            };
          },
        },
        signal,
      ),
    },
  });

  return new Promise<{
    outcome: "accepted" | "unknown";
    evidence: typeof evidence;
    client: SMTPConnection;
  }>((resolve) => {
    let settled = false;
    const timer = setTimeout(
      () => expired.abort(),
      Math.max(0, Math.ceil(deadline - performance.now())),
    );
    function finish(error: unknown, info?: unknown) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      evidence.stopped = !active();
      const outcome = prepared.classify(evidence.stopped ? true : error, info);
      observed?.removeListener("data", readIncoming);
      command = undefined;
      finishAuthWrite = undefined;
      beforeAuth = "";
      splitReply = "";
      client.close();
      resolve({ outcome, evidence, client });
    }
    function onAbort() {
      finish(true);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    if (!active()) return onAbort();
    client.on("error", (error) => finish(error));
    client.on("end", () => finish(true));

    try {
      if (options.admitConnection) {
        const admittedUntil = options.admitConnection(deadline);
        if (admittedUntil === undefined) return finish(true);
        deadline = Math.min(deadline, admittedUntil);
      }
      if (!active()) return onAbort();
      client.connect((error) => {
        evidence.tls = hasVerifiedTls();
        if (error || !evidence.tls) return finish(error ?? true);
        try {
          client.login(
            { ...credentials, method: signingSmtpAuthMethod },
            (loginError, authenticated) => {
              if (loginError || authenticated !== true || !hasVerifiedTls()) {
                return finish(loginError ?? true);
              }
              try {
                const mail = new MailComposer({
                  ...prepared.message,
                  date: new Date(issuedAt),
                  disableFileAccess: true,
                  disableUrlAccess: true,
                }).compile();
                const envelope = mail.getEnvelope();
                const messageId = mail.messageId();
                if (!active()) return onAbort();
                if (options.admitMessage && !options.admitMessage()) {
                  return finish(true);
                }

                // Match the unpooled transport's two composer-derived fields.
                const content = mail.createReadStream();
                if (!active()) {
                  content.destroy();
                  return onAbort();
                }
                client.send(envelope, content, (err, info) => {
                  if (settled) return;
                  const current = active();
                  evidence.completedData = !err && !!info;
                  const result = info && {
                    ...info,
                    envelope: { from: envelope.from, to: envelope.to },
                    messageId,
                  };
                  // The receiver shares this cutoff and can retain an exact
                  // expired reply only as historical evidence.
                  options.observe?.(err, result);
                  finish(current ? err : true, result);
                });
              } catch {
                finish(true);
              }
            },
          );
        } catch {
          finish(true);
        }
      });
    } catch {
      finish(true);
    }
  });
}
