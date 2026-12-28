// SPDX-License-Identifier: AGPL-3.0-or-later

import { createTransport, type SMTPSentMessageInfo } from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { describe, it } from "vitest";
import { prepareSigningMail } from "./signing-mail.ts";

const uuid = (index: number) => `00000000-0000-4000-8000-00000000000${index}`;
const sender = "Signing+Fixture@relay.example";
const recipient = "Reviewed+Fixture@guest.example";
const origin = "https://charter.example";
const messageId = `<${uuid(5)}@relay.example>`;
const issuedAt = Date.UTC(2030, 0, 1);
const expiresAt = issuedAt + 600_000;
const code = "01234567";

function fixture(purpose = "sign", kind = "invitation") {
  const scope = {
    companyId: uuid(1),
    envelopeId: uuid(2),
    reviewRevisionId: uuid(3),
    assignmentId: uuid(4),
    purpose,
    attemptId: purpose === "final-confirmation" ? uuid(7) : null,
  };
  const identity = {
    dispatchId: uuid(5),
    credentialId: uuid(6),
    claimFence: 3,
    generation: 2,
    kind,
  };
  const snapshot = {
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
    sendBy: issuedAt + 30_000,
    elapsedUpperBoundMs: 200,
    transportBudgetMs: 10_000,
  };
  const value =
    kind === "invitation"
      ? [
          "gi1",
          snapshot.keyVersion,
          scope.companyId,
          scope.envelopeId,
          scope.reviewRevisionId,
          scope.assignmentId,
          purpose,
          scope.attemptId ?? "-",
          expiresAt,
          "A".repeat(43),
          "Q".repeat(43),
        ].join(".")
      : code;
  return { snapshot, material: { ...identity, value } };
}

function reply(response = "250 2.0.0 queued") {
  return {
    accepted: [recipient],
    rejected: [],
    response,
    envelope: { from: sender, to: [recipient] },
    messageId,
    envelopeTime: 5,
    messageTime: 1,
    messageSize: 641,
  } satisfies SMTPSentMessageInfo;
}

function check(valid: boolean, description: string) {
  if (!valid) throw new Error(description);
}

function prepare(snapshot: unknown, material: unknown) {
  try {
    return prepareSigningMail(snapshot, material);
  } catch {
    throw new Error("Message preparation threw an exception.");
  }
}

function classify(
  prepared: NonNullable<ReturnType<typeof prepare>>,
  expected: "accepted" | "unknown",
  info: unknown,
  error: unknown = null,
) {
  let matched: boolean;
  try {
    matched = prepared.classify(error, info) === expected;
  } catch {
    throw new Error("SMTP classification threw an exception.");
  }
  check(matched, "Unexpected SMTP disposition.");
}

function checkMalformedFields(
  label: string,
  fields: object,
  denied: (input: object) => boolean,
) {
  let ranCallerCode = false;
  const trap = () => {
    ranCallerCode = true;
    throw new Error("Unexpected caller code.");
  };
  const lengthGetter = Object.defineProperty(
    { [Symbol.toPrimitive]: trap },
    "length",
    { get: trap },
  );
  const proxy = new Proxy(
    {},
    {
      get: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap,
      has: trap,
      ownKeys: trap,
    },
  );
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const primitives = [undefined, null, false, 1, 1n, "wrong type", Symbol()];

  for (const [key, original] of Object.entries(fields)) {
    const checkDenial = (property: PropertyDescriptor) => {
      const input = Array.isArray(fields) ? [...fields] : { ...fields };
      Object.defineProperty(input, key, { ...property, enumerable: true });
      let wasDenied: boolean;
      try {
        wasDenied = denied(input);
      } catch {
        throw new Error(`Boundary threw at ${label}.${key}.`);
      }
      check(!ranCallerCode, `Invoked caller code at ${label}.${key}.`);
      check(wasDenied, `Accepted malformed input at ${label}.${key}.`);
    };

    checkDenial({ get: trap });
    for (const value of [lengthGetter, proxy, revoked.proxy]) {
      checkDenial({ value });
    }
    for (const value of primitives) {
      if (value === null || typeof value !== typeof original) {
        checkDenial({ value });
      }
    }
    if (typeof original === "number") {
      const outsideIntegerBounds = [-1, 1.5, Infinity, NaN, 2 ** 53];
      for (const value of outsideIntegerBounds) {
        checkDenial({ value });
      }
    }
    if (typeof original === "string") {
      checkDenial({ value: "A".repeat(8193) });
    }
  }
}

describe("private signing mail", () => {
  const invitations = [
    ["sign", "s", "OpenCharter signing invitation"],
    ["final-confirmation", "s", "OpenCharter final confirmation invitation"],
    ["view", "v", "OpenCharter secure viewing invitation"],
  ] as const;

  it("preserves the prepared envelope and Message-ID in the pinned composer", () => {
    for (const [purpose] of invitations) {
      for (const kind of ["invitation", "code"]) {
        const { snapshot, material } = fixture(purpose, kind);
        const prepared = prepare(snapshot, material);
        if (!prepared) throw new Error("Unable to prepare the SMTP fixture.");

        try {
          const message = new MailComposer(prepared.message).compile();
          const envelope = message.getEnvelope();
          check(
            message.messageId() === messageId &&
              envelope.from === sender &&
              envelope.to.length === 1 &&
              envelope.to[0] === recipient,
            "The pinned composer changed the envelope or Message-ID.",
          );
        } catch {
          throw new Error("The composer did not preserve the prepared mail.");
        }
      }
    }
  });

  it("reports a pre-aborted send without requesting an SMTP socket", async () => {
    const { snapshot, material } = fixture("sign", "code");
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Unable to prepare the SMTP fixture.");

    let socketRequested = false;
    const transport = createTransport({
      host: "127.0.0.1",
      getSocket: (_options, callback) => {
        socketRequested = true;
        callback(new Error("Unexpected SMTP socket request."), false);
      },
    });
    try {
      await transport.sendMail({
        ...prepared.message,
        signal: AbortSignal.abort(),
      });
    } catch (error) {
      check(
        !socketRequested &&
          error instanceof Error &&
          "code" in error &&
          error.code === "EABORT",
        "SMTP cancellation did not stop the socket request.",
      );
      classify(prepared, "unknown", undefined, error);
      return;
    }
    throw new Error("The pre-aborted send was not rejected.");
  });

  for (const [purpose, route, subject] of invitations) {
    it(`uses the exact ${purpose} invitation`, () => {
      const { snapshot, material } = fixture(purpose);
      const prepared = prepare(snapshot, material);
      check(
        JSON.stringify(prepared?.message) ===
          JSON.stringify({
            from: sender,
            to: recipient,
            envelope: { from: sender, to: recipient },
            messageId,
            subject,
            text: `Open this link to request a separate verification code.\n\n${origin}/${route}#${material.value}\n\nExpires at 2030-01-01T00:10:00.000Z.`,
          }),
        "Invitation differs from the fixed message.",
      );
    });

    it(`sends a separate ${purpose} code without a link`, () => {
      const { snapshot, material } = fixture(purpose, "code");
      const prepared = prepare(snapshot, material);
      check(
        JSON.stringify(prepared?.message) ===
          JSON.stringify({
            from: sender,
            to: recipient,
            envelope: { from: sender, to: recipient },
            messageId,
            subject: "OpenCharter verification code",
            text: `Enter this verification code in the page where you requested it.\n\n${code}\n\nExpires at 2030-01-01T00:10:00.000Z.`,
          }),
        "Code email differs from the fixed message.",
      );
    });
  }

  it("denies invalid bindings, addresses, origins and formats", () => {
    const { snapshot, material } = fixture();
    const invalid = [
      { sender: "Relay <" + sender + ">" },
      { sender: "broken@bad-.example" },
      { reviewedRecipient: "Reviewed+Fixture@Guest.Example" },
      { reviewedRecipient: recipient + ", extra@guest.example" },
      { reviewedRecipient: recipient + "\r\nBcc: extra@guest.example" },
      { reviewedRecipient: "döts@guest.example" },
      { reviewedRecipient: "d..ots@guest.example" },
      { origin: origin + "?" },
      { origin: origin + "#" },
      { origin: origin + "/path/.." },
      { origin: origin + "\n" },
      { origin: "http://chart.example" },
      { origin: "https://user@charter.example" },
      { origin: "https://charter..example" },
      { origin: "http://127.1" },
      { messageId: messageId.replace("relay", "other") },
      { messageId: messageId.slice(1, -1) },
      { messageId: `<${uuid(8)}@relay.example>` },
      { scope: { ...snapshot.scope, companyId: uuid(8) } },
      { scope: { ...snapshot.scope, purpose: "view" } },
      { scope: { ...snapshot.scope, attemptId: uuid(7) } },
      { scope: { ...snapshot.scope, purpose: "final-confirmation" } },
      { generation: 1 },
      { claimFence: 2 },
      { keyVersion: 2 },
      { credentialId: uuid(8) },
      { expiresAt: expiresAt - 1 },
      { origin: null },
      { headers: {} },
    ];
    for (const changed of invalid) {
      check(
        !prepare({ ...snapshot, ...changed }, material),
        "Accepted an invalid snapshot.",
      );
    }
    for (const value of [
      material.value + "\n",
      material.value + "?x=y",
      material.value + ".extra",
      material.value.replace(/Q$/, "R"),
      material.value.replace("gi1.1", "gi1.01"),
      code,
    ]) {
      check(
        !prepare(snapshot, { ...material, value }),
        "Accepted a malformed invitation.",
      );
    }
    const challenge = fixture("sign", "code");
    for (const value of [12345678, "1234567", code + "\n", material.value]) {
      check(
        !prepare(challenge.snapshot, { ...challenge.material, value }),
        "Accepted a bad code.",
      );
    }
    check(
      !!prepare({ ...snapshot, origin: "http://127.0.0.1:3000/" }, material),
      "Rejected a configured loopback origin.",
    );
  });

  it("requires strict time and transport budget boundaries", () => {
    const { snapshot, material } = fixture("sign", "code");
    const { sendBy, elapsedUpperBoundMs, transportBudgetMs } = snapshot;
    const equal = sendBy - elapsedUpperBoundMs - transportBudgetMs;
    check(
      !!prepare({ ...snapshot, checkedAt: equal - 1 }, material),
      "Rejected a safe window.",
    );
    for (const change of [
      { checkedAt: equal },
      { checkedAt: equal + 1 },
      { checkedAt: sendBy },
      { checkedAt: sendBy + 1 },
      { checkedAt: issuedAt - 1 },
      { elapsedUpperBoundMs: -1 },
      { elapsedUpperBoundMs: Infinity },
      { transportBudgetMs: 0 },
      { leaseEndsAt: sendBy - 1 },
      { authorityEndsAt: expiresAt - 1 },
      { sendBy: issuedAt + 30_001, leaseEndsAt: issuedAt + 30_001 },
      { issuedAt: issuedAt - 1, sendBy: sendBy - 1 },
      { expiresAt: sendBy - 1 },
    ]) {
      check(
        !prepare({ ...snapshot, ...change }, material),
        "Accepted an unsafe window.",
      );
    }
  });

  it("requires the full exact relay acceptance evidence", () => {
    const { snapshot, material } = fixture();
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");
    classify(prepared, "accepted", reply());
    classify(prepared, "accepted", {
      ...reply("250-2.0.0 accepted\n250 2.0.0 queued"),
      ehlo: ["PIPELINING", "SIZE 8192", "AUTH PLAIN"],
    });
    classify(prepared, "accepted", reply("250  2.0.0 queued"));

    for (const response of [
      "251 forwarded",
      "354 enter DATA",
      "550 rejected",
      "250garbled",
      "250-continued",
      "250 queued\n550 rejected",
      "250-continued\n550 rejected",
      "250 5.1.1 inconsistent",
      "250  5.1.1 rejected",
      "250   4.2.0 deferred",
      "250-   5.1.1 rejected\n250 2.0.0 queued",
      "250-  4.2.0 deferred\n250 2.0.0 queued",
      "250-2.0.0 accepting\n250  5.1.1 rejected",
      "250 3.0.0 inconsistent",
      "250 5.1.1-rejected",
      "250 2.1234.0 malformed",
      "250 ok\r",
      "250 " + "A".repeat(511),
    ]) {
      classify(prepared, "unknown", reply(response));
    }
    const info = reply();
    for (const invalid of [
      null,
      { response: info.response },
      { ...info, accepted: [] },
      { ...info, accepted: [recipient, recipient] },
      { ...info, accepted: [recipient.toLowerCase()] },
      { ...info, rejected: ["extra@guest.example"] },
      { ...info, rejected: new Array(1) },
      { ...info, rejectedErrors: [{ response: "550 rejected" }] },
      { ...info, rejectedErrors: [] },
      { ...info, envelope: { from: sender, to: recipient } },
      { ...info, envelope: { from: sender.toLowerCase(), to: [recipient] } },
      { ...info, envelope: { ...info.envelope, to: ["extra@guest.example"] } },
      { ...info, envelope: { ...info.envelope, cc: [] } },
      { ...info, messageId: "<other@relay.example>" },
      { ...info, messageSize: 0 },
      { ...info, messageTime: NaN },
      { ...info, error: new Error("Transport refused the message.") },
    ]) {
      classify(prepared, "unknown", invalid);
    }
    for (const error of [
      new Error(material.value),
      { code: "ETIMEDOUT", response: info.response },
      { code: "EENVELOPE", responseCode: 550, command: "RCPT TO" },
      { name: "AbortError" },
    ]) {
      classify(prepared, "unknown", info, error);
    }
    classify(prepared, "unknown", undefined);
  });

  it("requires a matching enhanced status on every reply line", () => {
    const { snapshot, material } = fixture();
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");

    const ehlo = ["PIPELINING", "eNhAnCeDsTaTuScOdEs"];
    const plain = reply("250-accepted\n250 queued");
    const matching = reply(
      "250-2.0.0 accepted\n250- 2.0.0 ready\n250 2.0.0 queued",
    );
    classify(prepared, "accepted", plain);
    classify(prepared, "accepted", {
      ...plain,
      ehlo: ["XENHANCEDSTATUSCODES", "ENHANCEDSTATUSCODESX"],
    });
    classify(prepared, "accepted", matching);
    classify(prepared, "accepted", { ...matching, ehlo });
    classify(prepared, "accepted", {
      ...reply(),
      ehlo: ["ENHANCEDSTATUSCODES"],
    });
    classify(prepared, "unknown", { ...plain, ehlo });
    classify(prepared, "unknown", { ...reply("250 queued"), ehlo });
    classify(prepared, "unknown", { ...reply("250"), ehlo });

    for (const response of [
      "250-2.1.5 recipient valid\n250 2.0.0 queued",
      "250-2.0.0 accepted\n250-2.1.5 recipient valid\n250 2.0.0 queued",
      "250-accepted\n250 2.0.0 queued",
      "250-2.0.0 accepted\n250-continued\n250 2.0.0 queued",
      "250-2.0.0 accepted\n250 queued",
      "250-2.0.0 accepted\n250",
    ]) {
      classify(prepared, "unknown", reply(response));
      classify(prepared, "unknown", { ...reply(response), ehlo });
    }
  });

  it("keeps malformed leading enhanced statuses unknown", () => {
    const { snapshot, material } = fixture();
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");

    for (const response of [
      "250 2.0 malformed",
      "250  2.0. malformed",
      "250 2..0 malformed",
      "250 2.0.x malformed",
      "250 02.0.0 malformed",
      "250 2.00.0 malformed",
      "250 2.0.01 malformed",
      "250 2.0.1234 malformed",
      "250 2.0.0-extra malformed",
      "250 2.0.0.1 malformed",
      "250-2.00.0 malformed\n250 2.0.0 queued",
    ]) {
      classify(prepared, "unknown", reply(response));
    }
  });

  it("checks optional callback evidence against the pinned transport", () => {
    const { snapshot, material } = fixture();
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");

    const serverMessageId = "<fixture-id@fixture.prod.outlook.com>";
    const outlookReply = "250 2.0.0 OK " + serverMessageId + " [Hostname=test]";
    const outlook = reply(outlookReply);
    classify(prepared, "accepted", { ...outlook, serverMessageId });
    classify(prepared, "unknown", outlook);
    classify(prepared, "unknown", {
      ...outlook,
      serverMessageId: "<other@fixture.prod.outlook.com>",
    });
    classify(prepared, "unknown", {
      ...reply("250 Ok 0100018b5c3c0a4f-abcd-000000"),
      serverMessageId: "<0100018b5c3c0a4f-abcd-000000@email.amazonses.com>",
    });

    const ordinary = reply();
    for (const extra of [
      { ehlo: [] },
      { ehlo: [""] },
      { ehlo: [" PIPELINING"] },
      { ehlo: ["PIPELINING "] },
      { ehlo: ["SIZE 8192\nPIPELINING"] },
      { ehlo: [8192] },
      { ehlo: undefined },
      { serverMessageId: "" },
      { serverMessageId: "local-test-queue" },
      { serverMessageId },
      { serverMessageId: undefined },
    ]) {
      classify(prepared, "unknown", { ...ordinary, ...extra });
    }
  });

  it("denies malformed fields throughout the dispatch and custody", () => {
    const { snapshot, material } = fixture("final-confirmation");
    check(
      !!prepare(snapshot, material),
      "Final-confirmation fixture did not prepare.",
    );
    checkMalformedFields("snapshot", snapshot, (input) => {
      return prepareSigningMail(input, material) === undefined;
    });
    checkMalformedFields("scope", snapshot.scope, (input) => {
      const changed = { ...snapshot, scope: input };
      return prepareSigningMail(changed, material) === undefined;
    });
    checkMalformedFields("custody", material, (input) => {
      return prepareSigningMail(snapshot, input) === undefined;
    });
  });

  it("denies malformed fields throughout the SMTP callback", () => {
    const { snapshot, material } = fixture();
    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");

    const serverMessageId = "<fixture-id@fixture.prod.outlook.com>";
    const info = {
      ...reply("250 2.0.0 OK " + serverMessageId),
      ehlo: ["ENHANCEDSTATUSCODES"],
      serverMessageId,
    };
    classify(prepared, "accepted", info);
    const unknown = (input: unknown) =>
      prepared.classify(null, input) === "unknown";

    checkMalformedFields("callback", info, unknown);
    checkMalformedFields("envelope", info.envelope, (envelope) =>
      unknown({ ...info, envelope }),
    );
    checkMalformedFields("envelope.to", info.envelope.to, (to) =>
      unknown({ ...info, envelope: { ...info.envelope, to } }),
    );
    checkMalformedFields("accepted", info.accepted, (accepted) =>
      unknown({ ...info, accepted }),
    );
    checkMalformedFields("ehlo", info.ehlo, (ehlo) => {
      return unknown({ ...info, ehlo });
    });
  });

  it("refuses mutation, accessors, proxies and hidden fields", () => {
    const { snapshot, material } = fixture();
    let read = false;
    const get = () => {
      read = true;
      throw new Error(material.value);
    };
    const observed = Object.defineProperty(reply(), "response", { get });
    const dirty = Object.defineProperty({ ...snapshot }, "origin", { get });
    check(!prepare(dirty, material), "Accepted a getter-backed origin.");
    check(
      !prepare(snapshot, new Proxy(material, { ownKeys: get })),
      "Accepted a proxied credential.",
    );
    check(
      !prepare(
        Object.defineProperty({ ...snapshot }, "bcc", { value: recipient }),
        material,
      ),
      "Accepted an undeclared hidden field.",
    );

    const prepared = prepare(snapshot, material);
    if (!prepared) throw new Error("Fixture did not prepare.");
    const originalText = prepared.message.text;
    const otherRecipient = "other@guest.example";
    snapshot.reviewedRecipient = otherRecipient;
    snapshot.scope.purpose = "view";
    material.value = "changed";
    check(
      !Reflect.set(prepared.message.envelope, "to", otherRecipient) &&
        !Reflect.set(prepared.message, "text", "changed") &&
        prepared.message.text === originalText &&
        prepared.message.to === recipient,
      "Prepared message changed.",
    );

    const info = reply();
    classify(prepared, "accepted", info);
    info.accepted[0] = snapshot.reviewedRecipient;
    classify(prepared, "unknown", info);
    classify(prepared, "unknown", observed);
    classify(prepared, "unknown", new Proxy(reply(), { ownKeys: get }));
    classify(prepared, "unknown", {
      ...reply(),
      accepted: Object.defineProperty([recipient], "0", { get }),
    });
    classify(prepared, "unknown", {
      ...reply(),
      ehlo: new Proxy(["PIPELINING"], { ownKeys: get }),
    });
    classify(prepared, "unknown", {
      ...reply(),
      response: new Proxy({}, { get }),
    });
    const envelope = Object.defineProperty(reply().envelope, "to", { get });
    classify(prepared, "unknown", { ...reply(), envelope });
    classify(
      prepared,
      "unknown",
      Object.defineProperty(reply(), "ehlo", { value: ["PIPELINING"] }),
    );
    check(!read, "Accessed caller-controlled code.");
  });
});
