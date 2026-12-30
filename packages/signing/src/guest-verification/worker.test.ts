// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { codeEntryReply } from "../guest-redemption/contracts.ts";
import { respondToGuestVerification } from "./response.ts";
import type {
  LockedCommands,
  Pending,
  VerificationAdapter,
} from "./worker-contracts.ts";
import { loadGuestVerificationWorker } from "./worker.ts";

const comparisons = vi.hoisted(() => ({ count: 0, reject: false }));

vi.mock(import("../guest-credentials.ts"), async (load) => {
  const actual = await load();
  return {
    ...actual,
    loadGuestCredentials(version?: number) {
      const helpers = actual.loadGuestCredentials(version);
      return {
        ...helpers,
        compareCode(...args: Parameters<typeof helpers.compareCode>) {
          comparisons.count++;
          if (comparisons.reject) args[3] = args[1].expiresAt;
          return helpers.compareCode(...args);
        },
      };
    },
  };
});

const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const startedAt = 10_000_000;
const checkedAt = startedAt + 1200;
const assignmentWindow = 30 * 60 * 1000;
const sessionExpiresAt = checkedAt + 899_000;

type Fault =
  | "uncommitted admission"
  | "unretired source"
  | "crossed origin"
  | "wrong scope"
  | "wrong issuance"
  | "wrong key"
  | "stale generation"
  | "wrong backend"
  | "wrong login"
  | "wrong transaction"
  | "duplicate callback"
  | "duplicate finish"
  | "wrong continuation"
  | "wrong receipt"
  | "lost commit"
  | "non-idle commit"
  | "recovery"
  | "wrong commit backend"
  | "crossed session"
  | "crossed expiry"
  | "crossed verifier"
  | "crossed session proof"
  | "crossed denial proof"
  | "crossed observed receipt"
  | "expired before compare"
  | "expired before finish"
  | "expired before commit"
  | "expired before release"
  | "canceled before release";

function fixture(
  purpose: "sign" | "view",
  fault?: Fault,
  {
    challengeFailures = 0,
    assignmentFailures = 0,
    challengeLifetime = 8_000,
    priorFailureAgesOut,
  }: {
    challengeFailures?: number;
    assignmentFailures?: number;
    challengeLifetime?: number;
    priorFailureAgesOut?: "finish" | "observation";
  } = {},
) {
  const authorityExpiresAt = checkedAt + challengeLifetime + 7_000;
  const scope = {
    companyId: randomUUID(),
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    purpose,
    attemptId: null,
  };
  const config = {
    companyId: scope.companyId,
    origin,
    proofKeyGeneration: 1,
    credentialKeyVersion: 1,
    loginRole: "guest_fixture",
  };
  const proofs = loadGuestProofs({
    companyId: scope.companyId,
    origin,
    keyGeneration: config.proofKeyGeneration,
  });
  const browser = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const credentials = loadGuestCredentials(config.credentialKeyVersion);
  const verifiedFlow = proofs.verifiedFlow(config.credentialKeyVersion);
  const family = purpose === "sign" ? "signer" : "viewer";
  const start = proofs.issueStart(family, startedAt);
  const other = proofs.issueStart(family, startedAt);
  const { binding, current } = start.durable;
  const { flowId } = binding;
  const invitationExpiresAt = startedAt + 90_000;
  const invitation = credentials.issueInvitation(
    scope,
    invitationExpiresAt,
    startedAt,
  );
  const challengeId = randomUUID();
  const challenge = {
    scope,
    invitationId: randomUUID(),
    invitationExpiresAt,
    invitationVerifier: invitation.verifier,
    challengeId,
    issuedAt: startedAt + 1000,
    expiresAt: checkedAt + challengeLifetime,
  };
  const issued = credentials.issueCode(
    {
      scope,
      challengeId,
      invitationVerifier: invitation.verifier,
      expiresAt: challenge.expiresAt,
    },
    challenge.issuedAt,
  );
  const entry = proofs.issueCodeEntry(
    binding,
    current,
    challenge,
    authorityExpiresAt,
    challenge.issuedAt,
  );
  const stored: Pending = {
    binding,
    current: entry.durable.current,
    live: {
      scope,
      family,
      authorityExpiresAt,
      sessionExpiresAt,
      invitationState: "redeemed",
      challengeState: "pending",
      challenge,
      credentialKeyVersion: 1,
      proofKeyGeneration: 1,
      challengeFailures,
      assignmentFailures,
      verificationAllowed: challengeFailures < 5 && assignmentFailures < 10,
    },
  };
  const counts = {
    admitted: 0,
    finished: 0,
    charged: 0,
    minted: 0,
    observed: 0,
  };
  const failureTimes = new Array<number>(assignmentFailures).fill(checkedAt);
  if (priorFailureAgesOut && failureTimes.length > 0) {
    failureTimes[0] = checkedAt - assignmentWindow + 1;
  }
  function refreshEligibility(at: number) {
    const { live } = stored;
    live.assignmentFailures = failureTimes.filter(
      (timestamp) => at - timestamp < assignmentWindow,
    ).length;
    live.verificationAllowed =
      live.challengeFailures < 5 && live.assignmentFailures < 10;
  }

  const usedGenerations = new Set<number>();
  const operations = new Set<string>();
  let retained = true;
  let now = checkedAt;
  const controller = new AbortController();
  const options = {
    trustedNow: () => now,
    requestExpiresAt: checkedAt + 10_000,
    signal: controller.signal,
  };
  const physical = {
    backendPid: 1537,
    loginRole: config.loginRole,
    xid: "4294967419",
  };
  let readObservation: (() => unknown) | undefined;
  let sessionState: unknown;
  let durableSession: unknown;
  let redactedBinds = true;
  let recoveryCalls = 0;
  let recoveryMatched = false;

  function checkBind(value: unknown) {
    const encoded = JSON.stringify(value);
    redactedBinds &&= [
      issued.code,
      start.cookie,
      start.tab.proof,
      ...Object.values(entry.tab.commands),
      "gs1.",
    ].every((secret) => !encoded.includes(secret));
  }

  const adapter: VerificationAdapter = {
    async readPending(selector) {
      checkBind(selector);
      const result = structuredClone(stored);
      if (fault === "crossed origin") {
        result.binding.origin = "https://other.example.test";
      }
      return result;
    },
    async admit(claim, guard) {
      checkBind(claim);
      guard.requireLive();
      if (
        usedGenerations.has(claim.generation) ||
        stored.current.context.generation !== claim.generation
      ) {
        return undefined;
      }
      counts.admitted++;
      operations.add(claim.operationId);
      usedGenerations.add(claim.generation);
      retained = false;
      return {
        claim,
        status: fault === "uncommitted admission" ? "unknown" : "committed",
        retainedSource: fault === "unretired source" ? "active" : "retired",
      };
    },
    async runLocked(claim, use, guard) {
      checkBind(claim);
      let apply: (() => void) | undefined;
      const continuationId = randomUUID();
      const connection = structuredClone(physical);
      if (fault === "wrong login") connection.loginRole = "other_fixture";
      const commands: LockedCommands = {
        async prepare() {
          const preparedAt = now;
          refreshEligibility(preparedAt);
          const pending = structuredClone(stored);
          const transaction = structuredClone(physical);
          const code = {
            companyId: scope.companyId,
            invitationId: challenge.invitationId,
            challengeId,
            credentialKeyVersion: 1,
            verifier: issued.verifier,
          };
          if (fault === "wrong scope") {
            pending.live.scope.assignmentId = randomUUID();
          }
          if (fault === "wrong issuance") code.invitationId = randomUUID();
          if (fault === "wrong key") pending.live.credentialKeyVersion++;
          if (fault === "wrong backend") transaction.backendPid++;
          if (fault === "wrong transaction") transaction.xid = "4294967420";
          if (fault === "stale generation") {
            pending.current.context.generation++;
          }
          if (fault === "expired before compare") {
            now = options.requestExpiresAt;
          }
          return {
            claim,
            transaction,
            continuationId,
            checkedAt: preparedAt,
            finishBefore: preparedAt + 500,
            pending,
            code,
          };
        },
        async finish(input, beforeSubmit) {
          checkBind(input);
          if (fault === "expired before finish") now = checkedAt + 500;
          if (priorFailureAgesOut === "finish") now++;
          beforeSubmit();
          if (fault === "duplicate finish") beforeSubmit();
          counts.finished++;
          const { result } = input;
          const outcome =
            result.verdict === "equal" ? "session_created" : "metered_denial";
          const receipt = {
            target: {
              ...scope,
              command: "verify_code",
              challengeId,
              loginRole: physical.loginRole,
              operationId: claim.operationId,
            },
            outcome,
          };
          const base = { claim, transaction: physical, receipt, outcome };
          apply = () => {
            if (result.verdict === "equal") {
              counts.minted++;
              const { binding } = stored;
              const state = {
                slot: {
                  anchor: {
                    companyId: binding.companyId,
                    origin: binding.origin,
                    family: binding.family,
                    flowId: binding.flowId,
                    keyGeneration: binding.keyGeneration,
                    bindingGeneration: binding.bindingGeneration,
                    startedAt: binding.startedAt,
                    expiresAt: binding.expiresAt,
                  },
                  source: stored.current.context,
                  command: "verify",
                  operationId: claim.operationId,
                  credentialKeyVersion: 1,
                },
                session: result.session,
                generation: result.durable.generation,
                verifiedAt: result.durable.verifiedAt,
                issuedAt: now,
                authorityExpiresAt: sessionExpiresAt,
                flowState: "verified",
                invitationState: "redeemed",
                challengeState: "consumed",
                sessionState: "active",
              };
              sessionState = structuredClone(state);
              durableSession = structuredClone(result.durable);
              if (fault === "crossed session") state.session.id = randomUUID();
              if (fault === "crossed expiry") state.session.expiresAt--;
              if (fault === "crossed verifier") {
                state.session.verifier = invitation.verifier;
              }
              const durable = { ...result.durable };
              if (fault === "crossed session proof") {
                durable.logout = durable.tabVerifier;
              }
              readObservation = () =>
                structuredClone({ ...base, state, durable });
            } else {
              counts.charged++;
              stored.live.challengeFailures++;
              failureTimes.push(now);
              refreshEligibility(now);
              if (result.rotation && stored.live.verificationAllowed) {
                stored.current = result.rotation;
              }
              readObservation = () => {
                if (priorFailureAgesOut === "observation") now++;
                refreshEligibility(now);
                const state = structuredClone(stored);
                if (fault === "crossed denial proof") {
                  state.current.continue = state.current.resend;
                }
                const snapshot = structuredClone({ ...base, state });
                if (fault === "crossed observed receipt") {
                  snapshot.receipt.target.operationId = randomUUID();
                }
                return snapshot;
              };
            }
          };
          return {
            receipt:
              fault === "wrong receipt"
                ? {
                    ...receipt,
                    target: { ...receipt.target, operationId: randomUUID() },
                  }
                : structuredClone(receipt),
            transaction: physical,
            continuationId:
              fault === "wrong continuation" ? randomUUID() : continuationId,
          };
        },
      };
      if (retained || !operations.has(claim.operationId)) return undefined;
      await use(connection, commands);
      if (fault === "duplicate callback") await use(connection, commands);
      if (fault === "expired before commit") now = options.requestExpiresAt;
      guard.beforeCommit();
      apply?.();
      if (fault === "lost commit") return { status: "commit_unknown" };
      return {
        claim,
        transaction: {
          ...physical,
          backendPid:
            physical.backendPid + (fault === "wrong commit backend" ? 1 : 0),
        },
        source: fault === "recovery" ? "recovery" : "original",
        commandTag: "COMMIT",
        readyStatus: fault === "non-idle commit" ? "T" : "I",
      };
    },
    async recoverReceipt(request, guard) {
      checkBind(request);
      guard.requireLive();
      recoveryCalls++;
      const { target, original } = request;
      recoveryMatched =
        same(original, physical) &&
        same(target, {
          ...scope,
          challengeId,
          loginRole: physical.loginRole,
          command: "verify_code",
          operationId: [...operations][0],
        });
      if (!recoveryMatched) return undefined;
      return {
        source: "recovery",
        target: request.target,
        backendPid: physical.backendPid + 1,
        commandTag: "COMMIT",
        readyStatus: "I",
        outcome: counts.minted ? "session_created" : "metered_denial",
      };
    },
    async observeCommitted(claim, transaction) {
      checkBind({ claim, transaction });
      counts.observed++;
      if (fault === "expired before release") now = options.requestExpiresAt;
      if (fault === "canceled before release") controller.abort();
      return readObservation?.();
    },
  };

  const worker = loadGuestVerificationWorker(config, adapter);
  function handoff(
    options: {
      equal?: boolean;
      bundle?: typeof entry.tab;
      wrongProof?: "tab" | "cookie" | "command";
    } = {},
  ) {
    const { equal = true, bundle = entry.tab } = options;
    const code = equal
      ? issued.code
      : (issued.code.startsWith("0") ? "1" : "0") + issued.code.slice(1);
    return browser.readGuestCommand(
      {
        method: "POST",
        authority,
        path: "/signing/guest/verify",
        redirected: false,
        headers: {
          origin: [origin],
          "content-type": ["application/json"],
          "x-opencharter-csrf": [
            options.wrongProof === "command"
              ? bundle.commands.resend
              : bundle.commands.verify,
          ],
          "x-opencharter-guest-tab": [
            options.wrongProof === "tab" ? other.tab.proof : start.tab.proof,
          ],
          cookie: [
            "__Secure-oc-guest-pre-" +
              flowId +
              "=" +
              (options.wrongProof === "cookie" ? other.cookie : start.cookie),
          ],
        },
        body: Buffer.from(JSON.stringify({ flowId, challengeId, code })),
      },
      now,
    );
  }

  return {
    challengeId,
    flowId,
    counts,
    operations,
    handoff,
    advanceTo(at: number) {
      now = at;
      options.requestExpiresAt = at + 10_000;
    },
    request: (...inputs: [] | [ReturnType<typeof handoff>]) =>
      respondToGuestVerification(
        inputs.length === 0 ? handoff() : inputs[0],
        options,
        worker,
      ),
    verifyResponse(
      cookie: string,
      tab: { proof: string; commands: { logout: string } },
    ) {
      return verifiedFlow.verify(
        durableSession,
        sessionState,
        { origin, flowId, cookie, tab: tab.proof, proof: tab.commands.logout },
        "logout",
        now,
      );
    },
    bindsAreRedacted: () => redactedBinds,
    recoveryCalls: () => recoveryCalls,
    recoveryMatched: () => recoveryMatched,
  };
}

async function refused(response: Response) {
  expect(response.status).toBe(400);
  expect(response.headers.getSetCookie().length).toBe(0);
  expect((await response.text()) === '{"error":"Unable to continue."}').toBe(
    true,
  );
}

beforeEach(() => {
  comparisons.count = 0;
  comparisons.reject = false;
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
  vi.unstubAllEnvs();
});

describe("guest verification worker", () => {
  it.each(["sign", "view"] as const)(
    "releases the exact committed %s session",
    async (purpose) => {
      const f = fixture(purpose);
      const response = await f.request();
      expect(response.status).toBe(200);
      const cookies = response.headers.getSetCookie();
      expect(cookies.length).toBe(2);
      const cookie = cookies[0]?.split(";")[0]?.split("=")[1] ?? "";
      expect(cookies[0]?.endsWith("Max-Age=899")).toBe(true);
      expect(
        cookies[1]?.startsWith("__Secure-oc-guest-pre-" + f.flowId + "=;"),
      ).toBe(true);
      const raw = await response.text();
      expect(raw.includes(cookie)).toBe(false);
      expect(f.verifyResponse(cookie, JSON.parse(raw))).toBe(true);
      expect(f.counts).toEqual({
        admitted: 1,
        finished: 1,
        charged: 0,
        minted: 1,
        observed: 1,
      });
      expect(comparisons.count).toBe(1);
      expect(f.bindsAreRedacted()).toBe(true);
    },
  );

  it("keeps the rotated proof alive past reply custody", async () => {
    const f = fixture("sign", undefined, { challengeLifetime: 60_000 });
    const first = await f.request(f.handoff({ equal: false }));
    expect(first.status).toBe(200);
    expect(first.headers.getSetCookie().length).toBe(0);
    const bundle = codeEntryReply.parse({
      expiresAt: checkedAt,
      tab: await first.json(),
    }).tab;
    expect(bundle.challengeId === f.challengeId).toBe(true);
    await refused(await f.request());
    expect(comparisons.count).toBe(1);
    f.advanceTo(checkedAt + 31_000);
    const second = await f.request(f.handoff({ bundle }));
    expect(second.status).toBe(200);
    expect(f.operations.size).toBe(2);
    expect(f.counts.charged).toBe(1);
    expect(f.counts.minted).toBe(1);
    expect(f.bindsAreRedacted()).toBe(true);
  });

  it("serializes admissions before comparison", async () => {
    const f = fixture("view", "lost commit");
    const replies = await Promise.all([
      f.request(f.handoff({ equal: false })),
      f.request(f.handoff({ equal: false })),
    ]);
    for (const reply of replies) await refused(reply);
    await refused(await f.request(f.handoff({ equal: false })));
    expect(comparisons.count).toBe(1);
    expect(f.counts).toEqual({
      admitted: 1,
      finished: 1,
      charged: 1,
      minted: 0,
      observed: 0,
    });
  });

  it.each(["tab", "cookie", "command"] as const)(
    "rejects a crossed pending %s",
    async (wrongProof) => {
      const f = fixture("sign");
      await refused(await f.request(f.handoff({ wrongProof })));
      expect(comparisons.count).toBe(0);
      expect(f.counts.admitted).toBe(0);
    },
  );

  it.each([
    "uncommitted admission",
    "unretired source",
    "crossed origin",
    "wrong scope",
    "wrong issuance",
    "wrong key",
    "stale generation",
    "wrong backend",
    "wrong login",
    "wrong transaction",
    "expired before compare",
  ] as const)("stops before comparison on %s", async (fault) => {
    const f = fixture("sign", fault);
    await refused(await f.request());
    expect(comparisons.count).toBe(0);
    expect(f.counts.finished).toBe(0);
    expect(f.counts.charged).toBe(0);
  });

  it.each([
    "duplicate callback",
    "duplicate finish",
    "wrong continuation",
    "wrong receipt",
    "expired before finish",
    "expired before commit",
  ] as const)("does not commit an effect on %s", async (fault) => {
    const f = fixture("view", fault);
    await refused(await f.request(f.handoff({ equal: false })));
    await refused(await f.request(f.handoff({ equal: false })));
    expect(comparisons.count).toBe(1);
    expect(f.counts.charged).toBe(0);
    expect(f.counts.minted).toBe(0);
    expect(f.counts.observed).toBe(0);
    expect(f.recoveryCalls()).toBe(0);
  });

  it("discards the admitted slot after a rejected T110 comparison", async () => {
    comparisons.reject = true;
    const f = fixture("sign");
    await refused(await f.request());
    await refused(await f.request());
    expect(comparisons.count).toBe(1);
    expect(f.counts.admitted).toBe(1);
    expect(f.counts.finished).toBe(0);
    expect(f.counts.charged).toBe(0);
    expect(f.counts.minted).toBe(0);
  });

  it.each([
    [5, 0],
    [0, 10],
  ])("rejects an exhausted budget (%i, %i)", async (challenge, assignment) => {
    const f = fixture("view", undefined, {
      challengeFailures: challenge,
      assignmentFailures: assignment,
    });
    await refused(await f.request());
    expect(comparisons.count).toBe(0);
    expect(f.counts.charged).toBe(0);
  });

  it.each([
    [4, 0],
    [0, 9],
  ])("charges the last failure (%i, %i)", async (challenge, assignment) => {
    const f = fixture("view", undefined, {
      challengeFailures: challenge,
      assignmentFailures: assignment,
    });
    await refused(await f.request(f.handoff({ equal: false })));
    await refused(await f.request());
    expect(comparisons.count).toBe(1);
    expect(f.counts.charged).toBe(1);
    expect(f.counts.observed).toBe(challenge === 4 ? 0 : 1);
  });

  it.each([
    ["finish", 9],
    ["observation", 8],
  ] as const)(
    "releases a retry when an earlier assignment failure ages out at %s",
    async (priorFailureAgesOut, assignmentFailures) => {
      const f = fixture("view", undefined, {
        assignmentFailures,
        priorFailureAgesOut,
      });
      const response = await f.request(f.handoff({ equal: false }));
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie().length).toBe(0);
      const bundle = codeEntryReply.parse({
        expiresAt: checkedAt,
        tab: await response.json(),
      }).tab;
      await refused(await f.request());
      expect(comparisons.count).toBe(1);
      expect(f.counts.charged).toBe(1);
      expect((await f.request(f.handoff({ bundle }))).status).toBe(200);
      expect(comparisons.count).toBe(2);
      expect(f.counts.charged).toBe(1);
      expect(f.counts.minted).toBe(1);
    },
  );

  it("keeps the slot retired after exhaustion at finish", async () => {
    const f = fixture("view", undefined, {
      assignmentFailures: 9,
      priorFailureAgesOut: "observation",
    });
    await refused(await f.request(f.handoff({ equal: false })));
    await refused(await f.request());
    expect(comparisons.count).toBe(1);
    expect(f.counts.charged).toBe(1);
    expect(f.counts.observed).toBe(1);
  });

  it.each([
    "lost commit",
    "non-idle commit",
    "recovery",
    "wrong commit backend",
    "crossed session",
    "crossed expiry",
    "crossed verifier",
    "crossed session proof",
    "expired before release",
    "canceled before release",
  ] as const)("drops the exact response on %s", async (fault) => {
    const f = fixture("sign", fault);
    await refused(await f.request());
    await refused(await f.request());
    expect(comparisons.count).toBe(1);
    expect(f.counts.charged).toBe(0);
    expect(f.counts.minted).toBe(1);
    expect(f.recoveryCalls()).toBe(fault === "lost commit" ? 1 : 0);
    expect(f.recoveryMatched()).toBe(fault === "lost commit");
    expect(f.bindsAreRedacted()).toBe(true);
  });

  it("resolves a lost denial once without rechecking the code", async () => {
    const f = fixture("view", "lost commit");
    await refused(await f.request(f.handoff({ equal: false })));
    await refused(await f.request(f.handoff({ equal: false })));
    expect(comparisons.count).toBe(1);
    expect(f.recoveryCalls()).toBe(1);
    expect(f.recoveryMatched()).toBe(true);
    expect(f.counts).toEqual({
      admitted: 1,
      finished: 1,
      charged: 1,
      minted: 0,
      observed: 0,
    });
    expect(f.bindsAreRedacted()).toBe(true);
  });

  it.each(["crossed denial proof", "crossed observed receipt"] as const)(
    "drops a denial on %s",
    async (fault) => {
      const f = fixture("view", fault);
      await refused(await f.request(f.handoff({ equal: false })));
      expect(comparisons.count).toBe(1);
      expect(f.counts.charged).toBe(1);
    },
  );
});
