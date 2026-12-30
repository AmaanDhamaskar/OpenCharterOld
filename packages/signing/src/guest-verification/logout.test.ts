// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expiresAt,
  origin,
  sessionCommandFixture,
} from "../guest-browser/session-command.fixture.ts";
import {
  logoutHandoff,
  type LogoutAdapter,
  type LogoutCommands,
} from "./logout-contracts.ts";
import { respondToGuestLogout } from "./logout-response.ts";
import { loadGuestLogoutWorker } from "./logout-worker.ts";

const faults = [
  "changed scope",
  "crossed session",
  "stale generation",
  "wrong execution role",
  "crossed preparation",
  "crossed commit",
  "wrong commit tag",
  "non-idle commit",
  "recovered commit",
  "rollback",
  "lost commit",
  "duplicate callback",
  "duplicate finish",
  "duplicate commit",
  "deadline before finish",
  "deadline before commit",
  "deadline after commit",
  "cancellation before commit",
  "cancellation after commit",
] as const;
type Fault = (typeof faults)[number];

function fixture(purpose: "sign" | "view" = "sign", fault?: Fault) {
  const browser = sessionCommandFixture(purpose);
  const other = sessionCommandFixture(purpose === "sign" ? "view" : "sign");
  const { slot, session, authorityExpiresAt } = browser.live;
  const config = {
    companyId: slot.anchor.companyId,
    origin,
    purpose,
    servicePrincipalId: randomUUID(),
    authorityExpiresAt,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: "guest_fixture",
    executionRole: "guest_logout_fixture",
  };
  const physical = {
    backendPid: 789,
    xid: "4294967312",
    loginRole: config.loginRole,
  };
  const unrelated = "theme=dark; " + other.pendingCookie;
  const observation = browser.request("logout", undefined, [
    unrelated,
    browser.cookie + "; " + other.cookie,
  ]);
  // The verified session outlives the retired pending flow.
  let now = expiresAt - 1000;
  const requestExpiresAt = now + 5000;
  const controller = new AbortController();
  const options = {
    trustedNow: () => now,
    requestExpiresAt,
    signal: controller.signal,
  };
  const handoff = logoutHandoff.parse(
    browser.broker.readGuestCommand(observation, now),
  );
  const phases: string[] = [];
  let active = true;
  let redacted = true;

  const runLocked: LogoutAdapter["runLocked"] = async (
    selector,
    use,
    guard,
  ) => {
    phases.push("lookup");
    redacted &&= same(selector, {
      companyId: config.companyId,
      origin,
      purpose,
      servicePrincipalId: config.servicePrincipalId,
      authorityExpiresAt,
      credentialKeyVersion: config.credentialKeyVersion,
      proofKeyGeneration: config.proofKeyGeneration,
      command: "session-logout",
      flowId: browser.flowId,
      sessionId: session.id,
      operationId: selector.operationId,
    });
    if (
      !active ||
      selector.flowId !== browser.flowId ||
      selector.sessionId !== session.id
    ) {
      return undefined;
    }
    const checkedAt = now;
    const proofCheck = {
      stage: "verified",
      command: "session-logout",
      operationId:
        fault === "crossed preparation" ? randomUUID() : selector.operationId,
      ...physical,
      executionRole:
        fault === "wrong execution role" ? "wrong_role" : config.executionRole,
      checkedAt,
      projection: "a".repeat(64),
    };
    let tentative = false;
    try {
      const commands: LogoutCommands = {
        async prepare() {
          phases.push("prepare");
          const state = structuredClone(browser.live);
          if (fault === "changed scope") {
            state.slot.source.challenge.scope.assignmentId = randomUUID();
          }
          if (fault === "crossed session") state.session.id = randomUUID();
          if (fault === "stale generation") state.generation++;
          return { checkedAt, state, durable: browser.stored, proofCheck };
        },
        async finish(verdict, beforeSubmit) {
          if (fault === "deadline before finish") now = expiresAt;
          beforeSubmit();
          if (fault === "duplicate finish") beforeSubmit();
          redacted &&= same(verdict, { ...proofCheck, verified: true });
          if (!redacted) return undefined;
          phases.push("finish");
          tentative = true;
          return { status: "revoked" };
        },
      };
      await use(physical, commands);
      if (fault === "duplicate callback") await use(physical, commands);
      if (fault === "rollback") return undefined;
      if (fault === "deadline before commit") now = expiresAt;
      if (fault === "cancellation before commit") controller.abort();
      guard.beforeCommit();
      if (fault === "duplicate commit") guard.beforeCommit();
      if (!tentative) return undefined;
      phases.push("commit");
      active = false;
      if (fault === "deadline after commit") now = expiresAt;
      if (fault === "cancellation after commit") controller.abort();
      if (fault === "lost commit") return undefined;
      return {
        selector,
        transaction:
          fault === "crossed commit" ? { ...physical, xid: "8" } : physical,
        source: fault === "recovered commit" ? "recovered" : "original",
        commandTag: fault === "wrong commit tag" ? "ROLLBACK" : "COMMIT",
        readyStatus: fault === "non-idle commit" ? "T" : "I",
      };
    } finally {
      if (tentative && active) phases.push("rolled back");
    }
  };
  const worker = loadGuestLogoutWorker(config, { runLocked });
  return {
    browser,
    other,
    config,
    controller,
    options,
    handoff,
    now,
    worker,
    runLocked,
    phases,
    redacted: () => redacted,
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
afterEach(() => vi.unstubAllEnvs());

function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("content-security-policy")).toBe(
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
}

async function expectUnavailable(response: Response) {
  expect(response.status).toBe(400);
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(await response.text()).toBe('{"error":"Unable to continue."}');
  expectPrivate(response);
}

describe("confirmed guest session logout", () => {
  it.each(["sign", "view"] as const)(
    "expires only the initiating %s cookies",
    async (purpose) => {
      const f = fixture(purpose);
      expect(f.now).toBeGreaterThan(f.browser.live.slot.anchor.expiresAt);
      expect(f.other.live.slot.anchor.companyId).toBe(
        f.browser.live.slot.anchor.companyId,
      );
      const worker = vi.fn(f.worker);
      const response = await respondToGuestLogout(f.handoff, f.options, worker);
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
      expectPrivate(response);
      const attributes =
        "=; Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/; Max-Age=0";
      expect(response.headers.getSetCookie()).toEqual([
        "__Secure-oc-guest-session-" + f.browser.flowId + attributes,
        "__Secure-oc-guest-pre-" + f.browser.flowId + attributes,
      ]);
      expect(f.phases).toEqual(["lookup", "prepare", "finish", "commit"]);
      expect(f.redacted()).toBe(true);
      expect(worker).toHaveBeenCalledTimes(1);

      await expectUnavailable(
        await respondToGuestLogout(f.handoff, f.options, worker),
      );
      expect(worker).toHaveBeenCalledTimes(1);
      await expectUnavailable(
        await respondToGuestLogout(
          structuredClone(f.handoff),
          f.options,
          worker,
        ),
      );
      expect(f.phases).toEqual([
        "lookup",
        "prepare",
        "finish",
        "commit",
        "lookup",
      ]);
    },
  );

  it.each(faults)("refuses cookie expiry after %s", async (fault) => {
    const f = fixture("sign", fault);
    await expectUnavailable(
      await respondToGuestLogout(f.handoff, f.options, f.worker),
    );
    expect(f.redacted()).toBe(true);
    if (fault === "rollback") {
      expect(f.phases).toEqual(["lookup", "prepare", "finish", "rolled back"]);
    }
    if (fault === "lost commit") {
      expect(f.phases).toEqual(["lookup", "prepare", "finish", "commit"]);
    }
  });

  it("rejects invalid proofs and crossed credentials", async () => {
    const f = fixture("view");
    const { request } = f.handoff;
    const [version, locator] = request.cookie.split(".");
    const otherNonce = f.other.credential.split(".")[2];
    const forgedCookie = [version, locator, otherNonce].join(".");
    const worker = vi.fn(f.worker);
    for (const patch of [
      { proof: "malformed" },
      { proof: f.browser.pending.proof },
      { proof: f.browser.tab.commands["open-notice"] },
      { tab: f.other.tab.proof },
      { cookie: f.other.credential },
      { cookie: forgedCookie },
    ]) {
      await expectUnavailable(
        await respondToGuestLogout(
          { ...f.handoff, request: { ...request, ...patch } },
          f.options,
          worker,
        ),
      );
    }
    expect(worker).toHaveBeenCalledTimes(5);
    expect(f.phases).not.toContain("finish");
  });

  it("drops a crossed reply after both workers commit", async () => {
    const first = fixture();
    const other = fixture("view");
    let otherReply: unknown;
    const second = await respondToGuestLogout(
      other.handoff,
      other.options,
      async (dispatch, exchange) => {
        otherReply = await other.worker(dispatch, exchange);
        return otherReply;
      },
    );
    expect(second.status).toBe(204);
    await expectUnavailable(
      await respondToGuestLogout(
        first.handoff,
        first.options,
        async (dispatch, exchange) => {
          await first.worker(dispatch, exchange);
          return otherReply;
        },
      ),
    );
    expect(first.phases.at(-1)).toBe("commit");
  });

  it("drops a duplicate confirmation from the worker", async () => {
    const f = fixture();
    await expectUnavailable(
      await respondToGuestLogout(f.handoff, f.options, (dispatch, exchange) =>
        f.worker(dispatch, {
          ...exchange,
          confirm(input) {
            exchange.confirm(input);
            exchange.confirm(input);
          },
        }),
      ),
    );
    expect(f.phases.at(-1)).toBe("commit");
  });

  it("ends custody during a locked projection wait", async () => {
    const f = fixture();
    let release: () => void = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runLocked = vi.fn<LogoutAdapter["runLocked"]>(
      (selector, use, guard) =>
        f.runLocked(
          selector,
          (physical, commands) =>
            use(physical, {
              ...commands,
              async prepare() {
                f.controller.abort();
                await blocked;
                return commands.prepare();
              },
            }),
          guard,
        ),
    );
    const worker = vi.fn(loadGuestLogoutWorker(f.config, { runLocked }));
    try {
      await expectUnavailable(
        await respondToGuestLogout(f.handoff, f.options, worker),
      );
      expect(runLocked.mock.calls[0]?.[2].signal.aborted).toBe(true);
    } finally {
      release();
    }
    await worker.mock.results[0]?.value;
    expect(f.phases).toEqual(["lookup", "prepare"]);
  });

  it("rejects an expired original request before dispatch", async () => {
    const f = fixture();
    const worker = vi.fn(f.worker);
    await expectUnavailable(
      await respondToGuestLogout(
        f.handoff,
        { ...f.options, requestExpiresAt: f.now },
        worker,
      ),
    );
    expect(worker).not.toHaveBeenCalled();
  });
});
