// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSigningMailDispatch } from "./signing-mail-dispatch.ts";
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

const startedAt = Date.UTC(2030, 0, 1);
const expiresAt = startedAt + 600_000;
const sendBy = startedAt + 10_000;
const budgetMs = 2_000;
const origin = "https://charter.example";
const id = (index: number) =>
  "00000000-0000-4000-8000-" + String(index).padStart(12, "0");

type Adapters = Parameters<typeof createSigningMailDispatch>[2];
type Receive = ReturnType<typeof createSigningMailDispatch>;
type Invocation = () => ReturnType<Receive>;
type Kind = "invitation" | "code";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

let certificate: ReturnType<typeof makeCertificate>;
beforeAll(() => {
  certificate = makeCertificate();
}, 6_000);

afterAll(() => {
  certificate?.key.fill(0);
});

async function makeFixture(
  kind: Kind,
  options: { fault?: Fault; onMessage?: () => void } = {},
) {
  const scope = {
    companyId: id(1),
    envelopeId: id(2),
    reviewRevisionId: id(3),
    assignmentId: id(4),
    purpose: kind === "invitation" ? "view" : "sign",
    attemptId: null,
  };
  const binding = {
    kind,
    scope,
    operationId: id(5),
    issuanceCommandId: id(6),
    issuanceId: id(7),
    claimId: id(8),
    dispatchId: id(9),
    workerId: id(10),
    audience: id(11),
    servicePrincipalId: id(12),
    custodyOwnerId: id(13),
    invocationId: id(14),
    credentialId: id(15),
    claimFence: 3,
    generation: 1,
    recipientVersionId: id(16),
  };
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
  const material = Buffer.from(value);
  const messageId = `<${binding.dispatchId}@${relayName}>`;
  const body = kind === "invitation" ? origin + "/v#" + value : value;
  const mode: Mode = kind === "invitation" ? "implicit" : "starttls";
  const relay = await listenForSigningMail(
    mode,
    certificate,
    messageId,
    body,
    options.fault,
    options.onMessage,
  );
  const slot = {};
  const channel = {};
  const cancellation = new AbortController();
  const invalidation = new AbortController();
  const calls = { auth: 0, authority: 0, take: 0, discard: 0, submit: 0 };
  const marker = {
    binding,
    command: kind === "invitation" ? "T147" : "T174",
    markedAt: startedAt + 50,
    sendBy,
  };
  const issuance = {
    binding,
    keyVersion: 1,
    issuedAt: startedAt,
    expiresAt,
    leaseEndsAt: startedAt + 30_000,
  };
  const authority = {
    binding,
    version: id(17),
    reviewedRecipient: recipient,
    checkedAt: startedAt + 100,
    endsAt: expiresAt,
    uncertaintyMs: 20,
  };
  const custody = { observation: { binding, expiresAt: sendBy }, slot };
  const deployment = { binding, version: id(18), sender, origin, budgetMs };
  const state: {
    databaseNow: number;
    atConnect?: () => void;
    atData?: () => void;
    atObservation?: () => void;
  } = { databaseNow: startedAt + 120 };
  const late: string[] = [];
  const transport: NonNullable<
    ReturnType<Adapters["readQualifiedDeployment"]>
  > = {
    observation: deployment,
    async submit(request) {
      calls.submit++;
      await submitLoopbackSigningMail(
        { message: request.message, classify: () => "unknown" },
        relay,
        mode,
        [certificate.cert],
        {
          servername: relayName,
          signal: request.signal,
          issuedAt: startedAt,
          budgetMs,
          fault: options.fault,
          admitConnection() {
            state.atConnect?.();
            return request.admitConnection();
          },
          admitMessage() {
            state.atData?.();
            return request.admitMessage();
          },
          observe(error, result) {
            state.atObservation?.();
            request.observe(error, result);
            request.observe(error, result);
          },
        },
      );
    },
  };
  const adapters: Adapters = {
    async authenticate(input) {
      calls.auth++;
      return input === channel ? binding : undefined;
    },
    async readCommittedDispatch() {
      return marker;
    },
    async readCurrentIssuance() {
      return issuance;
    },
    async readCurrentAuthority() {
      calls.authority++;
      return authority;
    },
    readCurrentCustody: () => custody,
    readQualifiedDeployment: () => transport,
    readDatabaseTimeUpperBound: () => state.databaseNow,
    invalidation: invalidation.signal,
    takeMaterial(owner) {
      calls.take++;
      return owner === slot && calls.take === 1 ? material : undefined;
    },
    discardMaterial(owner) {
      calls.discard++;
      if (owner === slot) material.fill(0);
    },
    observeLate(evidence) {
      expect(evidence).toEqual({ status: "accepted", binding });
      late.push(evidence.status);
    },
  };
  const receiver = () => createSigningMailDispatch(binding, slot, adapters);
  async function withRelay(run: (invoke: Invocation) => Promise<void>) {
    const receive = receiver();
    try {
      await run(() => receive(channel, cancellation.signal));
    } finally {
      const forced = await relay.close();
      expect(forced).toBe(false);
    }
    expect(relay.counts.closed).toBe(relay.counts.connections);
    expect(relay.counts.unexpected).toBe(0);
    expect(material.every((byte) => byte === 0)).toBe(true);
    expect(calls.discard).toBe(1);
  }
  return {
    adapters,
    authority,
    binding,
    calls,
    cancellation,
    channel,
    custody,
    deployment,
    invalidation,
    issuance,
    late,
    marker,
    receiver,
    relay,
    state,
    transport,
    withRelay,
  };
}

describe("one private signing mail dispatch", () => {
  it.each(["invitation", "code"] as const)(
    "binds one committed %s to one qualified relay invocation",
    async (kind) => {
      const fixture = await makeFixture(kind);
      await fixture.withRelay(async (invoke) => {
        const initial = invoke();
        expect(await invoke()).toEqual({ status: "denied" });
        expect(await initial).toEqual({
          status: "accepted",
          binding: fixture.binding,
        });
        const recovered = fixture.receiver();
        const replay = await recovered(
          fixture.channel,
          fixture.cancellation.signal,
        );
        expect(replay).toEqual({ status: "denied" });
      });
      expect(fixture.calls).toEqual({
        auth: 1,
        authority: 2,
        take: 1,
        discard: 1,
        submit: 1,
      });
      expect(fixture.relay.counts).toMatchObject({
        connections: 1,
        auth: 1,
        mail: 1,
        recipient: 1,
        messages: 1,
        matchedMessages: 1,
        finalReplies: 1,
      });
      expect(fixture.late).toEqual([]);
    },
  );

  it.each([
    "unauthenticated",
    "wrong audience",
    "missing committed marker",
    "crossed operation",
    "wrong issuance",
    "wrong recipient",
    "replaced custody",
    "inactive deployment",
  ] as const)("denies %s before entering SMTP", async (cause) => {
    const fixture = await makeFixture("code");
    const { adapters, binding, authority, custody, issuance, marker } = fixture;
    switch (cause) {
      case "unauthenticated":
        adapters.authenticate = async () => ({ authorized: true });
        break;
      case "wrong audience":
        adapters.authenticate = async () => ({ ...binding, audience: id(99) });
        break;
      case "missing committed marker":
        adapters.readCommittedDispatch = async () => undefined;
        break;
      case "crossed operation":
        marker.binding = {
          ...binding,
          kind: "invitation",
          operationId: id(99),
        };
        break;
      case "wrong issuance":
        issuance.binding = { ...binding, credentialId: id(99) };
        break;
      case "wrong recipient":
        authority.binding = { ...binding, recipientVersionId: id(99) };
        break;
      case "replaced custody":
        adapters.readCurrentCustody = () => ({ ...custody, slot: {} });
        break;
      case "inactive deployment":
        adapters.readQualifiedDeployment = () => undefined;
        break;
    }
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(fixture.calls.take).toBe(0);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it("discards custody on cancellation during a read", async () => {
    const fixture = await makeFixture("invitation");
    const started = deferred<void>();
    const pending = deferred<unknown>();
    const readAuthority = fixture.adapters.readCurrentAuthority;
    fixture.adapters.readCurrentAuthority = async (signal) => {
      if (fixture.calls.authority > 0) {
        started.resolve();
        return pending.promise;
      }
      return readAuthority(signal);
    };
    await fixture.withRelay(async (invoke) => {
      const result = invoke();
      await started.promise;
      fixture.invalidation.abort();
      expect(await result).toEqual({ status: "denied" });
      pending.resolve(fixture.authority);
      await pending.promise;
    });
    expect(fixture.calls.take).toBe(1);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it.each(["configuration", "transport", "database expiry"] as const)(
    "rechecks %s at connection admission",
    async (change) => {
      const fixture = await makeFixture("code");
      fixture.state.atConnect = () => {
        if (change === "configuration") {
          fixture.deployment.version = id(98);
        } else if (change === "transport") {
          fixture.transport.submit = async () => {};
        } else {
          fixture.state.databaseNow = sendBy;
        }
      };
      await fixture.withRelay(async (invoke) => {
        expect(await invoke()).toEqual({ status: "denied" });
      });
      expect(fixture.calls.submit).toBe(1);
      expect(fixture.relay.counts.connections).toBe(0);
    },
  );

  it.each(["database", "monotonic"] as const)(
    "denies a budget at the %s cutoff",
    async (clock) => {
      const fixture = await makeFixture("code");
      if (clock === "database") {
        fixture.state.databaseNow = sendBy - budgetMs;
      } else {
        fixture.authority.uncertaintyMs =
          sendBy - fixture.authority.checkedAt - budgetMs;
      }
      await fixture.withRelay(async (invoke) => {
        expect(await invoke()).toEqual({ status: "denied" });
      });
      expect(fixture.calls.take).toBe(0);
      expect(fixture.relay.counts.connections).toBe(0);
    },
  );

  it("denies changed authority after preparing the mail", async () => {
    const fixture = await makeFixture("invitation");
    const readAuthority = fixture.adapters.readCurrentAuthority;
    fixture.adapters.readCurrentAuthority = async (signal) => {
      if (fixture.calls.authority === 1) fixture.authority.version = id(99);
      return readAuthority(signal);
    };
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(fixture.calls.take).toBe(1);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it("closes the connection when custody is replaced before DATA", async () => {
    const fixture = await makeFixture("invitation");
    fixture.state.atData = () => {
      fixture.adapters.readCurrentCustody = () => ({
        ...fixture.custody,
        slot: {},
      });
    };
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({
        status: "unknown",
        binding: fixture.binding,
      });
    });
    expect(fixture.calls.submit).toBe(1);
    expect(fixture.relay.counts).toMatchObject({
      connections: 1,
      auth: 1,
      mail: 0,
      data: 0,
      messages: 0,
    });
  });

  it("closes on cancellation after DATA", async () => {
    let cancel = () => {};
    const fixture = await makeFixture("code", {
      fault: "hold-final",
      onMessage: () => cancel(),
    });
    cancel = () => fixture.cancellation.abort();
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({
        status: "unknown",
        binding: fixture.binding,
      });
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(fixture.relay.counts).toMatchObject({
      connections: 1,
      messages: 1,
      finalReplies: 0,
    });
    expect(fixture.late).toEqual([]);
  });

  it("preserves late relay acceptance separately", async () => {
    const fixture = await makeFixture("invitation");
    fixture.state.atObservation = () => fixture.cancellation.abort();
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({
        status: "unknown",
        binding: fixture.binding,
      });
    });
    expect(fixture.relay.counts).toMatchObject({
      connections: 1,
      messages: 1,
      finalReplies: 1,
    });
    expect(fixture.late).toEqual(["accepted"]);
  });

  it.each(["unknown-final", "lost-final"] as const)(
    "keeps an ambiguous %s unknown with no retry",
    async (fault) => {
      const fixture = await makeFixture("code", { fault });
      await fixture.withRelay(async (invoke) => {
        expect(await invoke()).toEqual({
          status: "unknown",
          binding: fixture.binding,
        });
        expect(await invoke()).toEqual({ status: "denied" });
      });
      expect(fixture.calls.submit).toBe(1);
      expect(fixture.relay.counts).toMatchObject({
        connections: 1,
        messages: 1,
      });
      expect(fixture.late).toEqual([]);
    },
  );
});
