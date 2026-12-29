// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import type { PrepareArguments, RedemptionAdapter } from "./contracts.ts";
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

function harness(data: Fixture, changes: Partial<RedemptionAdapter> = {}) {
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
    return prepared;
  });
  const continueFirstCode = vi.fn<Commands["continueFirstCode"]>(
    async ({ args, prepared, start, submitBy }, signal) => {
      matches =
        !signal.aborted &&
        args === preparedArgs &&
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
        args.authorityExpiresAt === authorityExpiresAt &&
        new Set([args.operationId, args.issuanceCommandId, args.challengeId])
          .size === 3 &&
        prepared.invitationId === data.prepared.invitationId &&
        prepared.continuationId === data.prepared.continuationId &&
        prepared.checkedAt === data.prepared.checkedAt &&
        prepared.admissionExpiresAt === data.prepared.admissionExpiresAt &&
        prepared.challengeExpiresAt === data.prepared.challengeExpiresAt &&
        start.binding.flowId === data.flowId &&
        Object.isFrozen(start.binding) &&
        Object.isFrozen(start.current.context) &&
        Object.isFrozen(start.current) &&
        Object.isFrozen(args.scope) &&
        Object.isFrozen(args) &&
        Object.isFrozen(prepared) &&
        Number.isFinite(submitBy);
      return "finished";
    },
  );
  const run = vi.fn<RunTransaction>(async (use) => {
    await use({ prepare, continueFirstCode });
    return "committed";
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
    prepare,
    continueFirstCode,
    matched: () => matches,
  };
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
      const { worker, prepare, continueFirstCode, matched } = harness(data);
      const handle = worker(data.redeem());
      expect(await handle?.complete()).toBe("completed");
      expect(matched()).toBe(true);
      expect(await handle?.complete()).toBe("unavailable");
      expect(prepare.mock.calls.length).toBe(1);
      expect(continueFirstCode.mock.calls.length).toBe(1);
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
    expect(await handle?.complete()).toBe("completed");
    expect(matched()).toBe(true);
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
      expect(await worker(command)?.complete()).toBe("unavailable");
    }
    const viewer = fixture("viewer");
    const byViewer = harness(viewer);
    const signInvitation = viewer.issueInvitation("sign");
    const signOnViewer = viewer.redeem(signInvitation.credential);
    expect(await byViewer.worker(signOnViewer)?.complete()).toBe("unavailable");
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
      expect(await worker(command)?.complete()).toBe("unavailable");
    }
    state.now = now;
    state.proofKeyGeneration++;
    expect(await worker(command)?.complete()).toBe("unavailable");
    state.proofKeyGeneration--;
    state.invitationKeyVersion++;
    expect(await worker(command)?.complete()).toBe("unavailable");
    expect(run.mock.calls.length).toBe(0);
  });

  it("rejects a substituted independently loaded start", async () => {
    const data = fixture();
    const { worker, run } = harness(data, {
      readStart: async () => data.other.durable,
    });
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");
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
    const { worker, prepared, prepare, continueFirstCode } = harness(data);
    prepared[field] = Buffer.alloc(32, 19).toString("base64url");
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");
    expect(prepare.mock.calls.length).toBe(1);
    expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
    expect(continueFirstCode.mock.calls.length).toBe(0);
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
    const { worker, prepared, continueFirstCode } = harness(data);
    Object.assign(prepared, replacement);
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");
    expect(continueFirstCode.mock.calls.length).toBe(0);
  });

  it.each(["expiry", "rotation", "authority", "clock"] as const)(
    "rechecks %s after the prepare wait and rolls back",
    async (reason) => {
      const data = fixture();
      const { worker, state, prepare, continueFirstCode } = harness(data);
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
        return data.prepared;
      });
      expect(await worker(data.redeem())?.complete()).toBe("unavailable");
      expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
      expect(continueFirstCode.mock.calls.length).toBe(0);
    },
  );

  it("preserves the independent worker and invitation deadlines", async () => {
    const data = fixture();
    const { worker, state, prepared, continueFirstCode } = harness(data);
    const shorter = now + 30_000;
    state.authorityExpiresAt = shorter;
    prepared.admissionExpiresAt = shorter;
    prepared.challengeExpiresAt = shorter;
    continueFirstCode.mockImplementationOnce(async ({ args, prepared }) => {
      if (
        args.authorityExpiresAt !== shorter ||
        args.invitationExpiresAt !== invitationExpiresAt ||
        prepared.challengeExpiresAt !== shorter
      ) {
        throw new Error("Fixture deadline mismatch.");
      }
      return "finished";
    });
    expect(await worker(data.redeem())?.complete()).toBe("completed");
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
      expect(await handle.complete()).toBe("unavailable");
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
    expect(await handle.complete()).toBe("unavailable");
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

    expect(await handle.complete()).toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
    expect(readStart.mock.calls.length).toBe(1);
    expect(readStart.mock.calls[0]?.[1].aborted).toBe(true);
    expect(run.mock.calls.length).toBe(0);
  });

  it("stops aborted and repeated in-flight calls", async () => {
    const data = fixture();
    const { worker, prepare, continueFirstCode } = harness(data);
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
      return reply;
    });

    const handle = worker(data.redeem());
    if (!handle) throw new Error("Fixture handoff rejected.");
    const pending = handle.complete();
    await waiting;
    expect(await handle.complete()).toBe("unavailable");
    handle.abort();
    release(data.prepared);

    expect(await pending).toBe("unavailable");
    expect(prepare.mock.calls.length).toBe(1);
    expect(prepare.mock.calls[0]?.[1].aborted).toBe(true);
    expect(continueFirstCode.mock.calls.length).toBe(0);
  });

  it("rolls back incomplete continuations", async () => {
    const data = fixture();
    const { worker, state, continueFirstCode } = harness(data);
    continueFirstCode.mockRejectedValueOnce(new Error("Fixture failure."));
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");

    continueFirstCode.mockImplementationOnce(async () => {
      state.now = invitationExpiresAt;
      return "finished";
    });
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");

    state.now = now;
    continueFirstCode.mockResolvedValueOnce(undefined as never);
    expect(await worker(data.redeem())?.complete()).toBe("unavailable");
    const aborted = continueFirstCode.mock.calls.every(
      ([, signal]) => signal.aborted,
    );
    expect(aborted).toBe(true);
  });

  it("requires one transaction callback", async () => {
    const data = fixture();
    const missing = harness(data);
    missing.run.mockResolvedValueOnce("committed");
    expect(await missing.worker(data.redeem())?.complete()).toBe("unavailable");

    const repeated = harness(data);
    repeated.run.mockImplementationOnce(async (use) => {
      await use(repeated);
      await use(repeated);
      return "committed";
    });
    const outcome = await repeated.worker(data.redeem())?.complete();
    expect(outcome).toBe("unavailable");
    expect(repeated.prepare.mock.calls.length).toBe(1);
    expect(repeated.continueFirstCode.mock.calls.length).toBe(1);
    expect(repeated.prepare.mock.calls[0]?.[1].aborted).toBe(true);
  });
});
