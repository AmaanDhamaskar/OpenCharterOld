// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
type UnknownResult = Extract<
  Awaited<ReturnType<Receive>>,
  { status: "unknown" }
>;

function makeSettler() {
  const committed = new WeakMap<object, unknown>();
  return {
    confirm({ binding, status }: UnknownResult) {
      const confirmation = {};
      committed.set(confirmation, {
        binding,
        status,
        command: binding.kind === "invitation" ? "T148" : "T175",
      });
      return confirmation;
    },
    async verify(confirmation: unknown) {
      if (confirmation && typeof confirmation === "object") {
        return committed.get(confirmation);
      }
    },
  };
}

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
  options: {
    fault?: Fault;
    onMessage?: () => void;
    coordinateOffset?: number;
    settler?: ReturnType<typeof makeSettler>;
  } = {},
) {
  const settler = options.settler ?? makeSettler();
  const coordinate = (index: number) =>
    id(index + (options.coordinateOffset ?? 0));
  const operationId = coordinate(5);
  const scope = {
    companyId: coordinate(1),
    envelopeId: coordinate(2),
    reviewRevisionId: coordinate(3),
    assignmentId: coordinate(4),
    purpose: kind === "invitation" ? "view" : "sign",
    attemptId: null,
  };
  const binding = {
    kind,
    scope,
    operationId,
    issuanceCommandId: coordinate(6),
    issuanceId: coordinate(7),
    assignedFlowId: kind === "code" ? coordinate(19) : null,
    claimId: kind === "code" ? operationId : coordinate(8),
    dispatchId: coordinate(9),
    workerId: coordinate(10),
    audience: coordinate(11),
    servicePrincipalId: coordinate(12),
    custodyOwnerId: coordinate(13),
    invocationId: coordinate(14),
    credentialId: coordinate(15),
    claimFence: kind === "code" ? 1 : 3,
    generation: 1,
    recipientVersionId: coordinate(16),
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
    version: coordinate(17),
    reviewedRecipient: recipient,
    checkedAt: startedAt + 100,
    endsAt: expiresAt,
    uncertaintyMs: 20,
  };
  const custody = { observation: { binding, expiresAt: sendBy }, slot };
  const materialProvenance = {
    binding: { ...binding, scope: { ...scope } },
    expiresAt: sendBy,
  };
  const deployment = {
    binding,
    version: coordinate(18),
    sender,
    origin,
    budgetMs,
  };
  const state: {
    databaseNow: number;
    atConnect?: (admit: () => boolean) => void;
    atData?: (admit: () => boolean) => void;
    afterAdmission?: (gate: "connection" | "message") => void;
    atObservation?: () => void;
  } = { databaseNow: startedAt + 120 };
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
          admitConnection(transportDeadline) {
            state.atConnect?.(
              () => request.admitConnection(transportDeadline) !== undefined,
            );
            const deadline = request.admitConnection(transportDeadline);
            state.afterAdmission?.("connection");
            return deadline;
          },
          admitMessage() {
            state.atData?.(request.admitMessage);
            const admitted = request.admitMessage();
            state.afterAdmission?.("message");
            return admitted;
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
    verifyUnknownCommit: settler.verify,
    invalidation: invalidation.signal,
    takeMaterial(owner) {
      calls.take++;
      return owner === slot && calls.take === 1
        ? { observation: materialProvenance, bytes: material }
        : undefined;
    },
    discardMaterial(owner) {
      calls.discard++;
      if (owner === slot) material.fill(0);
    },
  };
  const receiver = (original: unknown = binding) =>
    createSigningMailDispatch(original, slot, adapters);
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
    marker,
    materialProvenance,
    receiver,
    relay,
    settler,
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
    },
  );

  it.each([
    "unauthenticated",
    "wrong audience",
    "missing committed marker",
    "crossed operation",
    "crossed assigned flow",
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
      case "crossed assigned flow":
        marker.binding = { ...binding, assignedFlowId: id(99) };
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

  it("clears and consumes custody for a malformed wrapper", async () => {
    const fixture = await makeFixture("code");
    const malformed = fixture.receiver({
      ...fixture.binding,
      assignedFlowId: null,
    });
    expect(fixture.calls.discard).toBe(1);

    await fixture.withRelay(async (invoke) => {
      expect(
        await malformed(fixture.channel, fixture.cancellation.signal),
      ).toEqual({ status: "denied" });
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(fixture.calls.auth).toBe(0);
    expect(fixture.calls.take).toBe(0);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it("clears a valid code taken from another issuance", async () => {
    const fixture = await makeFixture("code");
    const crossedBytes = Buffer.from("87654321");
    const takeMaterial = fixture.adapters.takeMaterial;
    fixture.adapters.takeMaterial = (slot) => {
      const original = takeMaterial(slot);
      if (!original) return undefined;
      return {
        observation: {
          ...fixture.materialProvenance,
          binding: { ...fixture.binding, issuanceCommandId: id(99) },
        },
        bytes: crossedBytes,
      };
    };
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(crossedBytes.every((byte) => byte === 0)).toBe(true);
    expect(fixture.calls.take).toBe(1);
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
    expect(fixture.calls.take).toBe(0);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it.each([
    "cancellation",
    "database budget expiry",
    "monotonic expiry",
    "custody replacement",
  ] as const)(
    "denies %s after final inspection before taking custody",
    async (change) => {
      const fixture = await makeFixture("code");
      let now = 100;
      let changed = false;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
      const readTime = fixture.adapters.readDatabaseTimeUpperBound;
      fixture.adapters.readDatabaseTimeUpperBound = () => {
        const sample = readTime();
        if (fixture.calls.authority === 2 && !changed) {
          // This sample still passes. The change runs before the awaiting
          // receiver resumes and calls the custody adapter.
          queueMicrotask(() => {
            changed = true;
            switch (change) {
              case "cancellation":
                fixture.cancellation.abort();
                break;
              case "database budget expiry":
                fixture.state.databaseNow = sendBy - budgetMs;
                break;
              case "monotonic expiry":
                now +=
                  sendBy -
                  fixture.authority.checkedAt -
                  fixture.authority.uncertaintyMs;
                break;
              case "custody replacement":
                fixture.adapters.readCurrentCustody = () => ({
                  ...fixture.custody,
                  slot: {},
                });
                break;
            }
          });
        }
        return sample;
      };

      try {
        await fixture.withRelay(async (invoke) => {
          expect(await invoke()).toEqual({ status: "denied" });
          // Let the receiver's continuation run after an abort settles it.
          await new Promise<void>((resolve) => setImmediate(resolve));
          expect(await invoke()).toEqual({ status: "denied" });
        });
        expect(changed).toBe(true);
        expect(fixture.calls.take).toBe(0);
        expect(fixture.calls.submit).toBe(0);
        expect(fixture.relay.counts).toMatchObject({
          connections: 0,
          messages: 0,
        });
      } finally {
        clock.mockRestore();
      }
    },
  );

  it("zeroes transferred bytes if cancellation runs during custody transfer", async () => {
    const fixture = await makeFixture("code");
    const bytes = Buffer.from("01234567");
    const takeMaterial = fixture.adapters.takeMaterial;
    fixture.adapters.takeMaterial = (slot) => {
      const original = takeMaterial(slot);
      if (!original) return undefined;
      fixture.cancellation.abort();
      return { ...original, bytes };
    };

    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(bytes.every((byte) => byte === 0)).toBe(true);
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

  it("denies budget equality at a fractional monotonic cutoff", async () => {
    const fixture = await makeFixture("code");
    fixture.authority.uncertaintyMs =
      sendBy - fixture.authority.checkedAt - budgetMs;
    const clock = vi.spyOn(performance, "now").mockReturnValue(100.1);
    try {
      await fixture.withRelay(async (invoke) => {
        expect(await invoke()).toEqual({ status: "denied" });
      });
      expect(fixture.calls.take).toBe(0);
      expect(fixture.relay.counts.connections).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("requires the full budget at the final clock sample", async () => {
    const fixture = await makeFixture("code");
    let samples = 0;
    fixture.state.atConnect = () => {
      fixture.adapters.readDatabaseTimeUpperBound = () =>
        samples++ === 0 ? startedAt + 120 : sendBy - budgetMs;
    };

    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(samples).toBe(2);
    expect(fixture.calls.submit).toBe(1);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it("closes connection admission immediately after a denial", async () => {
    const fixture = await makeFixture("code");
    let firstAdmission: boolean | undefined;
    let discardsAtDenial = 0;
    fixture.state.atConnect = (admit) => {
      fixture.state.databaseNow = sendBy;
      firstAdmission = admit();
      discardsAtDenial = fixture.calls.discard;
      fixture.state.databaseNow = startedAt + 120;
    };

    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(firstAdmission).toBe(false);
    expect(discardsAtDenial).toBe(1);
    expect(fixture.calls.submit).toBe(1);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it.each(["connection", "message"] as const)(
    "stops before %s use if the transport expires after admission",
    async (gate) => {
      const fixture = await makeFixture("code");
      let now = 100;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
      fixture.state.atConnect = () => {
        now += 50;
      };
      fixture.state.afterAdmission = (admitted) => {
        if (admitted === gate) now = 100 + budgetMs;
      };

      try {
        await fixture.withRelay(async (invoke) => {
          expect(await invoke()).toMatchObject({
            status: "unknown",
            binding: fixture.binding,
          });
        });
        expect(fixture.relay.counts).toMatchObject({
          connections: gate === "connection" ? 0 : 1,
          auth: gate === "connection" ? 0 : 1,
          mail: 0,
          data: 0,
          messages: 0,
        });
      } finally {
        clock.mockRestore();
      }
    },
  );

  it("denies an authority change on the final check", async () => {
    const fixture = await makeFixture("invitation");
    const readAuthority = fixture.adapters.readCurrentAuthority;
    fixture.adapters.readCurrentAuthority = async (signal) => {
      if (fixture.calls.authority === 1) fixture.authority.version = id(99);
      return readAuthority(signal);
    };
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toEqual({ status: "denied" });
    });
    expect(fixture.calls.take).toBe(0);
    expect(fixture.calls.submit).toBe(0);
    expect(fixture.relay.counts.connections).toBe(0);
  });

  it("ends message admission after custody is replaced", async () => {
    const fixture = await makeFixture("invitation");
    const readCustody = fixture.adapters.readCurrentCustody;
    let firstAdmission: boolean | undefined;
    let discardsAtDenial = 0;
    fixture.state.atData = (admit) => {
      fixture.adapters.readCurrentCustody = () => ({
        ...fixture.custody,
        slot: {},
      });
      firstAdmission = admit();
      discardsAtDenial = fixture.calls.discard;
      fixture.adapters.readCurrentCustody = readCustody;
    };
    await fixture.withRelay(async (invoke) => {
      expect(await invoke()).toMatchObject({
        status: "unknown",
        binding: fixture.binding,
      });
    });
    expect(firstAdmission).toBe(false);
    expect(discardsAtDenial).toBe(1);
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
      expect(await invoke()).toMatchObject({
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
  });

  it.each(["invitation", "code"] as const)(
    "hands off late %s acceptance only after independent unknown settlement",
    async (kind) => {
      const fixture = await makeFixture(kind);
      fixture.state.atObservation = () => fixture.cancellation.abort();
      await fixture.withRelay(async (invoke) => {
        const result = await invoke();
        if (result.status !== "unknown") {
          throw new Error("Expected uncertainty.");
        }
        const { takeLateAcceptance, ...unknown } = result;
        expect(unknown).toEqual({
          status: "unknown",
          binding: fixture.binding,
        });

        const commit = deferred<unknown>();
        const history: string[] = [];
        const late = takeLateAcceptance(commit.promise).then((acceptance) => {
          if (acceptance) history.push(acceptance.status);
          return acceptance;
        });
        // The actual relay reply has already arrived. Give a premature handoff
        // time to reach the independent observer while its commit is pending.
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(fixture.relay.counts.finalReplies).toBe(1);
        expect(history).toEqual([]);
        const unconfirmed = await takeLateAcceptance(Promise.resolve(true));
        expect(unconfirmed).toBeUndefined();

        history.push(unknown.status);
        const confirmation = fixture.settler.confirm(result);
        commit.resolve(confirmation);
        expect(await late).toEqual({
          status: "accepted",
          binding: fixture.binding,
        });
        expect(history).toEqual(["unknown", "accepted"]);
        expect(
          await takeLateAcceptance(Promise.resolve(confirmation)),
        ).toBeUndefined();
      });
      expect(fixture.relay.counts).toMatchObject({
        connections: 1,
        messages: 1,
        finalReplies: 1,
      });
    },
  );

  it("rejects crossed confirmations from concurrent dispatches", async () => {
    const settler = makeSettler();
    const left = await makeFixture("code", { settler });
    const right = await makeFixture("code", { settler, coordinateOffset: 40 });
    left.state.atObservation = () => left.cancellation.abort();
    right.state.atObservation = () => right.cancellation.abort();

    await left.withRelay(async (invokeLeft) => {
      await right.withRelay(async (invokeRight) => {
        const results = await Promise.all([invokeLeft(), invokeRight()]);
        const [first, second] = results;
        if (first.status !== "unknown" || second.status !== "unknown") {
          throw new Error("Expected uncertainty for both dispatches.");
        }

        const firstCommit = Promise.resolve(settler.confirm(first));
        expect(await second.takeLateAcceptance(firstCommit)).toBeUndefined();
        const secondCommit = Promise.resolve(settler.confirm(second));
        expect(await first.takeLateAcceptance(secondCommit)).toBeUndefined();
        expect(await first.takeLateAcceptance(firstCommit)).toEqual({
          status: "accepted",
          binding: left.binding,
        });
        expect(await second.takeLateAcceptance(secondCommit)).toEqual({
          status: "accepted",
          binding: right.binding,
        });
      });
    });
  });

  it("keeps an exact reply after the transport cutoff historical", async () => {
    let now = 100;
    const fixture = await makeFixture("code", {
      onMessage() {
        now = 100 + budgetMs;
      },
    });
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    fixture.state.atConnect = () => {
      now += 50;
    };
    try {
      await fixture.withRelay(async (invoke) => {
        const result = await invoke();
        if (result.status !== "unknown") {
          throw new Error("Expected uncertainty after the transport cutoff.");
        }
        expect(fixture.relay.counts.finalReplies).toBe(1);
        const confirmation = Promise.resolve(fixture.settler.confirm(result));
        expect(await result.takeLateAcceptance(confirmation)).toEqual({
          status: "accepted",
          binding: fixture.binding,
        });
      });
    } finally {
      clock.mockRestore();
    }
  });

  it.each(["unknown-final", "lost-final"] as const)(
    "keeps an ambiguous %s unknown with no retry",
    async (fault) => {
      const fixture = await makeFixture("code", { fault });
      await fixture.withRelay(async (invoke) => {
        expect(await invoke()).toMatchObject({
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
    },
  );
});
