// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawnSync } from "node:child_process";
import { createServer, type Socket } from "node:net";
import {
  createSecureContext,
  createServer as createTlsServer,
  TLSSocket,
} from "node:tls";

export const host = "127.0.0.1";
export const relayName = "relay.example";
export const sender = "Signing+Fixture@relay.example";
export const recipient = "Reviewed+Fixture@guest.example";
export const login = { user: "fixture-smtp", pass: "fixture-é" };

export type Mode = "implicit" | "starttls";
export type Fault =
  | "missing-tls"
  | "missing-plain"
  | "rejected-ehlo"
  | "wrong-auth-code"
  | "early-auth"
  | "early-auth-prefix"
  | "split-auth-reply"
  | "truncated-auth"
  | "unconfirmed-write"
  | "rejected-recipient"
  | "stall"
  | "lost-final"
  | "hold-final"
  | "unknown-final";

type Certificate = { cert: Buffer; key: Buffer };

function copyPem(bytes: Buffer, label: "CERTIFICATE" | "PRIVATE KEY") {
  const begin = bytes.indexOf("-----BEGIN " + label + "-----");
  const footer = "-----END " + label + "-----\n";
  const end = bytes.indexOf(footer, begin);
  if (begin < 0 || end <= begin) {
    throw new Error("Incomplete ephemeral SMTP certificate fixture.");
  }
  return Buffer.from(bytes.subarray(begin, end + footer.length));
}

export function makeCertificate(): Certificate {
  const { stdout, status } = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=" + relayName,
      "-addext",
      "subjectAltName=DNS:" + relayName,
      "-keyout",
      "-",
      "-out",
      "-",
    ],
    {
      env: { PATH: process.env.PATH },
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
      maxBuffer: 4096,
    },
  );
  try {
    if (status !== 0 || !stdout?.length) {
      throw new Error("Could not generate an ephemeral SMTP certificate.");
    }
    return {
      cert: copyPem(stdout, "CERTIFICATE"),
      key: copyPem(stdout, "PRIVATE KEY"),
    };
  } finally {
    stdout?.fill(0);
  }
}

const greeting = "220 relay.example ready\r\n";
const securedEhlo = "250-relay.example\r\n250 AUTH PLAIN LOGIN\r\n";
export const authAccepted = "235 2.7.0 authenticated\r\n";
export const authReplyPrefix = authAccepted.slice(0, 1);
const limit = 16_384;
export const authWritePrefix = "AUTH PLAIN ";
const expectedAuth =
  authWritePrefix +
  Buffer.from("\0" + login.user + "\0" + login.pass).toString("base64");

export function expectedTlsGreeting(mode: Mode): string {
  return (mode === "implicit" ? greeting : "") + securedEhlo;
}

type Session = {
  replyStarted: boolean;
  authBeforeReply?: string;
};

export async function listenForSigningMail(
  mode: Mode,
  certificate: Certificate,
  messageId: string,
  body: string,
  fault?: Fault,
  onMessage?: () => void,
) {
  const counts = {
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
  const rawSockets = new Set<Socket>();
  const secureSockets = new Set<TLSSocket>();
  const sessions = new Map<number, Session>();
  const context = createSecureContext(certificate);

  function serve(socket: Socket, session: Session, secure: boolean) {
    let stage = "ehlo";
    let pending = "";
    let content = "";
    function checkPartialInput() {
      if (pending || content) counts.partialInputs++;
      pending = "";
      content = "";
    }
    function onData(chunk: Buffer) {
      pending += chunk.toString("latin1");
      if (pending.length + content.length > limit) {
        counts.unexpected++;
        return socket.destroy();
      }
      let boundary = pending.indexOf("\r\n");
      while (boundary !== -1) {
        const line = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        if (stage === "message") {
          if (line === ".") {
            stage = "done";
            counts.messages++;
            const unfolded = content.replaceAll("=\r\n", "");
            if (
              unfolded.includes("Message-ID: " + messageId + "\r\n") &&
              unfolded.includes(body)
            ) {
              counts.matchedMessages++;
            }
            content = "";
            onMessage?.();
            if (fault === "hold-final") return;
            if (fault === "lost-final") return socket.destroy();
            counts.finalReplies++;
            socket.write(
              fault === "unknown-final"
                ? "251 2.0.0 ambiguous\r\n"
                : "250 2.0.0 queued\r\n",
            );
          } else {
            content += line + "\r\n";
          }
        } else if (line.startsWith("EHLO ")) {
          if (stage !== "ehlo") counts.unexpected++;
          if (secure) {
            counts.tlsEhlo++;
            stage = "auth";
            if (fault === "rejected-ehlo") {
              stage = "done";
              socket.write("500 5.5.1 EHLO rejected\r\n");
              return;
            }
            let response = securedEhlo;
            if (fault === "missing-plain") {
              response = "250-relay.example\r\n250 AUTH LOGIN\r\n";
            }
            if (fault === "early-auth" || fault === "early-auth-prefix") {
              session.replyStarted = true;
              counts.authReplies++;
              response +=
                fault === "early-auth" ? authAccepted : authReplyPrefix;
            }
            socket.write(response);
          } else {
            counts.clearEhlo++;
            stage = "starttls";
            socket.write(
              "250-relay.example\r\n" +
                (fault === "missing-tls" ? "" : "250-STARTTLS\r\n") +
                "250 AUTH PLAIN\r\n",
            );
          }
        } else if (line === "STARTTLS" && stage === "starttls") {
          counts.starttls++;
          if (fault === "missing-tls") {
            stage = "done";
            socket.write("454 4.7.0 TLS unavailable\r\n");
          } else {
            checkPartialInput();
            socket.pause();
            socket.removeListener("data", onData);
            socket.removeListener("close", checkPartialInput);
            socket.write("220 2.0.0 start TLS\r\n");
            const protectedSocket = new TLSSocket(socket, {
              isServer: true,
              secureContext: context,
            });
            protect(protectedSocket, session, false);
            return;
          }
        } else if (line.startsWith("AUTH ")) {
          counts.auth++;
          if (stage !== "auth" || !secure || line !== expectedAuth) {
            counts.unexpected++;
            return socket.destroy();
          }
          stage = "mail";
          if (fault !== "stall") {
            if (!session.replyStarted && fault !== "unconfirmed-write") {
              session.authBeforeReply = line + "\r\n";
            }
            session.replyStarted = true;
            counts.authReplies++;
            const response =
              fault === "wrong-auth-code"
                ? "250 2.7.0 unexpected\r\n"
                : authAccepted;
            socket.write(
              fault === "split-auth-reply"
                ? response.slice(authReplyPrefix.length)
                : response,
            );
          }
        } else if (line.startsWith("MAIL FROM:")) {
          counts.mail++;
          if (
            !secure ||
            stage !== "mail" ||
            line !== "MAIL FROM:<" + sender + ">"
          ) {
            counts.unexpected++;
            return socket.destroy();
          }
          stage = "recipient";
          socket.write("250 2.1.0 sender accepted\r\n");
        } else if (line.startsWith("RCPT TO:")) {
          counts.recipient++;
          if (stage !== "recipient" || line !== "RCPT TO:<" + recipient + ">") {
            counts.unexpected++;
            return socket.destroy();
          }
          stage = "data";
          socket.write(
            fault === "rejected-recipient"
              ? "550 5.1.1 recipient rejected\r\n"
              : "250 2.1.5 recipient accepted\r\n",
          );
        } else if (stage === "data" && line === "DATA") {
          counts.data++;
          stage = "message";
          socket.write("354 send message\r\n");
        } else {
          counts.unexpected++;
          return socket.destroy();
        }
        boundary = pending.indexOf("\r\n");
      }

      if (secure && stage === "auth" && pending === authWritePrefix) {
        if (fault === "truncated-auth") return socket.destroy();
        if (fault === "split-auth-reply" && !session.replyStarted) {
          session.replyStarted = true;
          counts.earlyAuthFragments++;
          socket.write(authReplyPrefix);
        }
      }
    }
    socket.on("data", onData);
    socket.once("close", checkPartialInput);
  }

  function protect(socket: TLSSocket, session: Session, implicit: boolean) {
    secureSockets.add(socket);
    socket.once("close", () => secureSockets.delete(socket));
    socket.on("error", () => {});
    serve(socket, session, true);
    if (implicit) socket.write(greeting);
  }

  const server =
    mode === "implicit"
      ? createTlsServer(certificate, (socket) => {
          const session = sessions.get(socket.remotePort ?? -1);
          if (session) protect(socket, session, true);
          else socket.destroy();
        })
      : createServer();
  server.on("connection", (socket) => {
    counts.connections++;
    rawSockets.add(socket);
    const remotePort = socket.remotePort;
    if (socket.remoteAddress !== host || remotePort === undefined) {
      counts.unexpected++;
      return socket.destroy();
    }
    const session: Session = { replyStarted: false };
    sessions.set(remotePort, session);
    socket.once("close", () => {
      rawSockets.delete(socket);
      sessions.delete(remotePort);
      counts.closed++;
    });
    socket.on("error", () => {});
    if (mode === "starttls") {
      serve(socket, session, false);
      socket.write(greeting);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", () => reject(new Error("Loopback listener failed.")));
    server.listen(0, host, resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Loopback address unavailable.");
  }
  const port = address.port;

  function sameSession(socket: TLSSocket) {
    if (
      socket.localAddress === host &&
      socket.remoteAddress === host &&
      socket.remotePort === port &&
      socket.localPort !== undefined
    ) {
      return sessions.get(socket.localPort);
    }
  }

  return {
    port,
    counts,
    authReplyStarted: (socket: TLSSocket) =>
      sameSession(socket)?.replyStarted !== false,
    confirmedAuthWrite: (socket: TLSSocket, command: string) =>
      sameSession(socket)?.authBeforeReply === command + "\r\n",
    close() {
      // Server.close() can complete before the peer sockets emit close.
      const socketClosures = [...rawSockets, ...secureSockets].map((socket) => {
        return new Promise<void>((resolve) => {
          socket.once("close", () => resolve());
        });
      });
      const listenerClosed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      return new Promise<boolean>((resolve) => {
        const deadline = setTimeout(() => {
          for (const socket of secureSockets) socket.destroy();
          for (const socket of rawSockets) socket.destroy();
          resolve(true);
        }, 1_000);
        void Promise.all([listenerClosed, ...socketClosures]).then(() => {
          clearTimeout(deadline);
          resolve(false);
        });
      });
    },
  };
}
