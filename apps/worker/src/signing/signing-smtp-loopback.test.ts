// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkServerIdentity, TLSSocket } from "node:tls";
import MailComposer from "nodemailer/lib/mail-composer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareSigningMail } from "./signing-mail.ts";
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
  listenForSigningMail,
  login,
  makeCertificate,
  type Mode,
  recipient,
  relayName,
  sender,
} from "./signing-smtp-loopback-fixture.ts";

const budgetMs = 2_000;
const issuedAt = Date.UTC(2030, 0, 1);
const origin = "https://charter.example";
const uuid = (index: number) => "00000000-0000-4000-8000-00000000000" + index;
const messageId = "<" + uuid(5) + "@relay.example>";

function prepare(kind: "invitation" | "code") {
  const scope = {
    companyId: uuid(1),
    envelopeId: uuid(2),
    reviewRevisionId: uuid(3),
    assignmentId: uuid(4),
    purpose: "sign",
    attemptId: null,
  };
  const identity = {
    dispatchId: uuid(5),
    credentialId: uuid(6),
    claimFence: 3,
    generation: 2,
    kind,
  };
  const expiresAt = issuedAt + 600_000;
  const value =
    kind === "invitation"
      ? [
          "gi1",
          1,
          scope.companyId,
          scope.envelopeId,
          scope.reviewRevisionId,
          scope.assignmentId,
          scope.purpose,
          "-",
          expiresAt,
          "A".repeat(43),
          "Q".repeat(43),
        ].join(".")
      : "01234567";
  const prepared = prepareSigningMail(
    {
      ...identity,
      scope,
      keyVersion: 1,
      origin,
      sender,
      reviewedRecipient: recipient,
      messageId,
      issuedAt,
      checkedAt: issuedAt + 100,
      expiresAt,
      authorityEndsAt: expiresAt,
      leaseEndsAt: issuedAt + 30_000,
      sendBy: issuedAt + 10_000,
      elapsedUpperBoundMs: 200,
      transportBudgetMs: budgetMs,
    },
    { ...identity, value },
  );
  if (!prepared) throw new Error("Synthetic signing message was denied.");
  return {
    prepared,
    body: kind === "invitation" ? origin + "/s#" + value : value,
  };
}

type Prepared = ReturnType<typeof prepare>["prepared"];
type Relay = Awaited<ReturnType<typeof listenForSigningMail>>;

function submit(
  prepared: Prepared,
  relay: Relay,
  mode: Mode,
  ca: Buffer[],
  servername: string,
  abort: AbortSignal,
  fault?: Fault,
) {
  const credentials = readSigningSmtpCredentials(login.user, login.pass);
  if (!credentials) throw new Error("Synthetic SMTP credentials were denied.");

  const evidence = {
    tls: false,
    writeConfirmed: false,
    completedSplitReply: false,
    completedData: false,
    stopped: false,
  };
  const deadline = performance.now() + budgetMs;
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
    const timer = setTimeout(() => expired.abort(), budgetMs);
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

                // Match the unpooled transport's two composer-derived fields.
                client.send(envelope, mail.createReadStream(), (err, info) => {
                  if (settled) return;
                  evidence.completedData = !err && !!info;
                  const result = info && {
                    ...info,
                    envelope: { from: envelope.from, to: envelope.to },
                    messageId,
                  };
                  finish(err, result);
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

type Case = {
  mode: Mode;
  fault?: Fault;
  trust?: "untrusted" | "wrong-name";
  abort?: "before" | "after-data";
};
let certificate: ReturnType<typeof makeCertificate>;

beforeAll(() => {
  certificate = makeCertificate();
}, 6_000);

afterAll(() => {
  certificate?.key.fill(0);
});

async function exercise({ mode, fault, trust, abort }: Case) {
  const controller = new AbortController();
  if (abort === "before") controller.abort();
  const { prepared, body } = prepare(
    mode === "implicit" ? "invitation" : "code",
  );
  const relay = await listenForSigningMail(
    mode,
    certificate,
    messageId,
    body,
    fault,
    abort === "after-data" ? () => controller.abort() : undefined,
  );
  try {
    const { outcome, evidence, client } = await submit(
      prepared,
      relay,
      mode,
      trust === "untrusted" ? [] : [certificate.cert],
      trust === "wrong-name" ? "wrong.example" : relayName,
      controller.signal,
      fault,
    );
    const forced = await relay.close();
    return {
      outcome,
      evidence,
      counts: relay.counts,
      forced,
      closed: !client._socket || client._socket.closed,
    };
  } catch {
    await relay.close();
    throw new Error("The isolated SMTP fixture failed.");
  }
}

const modes = ["implicit", "starttls"] as const;
const emptyCounts = {
  connections: 0,
  closed: 0,
  clearEhlo: 0,
  starttls: 0,
  tlsEhlo: 0,
  auth: 0,
  mail: 0,
  recipient: 0,
  data: 0,
  messages: 0,
  authReplies: 0,
  earlyAuthFragments: 0,
  finalReplies: 0,
  matchedMessages: 0,
  partialInputs: 0,
  unexpected: 0,
};
const oneMessage = {
  tlsEhlo: 1,
  auth: 1,
  authReplies: 1,
  mail: 1,
  recipient: 1,
  data: 1,
  messages: 1,
  finalReplies: 1,
  matchedMessages: 1,
};

async function check(
  test: Case,
  counts: Partial<typeof emptyCounts>,
  evidence: Partial<Awaited<ReturnType<typeof exercise>>["evidence"]> = {},
  outcome = "unknown",
) {
  const connected = test.abort !== "before";
  const upgraded = connected && test.mode === "starttls";
  expect(await exercise(test)).toEqual({
    outcome,
    evidence: {
      tls: false,
      writeConfirmed: false,
      completedSplitReply: false,
      completedData: false,
      stopped: false,
      ...evidence,
    },
    counts: {
      ...emptyCounts,
      connections: Number(connected),
      closed: Number(connected),
      clearEhlo: Number(upgraded),
      starttls: Number(upgraded),
      ...counts,
    },
    forced: false,
    closed: true,
  });
}

describe("private signing SMTP loopback qualification", () => {
  it.each(modes)("submits one prepared message over %s TLS", async (mode) => {
    await check(
      { mode },
      oneMessage,
      { tls: true, writeConfirmed: true, completedData: true },
      "accepted",
    );
  });

  it.each(modes)("rejects the wrong certificate name in %s", async (mode) => {
    await check({ mode, trust: "wrong-name" }, {});
  });

  it.each(modes)("rejects an untrusted certificate in %s", async (mode) => {
    await check({ mode, trust: "untrusted" }, {});
  });

  it("denies a declined STARTTLS upgrade", async () => {
    await check({ mode: "starttls", fault: "missing-tls" }, {});
  });

  it.each(modes)("denies failed TLS EHLO in %s", async (mode) => {
    await check({ mode, fault: "rejected-ehlo" }, { tlsEhlo: 1 });
  });

  it("denies PLAIN advertised only before TLS", async () => {
    await check(
      { mode: "starttls", fault: "missing-plain" },
      { tlsEhlo: 1 },
      { tls: true },
    );
  });

  it("denies an alternate authentication success code", async () => {
    await check(
      { mode: "implicit", fault: "wrong-auth-code" },
      { tlsEhlo: 1, auth: 1, authReplies: 1 },
      { tls: true, writeConfirmed: true },
    );
  });

  it.each(["early-auth", "early-auth-prefix"] as const)(
    "denies invalid response ordering in %s",
    async (fault) => {
      await check(
        { mode: "starttls", fault },
        { tlsEhlo: 1, authReplies: 1 },
        { tls: true },
      );
    },
  );

  it("denies a 235 that starts during an incomplete AUTH write", async () => {
    await check(
      { mode: "starttls", fault: "split-auth-reply" },
      { tlsEhlo: 1, auth: 1, authReplies: 1, earlyAuthFragments: 1 },
      { tls: true, completedSplitReply: true },
    );
  });

  it("counts partial AUTH input when the connection closes", async () => {
    await check(
      { mode: "implicit", fault: "truncated-auth" },
      { tlsEhlo: 1, partialInputs: 1 },
      { tls: true },
    );
  });

  it("denies a 235 without independent write evidence", async () => {
    await check(
      { mode: "implicit", fault: "unconfirmed-write" },
      { tlsEhlo: 1, auth: 1, authReplies: 1 },
      { tls: true },
    );
  });

  it("stops after a rejected recipient", async () => {
    await check(
      { mode: "implicit", fault: "rejected-recipient" },
      { tlsEhlo: 1, auth: 1, authReplies: 1, mail: 1, recipient: 1 },
      { tls: true, writeConfirmed: true },
    );
  });

  it("closes stalled authentication at the absolute deadline", async () => {
    await check(
      { mode: "starttls", fault: "stall" },
      { tlsEhlo: 1, auth: 1 },
      { tls: true, stopped: true },
    );
  });

  it("opens no connection for a pre-aborted dispatch", async () => {
    await check({ mode: "implicit", abort: "before" }, {}, { stopped: true });
  });

  it("closes if cancelled after the relay receives DATA", async () => {
    await check(
      { mode: "implicit", fault: "hold-final", abort: "after-data" },
      { ...oneMessage, finalReplies: 0 },
      { tls: true, writeConfirmed: true, stopped: true },
    );
  });

  it("keeps a lost final DATA reply unknown without retry", async () => {
    await check(
      { mode: "implicit", fault: "lost-final" },
      { ...oneMessage, finalReplies: 0 },
      { tls: true, writeConfirmed: true },
    );
  });

  it("passes an unqualified final DATA success to T119", async () => {
    await check({ mode: "starttls", fault: "unknown-final" }, oneMessage, {
      tls: true,
      writeConfirmed: true,
      completedData: true,
    });
  });
});
