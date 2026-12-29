// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import * as guestCredentials from "../guest-credentials.ts";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import type { PrepareArguments, RedemptionAdapter } from "./contracts.ts";
import { respondToGuestRedemption } from "./response.ts";
import { loadGuestRedemptionWorker } from "./worker.ts";

const companyId = randomUUID();
const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const now = Date.UTC(2026, 11, 28, 12);
const invitationKeyVersion = 3;
const proofKeyGeneration = 2;
const invitationExpiresAt = now + 60_000;
const authorityExpiresAt = now + 700_000;
const settings = {
  companyId,
  origin,
  invitationKeyVersion,
  proofKeyGeneration,
  servicePrincipalId: randomUUID(),
  workerInstanceId: randomUUID(),
};

function observation(
  command: string,
  value: object,
  proof: string,
  headers?: { cookie: string[]; "x-opencharter-guest-tab": string[] },
) {
  return {
    method: "POST",
    authority,
    path: "/signing/guest/" + command,
    redirected: false,
    headers: {
      host: [authority],
      origin: [origin],
      "sec-fetch-site": ["same-origin"],
      "content-type": ["application/json"],
      "x-opencharter-csrf": [proof],
      ...headers,
    },
    body: Buffer.from(JSON.stringify(value)),
  };
}

function fixture(family: "signer" | "viewer" = "signer") {
  const broker = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const landingProof = broker.issueLandingProof({
    family,
    now,
    expiresAt: now + 30_000,
  });
  const admitted = broker.readGuestCommand(
    observation("start", { family }, landingProof),
    now,
  );
  if (admitted?.command !== "start") throw new Error("Fixture start rejected.");

  const start = proofs.issueStart(admitted.family, now);
  const other = proofs.issueStart(family, now);
  const { flowId } = start.tab;
  const scope = {
    companyId,
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
  };
  const purpose = family === "signer" ? "sign" : "view";

  function issueInvitation(
    purpose: GuestCredentialScope["purpose"],
    tenant = companyId,
    version = invitationKeyVersion,
  ) {
    const input = { ...scope, companyId: tenant };
    return loadGuestCredentials(version).issueInvitation(
      purpose === "final-confirmation"
        ? { ...input, purpose, attemptId: randomUUID() }
        : { ...input, purpose, attemptId: null },
      invitationExpiresAt,
      now,
    );
  }

  const invitation = issueInvitation(purpose);

  function redeem(
    credential = invitation.credential,
    tab = start.tab.proof,
    proof = start.tab.commands.redeem,
  ) {
    const name = "__Secure-oc-guest-pre-";
    const command = broker.readGuestCommand(
      observation("redeem", { flowId, invitation: credential }, proof, {
        cookie: [
          name + other.tab.flowId + "=" + other.cookie,
          name + flowId + "=" + start.cookie,
        ],
        "x-opencharter-guest-tab": [tab],
      }),
      now,
    );
    if (command?.command !== "redeem") {
      throw new Error("Fixture redeem rejected.");
    }
    return command;
  }

  const { binding, current } = start.durable;
  const prepared = {
    continuationId: randomUUID(),
    invitationId: randomUUID(),
    checkedAt: now,
    admissionExpiresAt: invitationExpiresAt,
    challengeExpiresAt: now + 600_000,
    startedAt: binding.startedAt,
    expiresAt: binding.expiresAt,
    cookieVerifier: binding.cookieVerifier,
    tabVerifier: binding.tabVerifier,
    redeemVerifier: current.redeem,
    continueVerifier: current.continue,
    logoutVerifier: current.logout,
  };

  return {
    proofs,
    start,
    other,
    flowId,
    scope,
    purpose,
    family,
    invitation,
    issueInvitation,
    redeem,
    prepared,
  };
}

type Fixture = ReturnType<typeof fixture>;
type RunTransaction = RedemptionAdapter["runFirstCodeTransaction"];
type Commands = Parameters<Parameters<RunTransaction>[0]>[0];
type Prepared = Fixture["prepared"];
type VerifyInCustody = (
  verifier: string,
  target: Parameters<Commands["issue"]>[0],
) => boolean;

const tx = { backendPid: 12, xid: "123", loginRole: "signing_worker" };
function prepareReply(row: Prepared, arrivedAt = performance.now()) {
  return { row, transaction: tx, arrivedAt };
}

function committed(target: Parameters<Commands["issue"]>[0]) {
  return { target, commandTag: "COMMIT", readyStatus: "I" };
}

function harness(
  data: Fixture,
  changes: Partial<RedemptionAdapter> = {},
  verifyInCustody?: VerifyInCustody,
) {
  const state = {
    now,
    authorityExpiresAt,
    invitationKeyVersion,
    proofKeyGeneration,
  };
  const prepared: Prepared = { ...data.prepared };
  let matches = false;
  let preparedArgs: PrepareArguments | undefined;
  const readStart = vi.fn<RedemptionAdapter["readStart"]>(async (selector) => {
    if (
      selector.companyId !== companyId ||
      selector.flowId !== data.flowId ||
      Object.keys(selector).length !== 2
    ) {
      throw new Error("Unexpected fixture selector.");
    }
    return data.start.durable;
  });
  const prepare = vi.fn<Commands["prepare"]>(async (args) => {
    preparedArgs = args;
    return prepareReply(prepared);
  });
  const checkAuthority = vi.fn<Commands["checkAuthority"]>(
    async ({ identity, transaction }) => {
      const args = preparedArgs;
      matches =
        !!args &&
        args.scope.companyId === companyId &&
        args.scope.envelopeId === data.scope.envelopeId &&
        args.scope.reviewRevisionId === data.scope.reviewRevisionId &&
        args.scope.assignmentId === data.scope.assignmentId &&
        args.scope.purpose === data.purpose &&
        args.scope.attemptId === null &&
        args.companyId === companyId &&
        args.origin === origin &&
        args.family === data.family &&
        args.flowId === data.flowId &&
        args.bindingGeneration === 1 &&
        args.commandGeneration === 1 &&
        args.invitationKeyVersion === invitationKeyVersion &&
        args.proofKeyGeneration === proofKeyGeneration &&
        args.invitationExpiresAt === invitationExpiresAt &&
        args.invitationVerifier === data.invitation.verifier &&
        args.authorityExpiresAt === state.authorityExpiresAt &&
        new Set([
          args.operationId,
          args.issuanceCommandId,
          args.challengeId,
          identity.custodyOwnerId,
        ]).size === 4 &&
        identity.invitationId === data.prepared.invitationId &&
        identity.servicePrincipalId === settings.servicePrincipalId &&
        identity.workerInstanceId === settings.workerInstanceId &&
        identity.flowId === data.flowId &&
        identity.operationId === args.operationId &&
        identity.issuanceCommandId === args.issuanceCommandId &&
        identity.challengeId === args.challengeId &&
        Object.isFrozen(identity) &&
        Object.isFrozen(args.scope) &&
        Object.isFrozen(args) &&
        Object.isFrozen(transaction);
      const evidence = {
        confirmed: true,
        checkedAt: state.now,
        expiresAt: state.authorityExpiresAt,
      };
      return {
        identity,
        transaction,
        authority: evidence,
        stage: evidence,
        contact: evidence,
        source: evidence,
        release: evidence,
      };
    },
  );
  const issue = vi.fn<Commands["issue"]>(
    async (target, request, requireLive) => {
      requireLive();
      matches &&=
        request.continuationId === data.prepared.continuationId &&
        request.workerConfirmed &&
        Object.keys(request).length === 3 &&
        (verifyInCustody?.(request.challengeVerifier, target) ?? true);
      return {
        target,
        command: "issue_signing_guest_first_code",
        issuedAt: state.now,
        challengeExpiresAt: prepared.challengeExpiresAt,
        bundleExpiresAt: state.authorityExpiresAt,
      };
    },
  );
  const finish = vi.fn<Commands["finish"]>(
    async (target, request, requireLive) => {
      requireLive();
      matches &&=
        request.continuationId === data.prepared.continuationId &&
        Object.keys(request).length === 2 &&
        Object.keys(request.durable).length === 1 &&
        request.durable.current.context.issuedAt === state.now &&
        request.durable.current.context.challenge.expiresAt ===
          prepared.challengeExpiresAt &&
        request.durable.current.context.challenge.invitationVerifier ===
          data.invitation.verifier;
      return { command: "finish_signing_guest_first_code", target };
    },
  );
  const commands = { prepare, checkAuthority, issue, finish };
  const run = vi.fn<RunTransaction>(async (use) => {
    const { target, requireLive } = await use(commands);
    requireLive();
    return committed(target);
  });
  const worker = loadGuestRedemptionWorker(settings, {
    readState: () => state,
    readStart,
    runFirstCodeTransaction: run,
    ...changes,
  });

  return {
    worker,
    state,
    prepared,
    readStart,
    run,
    ...commands,
    matched: () => matches,
  };
}

async function expectUnavailable(completion: Promise<unknown> | undefined) {
  // Keep any returned proofs out of assertion diagnostics.
  expect((await completion) === "unavailable").toBe(true);
}

function useDeadlineTimers() {
  vi.useFakeTimers({ now, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockImplementation(() => Date.now() - now);
}

function waitForDeadline() {
  return new Promise<never>(() => {});
}

function waitAfterSubmission(
  _target: unknown,
  _request: unknown,
  requireLive: () => void,
) {
  requireLive();
  return waitForDeadline();
}

async function expectDeadline(
  pending: Promise<unknown> | undefined,
  signal: AbortSignal | undefined,
  remaining: number,
) {
  let settled = false;
  void pending?.then(() => {
    settled = true;
  });

  await vi.advanceTimersByTimeAsync(remaining - 1);
  expect(signal?.aborted === false).toBe(true);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal?.aborted === true).toBe(true);
  expect(settled).toBe(true);
  await expectUnavailable(pending);
  expect(vi.getTimerCount()).toBe(0);
}

beforeEach(() => {
  vi.stubEnv(
    "APP_SIGNING_GUEST_LANDING_KEY",
    Buffer.alloc(32, 1).toString("base64"),
  );
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 3).toString("base64"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("initial guest redemption admission", () => {
  it.each(["signer", "viewer"] as const)(
    "pins one authenticated %s start and T163 projection",
    async (family) => {
      const data = fixture(family);
      const { worker, prepare, finish, matched } = harness(data);
      const handle = worker(data.redeem());
      expect(typeof (await handle?.complete())).toBe("object");
      expect(matched()).toBe(true);
      await expectUnavailable(handle?.complete());
      handle?.abort();
      expect(prepare.mock.calls.length).toBe(1);
      expect(finish.mock.calls.length).toBe(1);
    },
  );

  it.each(["signer", "viewer"] as const)(
    "binds the %s code privately and serves only the committed tab proofs",
    async (family) => {
      const data = fixture(family);
      let verifyInCustody: VerifyInCustody | undefined;
      vi.spyOn(guestCredentials, "loadGuestCredentials").mockImplementationOnce(
        (version) => {
          const credentials = loadGuestCredentials(version);
          return {
            ...credentials,
            issueCode(context, at) {
              const issued = credentials.issueCode(context, at);
              verifyInCustody = (verifier, target) =>
                credentials.verifyCode(issued.code, context, verifier, at) &&
                !credentials.verifyCode(
                  issued.code,
                  { ...context, challengeId: randomUUID() },
                  verifier,
                  at,
                ) &&
                !credentials.verifyCode(
                  issued.code,
                  { ...context, expiresAt: context.expiresAt - 1 },
                  verifier,
                  at,
                ) &&
                context.challengeId === target.identity.challengeId &&
                context.invitationVerifier === data.invitation.verifier &&
                context.expiresAt === data.prepared.challengeExpiresAt;
              return issued;
            },
          };
        },
      );
      const { worker, finish, matched } = harness(data, {}, (...args) => {
        const result = verifyInCustody?.(...args) === true;
        verifyInCustody = undefined;
        return result;
      });
      const handoff = data.redeem();
      const handle = worker(handoff);
      const reply = await handle?.complete();
      if (!reply || reply === "unavailable") {
        throw new Error("Fixture issuance rejected.");
      }

      const response = await respondToGuestRedemption(
        handoff,
        () => now,
        async () => reply,
        new AbortController().signal,
      );
      expect(response.status).toBe(200);
      const cacheControl = response.headers.get("Cache-Control");
      expect(cacheControl === "private, no-store").toBe(true);
      const referrerPolicy = response.headers.get("Referrer-Policy");
      expect(referrerPolicy === "no-referrer").toBe(true);
      expect(response.headers.has("Content-Security-Policy")).toBe(true);
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect((await response.text()) === JSON.stringify(reply.tab)).toBe(true);
      const tabKeys = Object.keys(reply.tab).sort().join(",");
      expect(tabKeys === "challengeId,commands,flowId").toBe(true);
      expect(matched()).toBe(true);

      const stored = finish.mock.calls[0]?.[1].durable.current;
      if (!stored) throw new Error("Fixture durable projection missing.");
      const { binding } = data.start.durable;
      const request = {
        ...handoff.request,
        challengeId: reply.tab.challengeId,
      };
      const live = {
        expiresAt: authorityExpiresAt,
        challenge: { id: reply.tab.challengeId, state: "pending" as const },
      };
      for (const command of ["verify", "resend", "logout"] as const) {
        expect(
          data.proofs.verifyCurrent(
            binding,
            stored,
            { ...request, proof: reply.tab.commands[command] },
            command,
            live,
            now,
          ),
        ).toBe(true);
      }

      const nextChallenge = {
        ...stored.context.challenge,
        challengeId: randomUUID(),
        issuedAt: now + 1,
      };
      const next = data.proofs.issueCodeEntry(
        binding,
        stored,
        nextChallenge,
        authorityExpiresAt,
        now + 1,
      );
      expect(
        data.proofs.verifyRetainedContinue(
          binding,
          {
            source: stored.context,
            verifier: stored.continue,
            resultInvitationId: nextChallenge.invitationId,
            resultChallengeId: nextChallenge.challengeId,
            firstResultGeneration: 3,
            expiresAt: invitationExpiresAt,
          },
          next.durable.current,
          { ...request, proof: reply.tab.commands.continue },
          {
            ...live,
            challenge: { ...live.challenge, id: nextChallenge.challengeId },
          },
          now + 1,
        ),
      ).toBe(true);
      handle?.abort();
    },
  );

  it("copies the handoff before asynchronous work", async () => {
    const data = fixture();
    const { worker, matched } = harness(data);
    const valid = data.redeem();
    const input = { ...valid, request: { ...valid.request } };
    const handle = worker(input);
    input.invitation = "";
    input.request.proof = "";
    expect(typeof (await handle?.complete())).toBe("object");
    expect(matched()).toBe(true);
    handle?.abort();
  });

  it("rejects extra fields, accessors and mismatched command forms", () => {
    const data = fixture();
    const { worker, readStart } = harness(data);
    const command = data.redeem();
    let observed = false;
    const accessor = {
      ...command,
      get invitation() {
        observed = true;
        return command.invitation;
      },
    };
    const wrong = [
      { ...command, family: "signer" },
      { ...command, command: "continue" },
      { ...command, request: { ...command.request, origin: origin + "/" } },
      {
        ...command,
        request: { ...command.request, challengeId: randomUUID() },
      },
      {
        ...command,
        request: { ...command.request, cookie: data.other.cookie },
      },
      accessor,
      new Proxy(command, {}),
    ];
    expect(wrong.every((value) => worker(value) === undefined)).toBe(true);
    expect(observed).toBe(false);
    expect(readStart.mock.calls.length).toBe(0);
  });

  it("authenticates both proof and invitation before prepare", async () => {
    const data = fixture();
    const { worker, prepare, run } = harness(data);
    const { credential } = data.invitation;
    const tag = credential.lastIndexOf(".") + 1;
    const different = credential[tag] === "A" ? "B" : "A";
    const wrong = [
      data.redeem(credential, data.other.tab.proof),
      data.redeem(
        credential,
        data.start.tab.proof,
        data.start.tab.commands.logout,
      ),
      data.redeem(
        credential.slice(0, tag) + different + credential.slice(tag + 1),
      ),
      data.redeem(data.issueInvitation("view").credential),
      data.redeem(data.issueInvitation("final-confirmation").credential),
      data.redeem(data.issueInvitation("sign", randomUUID()).credential),
      data.redeem(data.issueInvitation("sign", companyId, 1).credential),
    ];
    for (const command of wrong) {
      await expectUnavailable(worker(command)?.complete());
    }
    const viewer = fixture("viewer");
    const byViewer = harness(viewer);
    const signInvitation = viewer.issueInvitation("sign");
    const signOnViewer = viewer.redeem(signInvitation.credential);
    await expectUnavailable(byViewer.worker(signOnViewer)?.complete());
    expect(byViewer.run.mock.calls.length).toBe(0);
    expect(prepare.mock.calls.length).toBe(0);
    expect(run.mock.calls.length).toBe(0);
  });

  it("denies stale state and inactive generations", async () => {
    const data = fixture();
    const { worker, state, run } = harness(data);
    const command = data.redeem();
    for (const invalidTime of [
      now - 1,
      invitationExpiresAt,
      data.prepared.expiresAt,
      Number.NaN,
    ]) {
      state.now = invalidTime;
      await expectUnavailable(worker(command)?.complete());
    }
    state.now = now;
    state.proofKeyGeneration++;
    await expectUnavailable(worker(command)?.complete());
    state.proofKeyGeneration--;
    state.invitationKeyVersion++;
    await expectUnavailable(worker(command)?.complete());
    expect(run.mock.calls.length).toBe(0);
  });

  it("rejects a substituted independently loaded start", async () => {
    const data = fixture();
    const { worker, run } = harness(data, {
      readStart: async () => data.other.durable,
    });
    await expectUnavailable(worker(data.redeem())?.complete());
    expect(run.mock.calls.length).toBe(0);
  });

  it.each([
    "cookieVerifier",
    "tabVerifier",
    "redeemVerifier",
    "continueVerifier",
    "logoutVerifier",
  ] as const)("rejects a changed locked %s", async (field) => {
    const data = fixture();
    const { worker, prepared, prepare, checkAuthority } = harness(data);
    prepared[field] = Buffer.alloc(32, 19).toString("base64url");
    await expectUnavailable(worker(data.redeem())?.complete());
    expect(prepare.mock.calls.length).toBe(1);
    expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
    expect(checkAuthority.mock.calls.length).toBe(0);
  });

  it.each([
    { invitationId: null },
    { continuationId: null },
    { expiresAt: now },
    { startedAt: now - 1 },
    { checkedAt: now - 1 },
    { checkedAt: now + 1 },
    { admissionExpiresAt: now },
    { admissionExpiresAt: invitationExpiresAt + 1 },
    { challengeExpiresAt: now },
    { challengeExpiresAt: now + 600_001 },
    { invitationKeyVersion: 1 },
  ])("rejects invalid locked projections", async (replacement) => {
    const data = fixture();
    const { worker, prepared, checkAuthority } = harness(data);
    Object.assign(prepared, replacement);
    await expectUnavailable(worker(data.redeem())?.complete());
    expect(checkAuthority.mock.calls.length).toBe(0);
  });

  it.each(["expiry", "rotation", "authority", "clock"] as const)(
    "rechecks %s after the prepare wait and rolls back",
    async (reason) => {
      const data = fixture();
      const { worker, state, prepare, checkAuthority } = harness(data);
      prepare.mockImplementationOnce(async () => {
        switch (reason) {
          case "expiry":
            state.now = invitationExpiresAt;
            break;
          case "rotation":
            state.invitationKeyVersion++;
            break;
          case "authority":
            state.authorityExpiresAt++;
            break;
          case "clock":
            state.now--;
            break;
        }
        return prepareReply(data.prepared);
      });
      await expectUnavailable(worker(data.redeem())?.complete());
      expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
      expect(checkAuthority.mock.calls.length).toBe(0);
    },
  );

  it("preserves the independent worker and invitation deadlines", async () => {
    const data = fixture();
    const { worker, state, prepared, checkAuthority } = harness(data);
    const shorter = now + 30_000;
    state.authorityExpiresAt = shorter;
    prepared.admissionExpiresAt = shorter;
    prepared.challengeExpiresAt = shorter;
    const handle = worker(data.redeem());
    expect(typeof (await handle?.complete())).toBe("object");
    expect(
      checkAuthority.mock.calls[0]?.[0].identity.authorityExpiresAt === shorter,
    ).toBe(true);
    handle?.abort();
  });

  it.each(["expiry", "abort"] as const)(
    "closes an unused handoff on %s",
    async (reason) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const data = fixture();
      const { worker, readStart, run } = harness(data);
      const handle = worker(data.redeem());
      if (!handle) throw new Error("Fixture handoff rejected.");
      expect(vi.getTimerCount()).toBe(1);

      if (reason === "expiry") {
        vi.advanceTimersByTime(5_000);
      } else {
        handle.abort();
      }

      expect(vi.getTimerCount()).toBe(0);
      await expectUnavailable(handle.complete());
      expect(readStart.mock.calls.length).toBe(0);
      expect(run.mock.calls.length).toBe(0);
    },
  );

  it("rejects completion at the handoff deadline before its timer runs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const data = fixture();
    const { worker, readStart, run } = harness(data);
    const handle = worker(data.redeem());
    if (!handle) throw new Error("Fixture handoff rejected.");

    clock.mockReturnValue(5_100);
    expect(vi.getTimerCount()).toBe(1);
    await expectUnavailable(handle.complete());
    expect(vi.getTimerCount()).toBe(0);
    expect(readStart.mock.calls.length).toBe(0);
    expect(run.mock.calls.length).toBe(0);
  });

  it("keeps the handoff deadline through the pending start lookup", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const data = fixture();
    const { worker, readStart, run } = harness(data);
    const handle = worker(data.redeem());
    if (!handle) throw new Error("Fixture handoff rejected.");

    clock.mockReturnValue(4_900);
    readStart.mockImplementationOnce(async () => {
      clock.mockReturnValue(5_100);
      return data.start.durable;
    });

    await expectUnavailable(handle.complete());
    expect(vi.getTimerCount()).toBe(0);
    expect(readStart.mock.calls.length).toBe(1);
    expect(readStart.mock.calls[0]?.[1].aborted).toBe(true);
    expect(run.mock.calls.length).toBe(0);
  });

  it("stops aborted and repeated in-flight calls", async () => {
    const data = fixture();
    const { worker, prepare, checkAuthority } = harness(data);
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: (result: Prepared) => void;
    const reply = new Promise<Prepared>((resolve) => {
      release = resolve;
    });
    prepare.mockImplementationOnce(() => {
      entered();
      return reply.then((row) => prepareReply(row));
    });

    const handle = worker(data.redeem());
    if (!handle) throw new Error("Fixture handoff rejected.");
    const pending = handle.complete();
    await waiting;
    await expectUnavailable(handle.complete());
    handle.abort();
    release(data.prepared);

    await expectUnavailable(pending);
    expect(prepare.mock.calls.length).toBe(1);
    expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
    expect(checkAuthority.mock.calls.length).toBe(0);
  });

  it("rolls back refused, missing and expired command completion", async () => {
    const data = fixture();
    const { worker, state, issue, finish } = harness(data);
    issue.mockRejectedValueOnce(new Error("Fixture failure."));
    await expectUnavailable(worker(data.redeem())?.complete());

    finish.mockImplementationOnce(async (target, _request, requireLive) => {
      requireLive();
      state.now = target.custodyExpiresAt;
      return { command: "finish_signing_guest_first_code", target };
    });
    await expectUnavailable(worker(data.redeem())?.complete());

    state.now = now;
    finish.mockResolvedValueOnce(undefined);
    await expectUnavailable(worker(data.redeem())?.complete());
    const aborted = finish.mock.calls.every(([, , , signal]) => signal.aborted);
    expect(aborted).toBe(true);
  });

  it.each(["authority", "stage", "contact", "source", "release"] as const)(
    "denies issue without a fresh independent %s confirmation",
    async (check) => {
      const data = fixture();
      const { worker, checkAuthority, issue } = harness(data);
      const implementation = checkAuthority.getMockImplementation();
      if (!implementation) throw new Error("Fixture check missing.");
      for (const replacement of [
        undefined,
        { confirmed: true, checkedAt: now - 1, expiresAt: now },
      ]) {
        checkAuthority.mockImplementationOnce(async (...params) => {
          const observed = await implementation(...params);
          if (!observed || typeof observed !== "object") {
            throw new Error("Fixture check rejected.");
          }
          return { ...observed, [check]: replacement };
        });
        await expectUnavailable(worker(data.redeem())?.complete());
      }
      expect(issue.mock.calls.length).toBe(0);
    },
  );

  it("keeps the data row cutoff through delayed readiness", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const data = fixture();
    const { worker, prepare, issue } = harness(data);
    prepare.mockImplementationOnce(async () => {
      clock.mockReturnValue(600);
      return prepareReply(data.prepared, 100);
    });
    await expectUnavailable(worker(data.redeem())?.complete());
    expect(issue.mock.calls.length).toBe(0);
  });

  it.each([
    "operation",
    "transaction",
    "challenge",
    "issued",
    "expiry",
    "bundle",
    "surplus",
  ] as const)("rejects %s issue evidence", async (field) => {
    const data = fixture();
    const { worker, issue, finish, state } = harness(data);
    issue.mockImplementationOnce(async (target, _request, requireLive) => {
      requireLive();
      const real = {
        target,
        command: "issue_signing_guest_first_code",
        issuedAt: state.now,
        challengeExpiresAt: data.prepared.challengeExpiresAt,
        bundleExpiresAt: state.authorityExpiresAt,
      };
      switch (field) {
        case "operation":
          return {
            ...real,
            target: {
              ...target,
              identity: { ...target.identity, operationId: randomUUID() },
            },
          };
        case "transaction":
          return {
            ...real,
            target: {
              ...target,
              transaction: { ...tx, xid: "321" },
            },
          };
        case "challenge":
          return {
            ...real,
            target: {
              ...target,
              identity: { ...target.identity, challengeId: randomUUID() },
            },
          };
        case "issued":
          return { ...real, issuedAt: now + 0.1 };
        case "expiry":
          return { ...real, challengeExpiresAt: real.challengeExpiresAt - 1 };
        case "bundle":
          return { ...real, bundleExpiresAt: real.bundleExpiresAt - 1 };
        case "surplus":
          return { ...real, extra: true };
      }
    });
    await expectUnavailable(worker(data.redeem())?.complete());
    expect(finish.mock.calls.length).toBe(0);
  });

  it.each([
    "lost",
    "rollback",
    "no idle",
    "crossed custody",
    "late",
    "no submit",
  ] as const)("withholds proofs for %s commit", async (kind) => {
    const data = fixture();
    const subject = harness(data);
    subject.run.mockImplementationOnce(async (use) => {
      const { target, requireLive } = await use(subject);
      if (kind !== "no submit") requireLive();
      const confirmed = committed(target);
      switch (kind) {
        case "lost":
          return "commit_unknown";
        case "rollback":
          return { ...confirmed, commandTag: "ROLLBACK" };
        case "no idle":
          return { ...confirmed, readyStatus: "T" };
        case "crossed custody":
          return {
            ...confirmed,
            target: {
              ...target,
              identity: { ...target.identity, custodyOwnerId: randomUUID() },
            },
          };
        case "late":
          subject.state.now = target.custodyExpiresAt;
          return confirmed;
        case "no submit":
          return confirmed;
      }
    });
    const handle = subject.worker(data.redeem());
    await expectUnavailable(handle?.complete());
    await expectUnavailable(handle?.complete());
    expect(subject.finish.mock.calls.length).toBe(1);
    expect(subject.finish.mock.calls[0]?.[3].aborted).toBe(true);
  });

  it("caps custody from the locked database stamp", async () => {
    const data = fixture();
    const { worker, state, checkAuthority } = harness(data);
    const implementation = checkAuthority.getMockImplementation();
    if (!implementation) throw new Error("Fixture check missing.");
    checkAuthority.mockImplementationOnce(async (...params) => {
      state.now += 17;
      return implementation(...params);
    });
    const handle = worker(data.redeem());
    const reply = await handle?.complete();
    if (!reply || reply === "unavailable") {
      throw new Error("Fixture custody rejected.");
    }
    expect(reply.expiresAt).toBe(now + 30_000);
    handle?.abort();
  });

  it("cancels a pending start lookup at the worker authority deadline", async () => {
    useDeadlineTimers();
    const data = fixture();
    const { worker, state, readStart, run } = harness(data);
    state.authorityExpiresAt = now + 100;
    readStart.mockImplementationOnce(waitForDeadline);

    const pending = worker(data.redeem())?.complete();
    await expectDeadline(pending, readStart.mock.calls[0]?.[1], 100);
    expect(run.mock.calls.length).toBe(0);
  });

  it.each(["connection", "prepare"] as const)(
    "cancels pending %s at the invitation deadline",
    async (step) => {
      useDeadlineTimers();
      const data = fixture();
      const { worker, state, run, prepare, checkAuthority } = harness(data);
      state.now = invitationExpiresAt - 100;
      if (step === "connection") {
        run.mockImplementationOnce(waitForDeadline);
      } else {
        prepare.mockImplementationOnce(waitForDeadline);
      }

      const pending = worker(data.redeem())?.complete();
      await vi.advanceTimersByTimeAsync(0);
      const signal =
        step === "connection"
          ? run.mock.calls[0]?.[1]
          : prepare.mock.calls[0]?.[1];
      await expectDeadline(pending, signal, 100);
      expect(run.mock.calls[0]?.[1].aborted).toBe(true);
      expect(checkAuthority.mock.calls.length).toBe(0);
    },
  );

  it("cancels pending authority checks at the locked admission deadline", async () => {
    useDeadlineTimers();
    const data = fixture();
    const { worker, prepared, checkAuthority, issue } = harness(data);
    prepared.admissionExpiresAt = now + 100;
    prepared.challengeExpiresAt = now + 100;
    checkAuthority.mockImplementationOnce(waitForDeadline);

    const pending = worker(data.redeem())?.complete();
    await vi.advanceTimersByTimeAsync(0);
    await expectDeadline(pending, checkAuthority.mock.calls[0]?.[1], 100);
    expect(issue.mock.calls.length).toBe(0);
  });

  it.each(["issue", "finish", "commit"] as const)(
    "cancels pending %s at the code custody deadline",
    async (step) => {
      useDeadlineTimers();
      const data = fixture();
      const subject = harness(data);
      const check = subject.checkAuthority.getMockImplementation();
      if (!check) throw new Error("Fixture check missing.");
      subject.checkAuthority.mockImplementationOnce((...args) => {
        subject.state.now += 29_900;
        return check(...args);
      });

      if (step === "commit") {
        subject.run.mockImplementationOnce(async (use) => {
          const { requireLive } = await use(subject);
          requireLive();
          return waitForDeadline();
        });
      } else {
        subject[step].mockImplementationOnce(waitAfterSubmission);
      }

      const handle = subject.worker(data.redeem());
      const pending = handle?.complete();
      await vi.advanceTimersByTimeAsync(0);
      const command = subject[step === "commit" ? "finish" : step];
      expect(command.mock.calls.length).toBe(1);
      await expectDeadline(pending, subject.run.mock.calls[0]?.[1], 100);
      await expectUnavailable(handle?.complete());
    },
  );

  it.each(["issue", "finish"] as const)(
    "cancels pending %s at the finish submission cutoff",
    async (step) => {
      useDeadlineTimers();
      const data = fixture();
      const subject = harness(data);
      if (step === "issue") {
        subject.issue.mockImplementationOnce(waitAfterSubmission);
      } else {
        subject.finish.mockImplementationOnce(waitForDeadline);
      }

      const pending = subject.worker(data.redeem())?.complete();
      await vi.advanceTimersByTimeAsync(0);
      await expectDeadline(pending, subject[step].mock.calls[0]?.[3], 500);
    },
  );

  it("keeps the transaction live after timely finish submission", async () => {
    useDeadlineTimers();
    const data = fixture();
    const subject = harness(data);
    subject.run.mockImplementationOnce(async (use) => {
      const { target, requireLive } = await use(subject);
      requireLive();
      await new Promise((resolve) => setTimeout(resolve, 501));
      return committed(target);
    });

    const handle = subject.worker(data.redeem());
    const pending = handle?.complete();
    await vi.advanceTimersByTimeAsync(501);
    expect(typeof (await pending)).toBe("object");
    expect(subject.run.mock.calls[0]?.[1].aborted).toBe(false);
    handle?.abort();
  });

  it("disposes confirmed code custody independently of the reply", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const data = fixture();
    const { worker } = harness(data);
    const handle = worker(data.redeem());
    expect(typeof (await handle?.complete())).toBe("object");
    expect(vi.getTimerCount()).toBe(1);
    handle?.abort();
    handle?.abort();
    expect(vi.getTimerCount()).toBe(0);
    await expectUnavailable(handle?.complete());

    const other = worker(data.redeem());
    expect(typeof (await other?.complete())).toBe("object");
    vi.advanceTimersByTime(30_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shortens confirmed code custody when UTC advances during commit", async () => {
    useDeadlineTimers();
    const data = fixture();
    const subject = harness(data);
    subject.run.mockImplementationOnce(async (use) => {
      const { target, requireLive } = await use(subject);
      requireLive();
      subject.state.now = target.custodyExpiresAt - 100;
      return committed(target);
    });

    const handle = subject.worker(data.redeem());
    expect(typeof (await handle?.complete())).toBe("object");
    vi.advanceTimersByTime(99);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps an earlier custody deadline when confirmation projects a later one", async () => {
    useDeadlineTimers();
    const data = fixture();
    const subject = harness(data);
    subject.run.mockImplementationOnce(async (use) => {
      const { target, requireLive } = await use(subject);
      subject.state.now = target.custodyExpiresAt - 100;
      requireLive();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return committed(target);
    });

    const pending = subject.worker(data.redeem())?.complete();
    await vi.advanceTimersByTimeAsync(50);
    expect(typeof (await pending)).toBe("object");
    vi.advanceTimersByTime(49);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns one private error for invalid broker replies", async () => {
    const data = fixture();
    const { worker } = harness(data);
    const handle = worker(data.redeem());
    const reply = await handle?.complete();
    if (!reply || reply === "unavailable") {
      throw new Error("Fixture issuance rejected.");
    }
    for (const replacement of [
      { ...reply, expiresAt: now },
      { ...reply, tab: { ...reply.tab, flowId: randomUUID() } },
      { ...reply, tab: { ...reply.tab, extra: true } },
      undefined,
    ]) {
      const response = await respondToGuestRedemption(
        data.redeem(),
        () => now,
        async () => replacement,
        new AbortController().signal,
      );
      expect(response.status).toBe(400);
      expect(response.headers.has("Set-Cookie")).toBe(false);
      const cacheControl = response.headers.get("Cache-Control");
      expect(cacheControl === "private, no-store").toBe(true);
      const body = await response.text();
      expect(body === '{"error":"Unable to continue."}').toBe(true);
    }
    handle?.abort();
  });

  it("withholds the broker response on a cancelled dispatch", async () => {
    const data = fixture();
    const cancellation = new AbortController();
    let dispatched = false;
    const pending = respondToGuestRedemption(
      data.redeem(),
      () => now,
      () => {
        dispatched = true;
        return new Promise(() => {});
      },
      cancellation.signal,
    );
    cancellation.abort();
    expect(dispatched).toBe(true);
    expect((await pending).status).toBe(400);
  });

  it("requires one transaction callback", async () => {
    const data = fixture();
    const missing = harness(data);
    missing.run.mockResolvedValueOnce("committed");
    await expectUnavailable(missing.worker(data.redeem())?.complete());

    const repeated = harness(data);
    repeated.run.mockImplementationOnce(async (use) => {
      await use(repeated);
      await use(repeated);
      return "committed";
    });
    const outcome = await repeated.worker(data.redeem())?.complete();
    expect(outcome === "unavailable").toBe(true);
    expect(repeated.prepare.mock.calls.length).toBe(1);
    expect(repeated.finish.mock.calls.length).toBe(1);
    expect(repeated.prepare.mock.calls[0]?.[1].aborted).toBe(true);
  });
});
