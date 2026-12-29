// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { loadGuestCodeContinuationWorker } from "./continuation.ts";
import type {
  ContinuationAdapter,
  Entry,
  Issuance,
  lockedAuthority,
  prepared,
} from "./continuation-contracts.ts";
import { respondToGuestCodeContinuation } from "./response.ts";

const companyId = randomUUID();
const host = "guest.example.test";
const origin = "https://" + host;
const initialTime = Date.UTC(2026, 11, 28, 12);
const proofKeyGeneration = 2;
const invitationKeyVersion = 3;
const loginRole = "signing_worker";
const effectiveRole = "signing_guest_transition";
const servicePrincipalId = randomUUID();
const authorityExpiresAt = initialTime + 600_000;

function fixture(family: "signer" | "viewer" = "signer") {
  const purpose = family === "signer" ? "sign" : "view";
  const config = {
    companyId,
    origin,
    proofKeyGeneration,
    invitationKeyVersion,
    purpose,
    servicePrincipalId,
    loginRole,
    effectiveRole,
  } as const;
  const credentials = loadGuestCredentials(invitationKeyVersion);
  const invitation = credentials.issueInvitation(
    {
      companyId,
      envelopeId: randomUUID(),
      reviewRevisionId: randomUUID(),
      assignmentId: randomUUID(),
      purpose,
      attemptId: null,
    },
    initialTime + 60_000,
    initialTime,
  );
  const verified = credentials.verifyInvitation(
    invitation.credential,
    companyId,
    purpose,
    initialTime,
  );
  if (!verified) throw new Error("Fixture invitation rejected.");
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: proofKeyGeneration,
  });
  const browser = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const start = proofs.issueStart(family, initialTime);
  const crossed = proofs.issueStart(family, initialTime);
  const { binding } = start.durable;
  const flowId = binding.flowId;
  const challenge = {
    scope: verified.scope,
    invitationId: randomUUID(),
    invitationVerifier: verified.verifier,
    invitationExpiresAt: verified.expiresAt,
    challengeId: randomUUID(),
    issuedAt: initialTime + 1,
    expiresAt: initialTime + 300_000,
  };
  const original = proofs.issueCodeEntry(
    binding,
    start.durable.current,
    challenge,
    authorityExpiresAt,
    challenge.issuedAt,
  );
  const initial: Entry = {
    binding,
    current: original.durable.current,
    retained: {
      source: start.durable.current.context,
      verifier: start.durable.current.continue,
      resultInvitationId: challenge.invitationId,
      resultChallengeId: challenge.challengeId,
      firstResultGeneration: 2,
      expiresAt: verified.expiresAt,
    },
    correlation: {
      operationId: randomUUID(),
      issuanceCommandId: randomUUID(),
      credentialKeyVersion: invitationKeyVersion,
    },
  };
  const source: Issuance = {
    status: "committed",
    issuanceTransactionId: "49",
    servicePrincipalId,
    binding,
    retained: initial.retained,
    challenge,
    correlation: initial.correlation,
    generation: 2,
    lastContinueSequence: 0,
  };

  function command(
    sequence = 1,
    options: {
      crossTab?: boolean;
      resendSource?: boolean;
      wrongProof?: boolean;
    } = {},
  ) {
    const cookieName = "__Secure-oc-guest-pre-";
    const result = browser.readGuestCommand(
      {
        method: "POST",
        authority: host,
        path: "/signing/guest/continue",
        redirected: false,
        headers: {
          host: [host],
          origin: [origin],
          "sec-fetch-site": ["same-origin"],
          "content-type": ["application/json"],
          "x-opencharter-csrf": [
            options.resendSource
              ? original.tab.commands.continue
              : (options.wrongProof ? crossed : start).tab.commands.continue,
          ],
          "x-opencharter-guest-tab": [
            (options.crossTab ? crossed : start).tab.proof,
          ],
          cookie: [
            cookieName + crossed.tab.flowId + "=" + crossed.cookie,
            cookieName + flowId + "=" + start.cookie,
          ],
        },
        body: Buffer.from(
          JSON.stringify({
            flowId,
            sourceChallengeId: options.resendSource
              ? challenge.challengeId
              : null,
            sequence,
          }),
        ),
      },
      initialTime + 10,
    );
    if (result?.command !== "continue") {
      throw new Error("Fixture command rejected.");
    }
    return result;
  }

  return {
    config,
    credentials,
    proofs,
    initial,
    source,
    challenge,
    start,
    original,
    command,
  };
}

const stages = [
  "hint",
  "issuance",
  "prepare",
  "authority",
  "finish",
  "commit",
] as const;
type Stage = (typeof stages)[number];
type Hooks = {
  hint?: (entry: Entry) => unknown;
  issuance?: (issuance: Issuance) => unknown;
  prepare?: (result: ReturnType<typeof prepared.parse>) => unknown;
  authority?: (result: ReturnType<typeof lockedAuthority.parse>) => unknown;
  finish?: (entry: Entry) => unknown;
  commit?: "rollback" | "unknown" | "crossed";
  skipFinishSubmission?: boolean;
  skipCommitSubmission?: boolean;
  stall?: (stage: Stage, signal: AbortSignal) => Promise<void>;
};

function harness(data = fixture(), hooks: Hooks = {}) {
  const state = {
    now: initialTime + 10,
    invitationKeyVersion,
    proofKeyGeneration,
    authorityExpiresAt,
  };
  let entry = data.initial;
  let retired = false;
  let lastContinueSequence = 0;
  const trace: Stage[] = [];
  let transmissionPreserved = true;
  let xid = 49;

  function readIssuance(generation: number): Issuance {
    return { ...data.source, generation, lastContinueSequence };
  }

  async function reached(stage: Stage, signal: AbortSignal) {
    trace.push(stage);
    await hooks.stall?.(stage, signal);
  }

  const adapter: ContinuationAdapter = {
    readState: () => state,
    async readInitialEntry(_selector, signal) {
      await reached("hint", signal);
      if (retired) return { ...entry, retained: null };
      return hooks.hint ? hooks.hint(entry) : entry;
    },
    async readCommittedIssuance(_selector, signal) {
      await reached("issuance", signal);
      const source = readIssuance(entry.current.context.generation);
      return hooks.issuance ? hooks.issuance(source) : source;
    },
    async runTransition(use, signal) {
      const physical = { backendPid: 130, xid: String(++xid), loginRole };
      let pending: Entry | undefined;
      let preparedTarget: Awaited<ReturnType<typeof use>>["target"] | undefined;
      let sequence = 0;
      const result = await use(physical, {
        async prepare(args) {
          await reached("prepare", signal);
          if (
            retired ||
            !same(args.hint, entry) ||
            args.sequence <= lastContinueSequence
          ) {
            throw new Error("Fixture transition rejected.");
          }
          sequence = args.sequence;
          const { binding, current, retained, correlation } = entry;
          const checkedAt = state.now;
          const eligibleUntil = retained.expiresAt;
          const live = {
            expiresAt: authorityExpiresAt,
            challenge: {
              id: data.challenge.challengeId,
              state: "pending" as const,
            },
          };
          const proofCheck = {
            operationId: args.operationId,
            command: args.command,
            sourceOrChallengeId: args.challengeId,
            sequence,
            transactionId: physical.xid,
            login: loginRole,
            role: effectiveRole,
            backend: physical.backendPid,
            companyId: binding.companyId,
            origin,
            flowId: binding.flowId,
            purpose: data.config.purpose,
            proofKeyGeneration,
            credentialKeyVersion: invitationKeyVersion,
            servicePrincipalId,
            authorityExpiresAt,
            generation: current.context.generation,
            checkedAt,
            eligibleUntil,
            live,
            correlation,
          };
          preparedTarget = { transaction: physical, proofCheck };
          const result = {
            arrivedAt: performance.now(),
            row: { entry, checkedAt, eligibleUntil, live, proofCheck },
          };
          return hooks.prepare ? hooks.prepare(result) : result;
        },
        async checkAuthority(target) {
          await reached("authority", signal);
          if (retired || !same(target, preparedTarget)) {
            throw new Error("Fixture authority rejected.");
          }
          const result = {
            operationId: target.proofCheck.operationId,
            transaction: physical,
            issuance: readIssuance(entry.current.context.generation),
            checkedAt: state.now,
            reviewExpiresAt: authorityExpiresAt,
            stageExpiresAt: authorityExpiresAt,
            sourceExpiresAt: data.initial.retained.expiresAt,
            contactExpiresAt: authorityExpiresAt,
            releaseExpiresAt: authorityExpiresAt,
          };
          return hooks.authority ? hooks.authority(result) : result;
        },
        async finish(args, verdict, durable, beforeSubmit) {
          if (!hooks.skipFinishSubmission) beforeSubmit();
          await reached("finish", signal);
          if (retired || !preparedTarget) {
            throw new Error("Fixture finish rejected.");
          }
          const { context } = durable.current;
          transmissionPreserved &&=
            same(args.hint, entry) &&
            same(verdict, { ...preparedTarget.proofCheck, verified: true }) &&
            same(context.challenge, entry.current.context.challenge) &&
            context.generation === entry.current.context.generation + 1 &&
            context.expiresAt === entry.current.context.expiresAt &&
            context.issuedAt === preparedTarget.proofCheck.checkedAt &&
            (["verify", "resend", "continue", "logout"] as const).every(
              (key) => durable.current[key] !== entry.current[key],
            ) &&
            same(Object.keys(durable), ["current"]);
          pending = { ...entry, current: durable.current };
          return {
            entry: hooks.finish ? hooks.finish(pending) : pending,
            target: preparedTarget,
          };
        },
      });
      if (!hooks.skipCommitSubmission) result.beforeCommit();
      await reached("commit", signal);
      if (hooks.commit !== "rollback" && pending) {
        entry = pending;
        lastContinueSequence = sequence;
      }
      const target =
        hooks.commit === "crossed"
          ? {
              ...result.target,
              transaction: { ...physical, backendPid: physical.backendPid + 1 },
            }
          : result.target;
      const confirmation = {
        target,
        source: "original",
        commandTag: "COMMIT",
        readyStatus: "I",
      };
      if (hooks.commit === "unknown") return { status: "commit_unknown" };
      return hooks.commit === "rollback"
        ? { ...confirmation, commandTag: "ROLLBACK" }
        : confirmation;
    },
  };
  const worker = loadGuestCodeContinuationWorker(data.config, adapter);
  return {
    worker,
    state,
    trace,
    read: () => entry,
    preserved: () => transmissionPreserved,
    retire: () => {
      retired = true;
    },
    async denied(command: unknown = data.command()) {
      return (await worker(command, controller().signal)) === "unavailable";
    },
  };
}

function controller() {
  return new AbortController();
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("private initial code-entry continuation", () => {
  beforeEach(() => {
    for (const key of [
      "APP_SIGNING_GUEST_KEY",
      "APP_SIGNING_GUEST_PROOF_KEY",
      "APP_SIGNING_GUEST_LANDING_KEY",
    ]) {
      vi.stubEnv(key, randomBytes(32).toString("base64"));
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each(["signer", "viewer"] as const)(
    "recovers lost original and first continuation responses for the %s lane",
    async (family) => {
      const data = fixture(family);
      const h = harness(data);
      const first = await h.worker(data.command(), controller().signal);
      expect(first !== "unavailable").toBe(true);
      const oldState = h.read();
      expect(oldState?.current.context.generation).toBe(3);
      expect(await h.denied()).toBe(true);

      h.state.now += 1;
      const response = await respondToGuestCodeContinuation(
        data.command(2),
        () => h.state.now,
        h.worker,
        controller().signal,
      );
      expect(response.status).toBe(200);
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(
        response.headers
          .get("Content-Security-Policy")
          ?.includes("default-src 'none'"),
      ).toBe(true);
      const tab: typeof data.original.tab = await response.json();
      const fields = Object.keys(tab);
      expect(same(fields, ["flowId", "challengeId", "commands"])).toBe(true);
      const current = h.read();
      if (!oldState || first === "unavailable") {
        throw new Error("Fixture continuation failed.");
      }
      expect(current.current.context.generation).toBe(4);
      expect(h.preserved()).toBe(true);
      expect(same(current.binding, data.initial.binding)).toBe(true);
      expect(same(current.correlation, data.initial.correlation)).toBe(true);
      expect(same(current.retained, data.initial.retained)).toBe(true);
      expect(same(current.current.context.challenge, data.challenge)).toBe(
        true,
      );
      expect(current.current.context.expiresAt).toBe(
        data.initial.current.context.expiresAt,
      );
      const expected = [...stages, "hint", "issuance", ...stages];
      expect(same(h.trace, expected)).toBe(true);

      const eligibility = {
        expiresAt: authorityExpiresAt,
        challenge: {
          id: data.challenge.challengeId,
          state: "pending" as const,
        },
      };
      for (const operation of ["verify", "resend", "logout"] as const) {
        const request = {
          origin,
          flowId: tab.flowId,
          challengeId: tab.challengeId,
          cookie: data.start.cookie,
          tab: data.start.tab.proof,
          proof: tab.commands[operation],
        };
        expect(
          data.proofs.verifyCurrent(
            current.binding,
            current.current,
            request,
            operation,
            eligibility,
            h.state.now,
          ),
        ).toBe(true);
        expect(
          data.proofs.verifyCurrent(
            current.binding,
            current.current,
            { ...request, proof: first.tab.commands[operation] },
            operation,
            eligibility,
            h.state.now,
          ),
        ).toBe(false);
      }
      expect(
        data.credentials.verifySession(
          tab.commands.verify,
          {
            scope: data.challenge.scope,
            challengeId: data.challenge.challengeId,
            expiresAt: data.challenge.expiresAt,
          },
          data.initial.retained.verifier,
          h.state.now,
        ),
      ).toBe(false);
      h.retire();
      expect(await h.denied(data.command(3))).toBe(true);
      expect(h.read().current.context.generation).toBe(4);
    },
  );

  it("rejects invalid or crossed commands before prepare", async () => {
    const data = fixture();
    const h = harness(data);
    for (const input of [
      data.command(1, { resendSource: true }),
      data.command(1, { crossTab: true }),
      data.command(1, { wrongProof: true }),
      { ...data.command(), extra: true },
      { ...data.command(), sequence: 0 },
      { ...data.command(), sequence: 0x1_0000_0000 },
    ]) {
      expect(await h.denied(input)).toBe(true);
    }
    expect(h.trace.includes("prepare")).toBe(false);
  });

  it.each<Hooks>([
    { issuance: (value) => ({ ...value, status: "pending" }) },
    { issuance: (value) => ({ ...value, issuanceTransactionId: "50" }) },
    { issuance: (value) => ({ ...value, generation: value.generation + 1 }) },
    {
      prepare: (value) => ({
        ...value,
        row: {
          ...value.row,
          entry: {
            ...value.row.entry,
            correlation: {
              ...value.row.entry.correlation,
              issuanceCommandId: randomUUID(),
            },
          },
        },
      }),
    },
    {
      prepare: (value) => ({
        ...value,
        row: {
          ...value.row,
          proofCheck: {
            ...value.row.proofCheck,
            sequence: value.row.proofCheck.sequence + 1,
          },
        },
      }),
    },
    { authority: (value) => ({ ...value, contactExpiresAt: value.checkedAt }) },
    {
      authority: (value) => ({
        ...value,
        issuance: {
          ...value.issuance,
          challenge: {
            ...value.issuance.challenge,
            invitationExpiresAt:
              value.issuance.challenge.invitationExpiresAt + 1,
          },
        },
      }),
    },
  ])("denies stale or crossed evidence", async (hooks) => {
    const data = fixture();
    const h = harness(data, hooks);
    expect(await h.denied()).toBe(true);
    expect(h.trace.includes("finish")).toBe(false);
  });

  it("requires the active key versions through locked authority checks", async () => {
    const h = harness(fixture(), {
      authority(result) {
        h.state.proofKeyGeneration += 1;
        return result;
      },
    });
    expect(await h.denied()).toBe(true);
    expect(h.trace.includes("finish")).toBe(false);
  });

  it.each<Hooks>([
    { commit: "rollback" },
    { commit: "crossed" },
    { finish: (entry) => ({ ...entry, retained: null }) },
    { skipFinishSubmission: true },
    { skipCommitSubmission: true },
  ])("requires exact finish and commit evidence", async (hooks) => {
    const data = fixture();
    const h = harness(data, hooks);
    expect(await h.denied()).toBe(true);
    if (hooks.commit === "rollback") {
      expect(h.read()?.current.context.generation).toBe(2);
    }
  });

  it("requires a higher sequence after uncertain commit", async () => {
    const data = fixture();
    const hooks: Hooks = { commit: "unknown" };
    const h = harness(data, hooks);
    expect(await h.denied()).toBe(true);
    expect(h.read()?.current.context.generation).toBe(3);
    hooks.commit = undefined;
    expect(await h.denied()).toBe(true);
    expect(await h.denied(data.command(2))).toBe(false);
    expect(h.read()?.current.context.generation).toBe(4);
  });

  it.each(["prepare", "finish", "commit"] as const)(
    "clears pending work when the caller cancels during %s",
    async (stage) => {
      const data = fixture();
      const reached = deferred<AbortSignal>();
      const blocked = deferred<void>();
      const h = harness(data, {
        stall(at, signal) {
          if (stage !== at) return Promise.resolve();
          reached.resolve(signal);
          return blocked.promise;
        },
      });
      const caller = controller();
      const result = h.worker(data.command(), caller.signal);
      const signal = await reached.promise;
      caller.abort();
      expect((await result) === "unavailable").toBe(true);
      expect(signal.aborted).toBe(true);
      blocked.resolve();
    },
  );

  it("cancels pending finish at the earliest newly known bound", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const data = fixture();
    const reached = deferred<AbortSignal>();
    const blocked = deferred<void>();
    const h = harness(data, {
      authority: (result) => ({
        ...result,
        releaseExpiresAt: result.checkedAt + 20,
      }),
      stall(stage, signal) {
        if (stage !== "finish") return Promise.resolve();
        reached.resolve(signal);
        return blocked.promise;
      },
    });
    const result = h.worker(data.command(), controller().signal);
    const signal = await reached.promise;
    await vi.advanceTimersByTimeAsync(20);
    expect((await result) === "unavailable").toBe(true);
    expect(signal.aborted).toBe(true);
    expect(h.read()?.current.context.generation).toBe(2);
    blocked.resolve();
  });
});
