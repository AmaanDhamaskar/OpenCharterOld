// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareSigningMail } from "./signing-mail.ts";
import {
  type Fault,
  listenForSigningMail,
  makeCertificate,
  type Mode,
  recipient,
  relayName,
  sender,
} from "./signing-smtp-loopback-fixture.ts";
import { submitLoopbackSigningMail } from "./signing-smtp-loopback-submit.fixture.ts";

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
    const { outcome, evidence, client } = await submitLoopbackSigningMail(
      prepared,
      relay,
      mode,
      trust === "untrusted" ? [] : [certificate.cert],
      {
        servername: trust === "wrong-name" ? "wrong.example" : relayName,
        signal: controller.signal,
        issuedAt,
        budgetMs,
        fault,
      },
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
