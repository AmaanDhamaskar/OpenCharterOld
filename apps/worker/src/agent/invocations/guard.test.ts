import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentJournalSession } from "../journal/schema.ts";
import { createAgentInvocationGuard } from "./index.ts";
import { invocationDatabase } from "./fixture.ts";

const company = "00000000-0000-4000-8000-000000000001";
const run = "00000000-0000-4000-8000-000000000002";
const user = "00000000-0000-4000-8000-000000000003";
const sessionId = "00000000-0000-4000-8000-000000000004";
const jobId = "00000000-0000-4000-8000-000000000005";
const lease = "00000000-0000-4000-8000-000000000006";
const other = "00000000-0000-4000-8000-000000000007";
const unavailable = "AGENT_INVOCATION_UNAVAILABLE";

function token(payload: object) {
  return [
    Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    Buffer.alloc(32, 4).toString("base64url"),
  ].join(".");
}

const claims = {
  role: "authenticated",
  sub: user,
  is_anonymous: false,
  session_id: sessionId,
};
const serviceKey = token({ role: "service_role" });
const publicKey = token({ role: "anon" });
const session: AgentJournalSession = {
  run: {
    kind: "interactive",
    task: "equity_cap_table",
    workspace: "equity",
    companyId: company,
    userId: user,
    membershipId: other,
    membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
  },
  runId: run,
  accessToken: token({ ...claims, exp: 4_000_000_000 }),
};

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

const serverEpoch = Date.parse("2026-12-01T00:00:00Z");

function useSlowWorkerClock() {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
    now: serverEpoch - 2_000,
  });
  return () => serverEpoch + performance.now();
}

function writeJson(response: ServerResponse, data: object) {
  response
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify(data));
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0)) await close();
});

async function fixture(
  databaseNow = () => Date.now(),
  accessToken = session.accessToken,
) {
  const db = invocationDatabase(company, run, claims);
  db.state.now = databaseNow;
  const auth = vi.fn();
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.url === "/auth/v1/user") {
      auth();
      if (
        request.headers.authorization !== `Bearer ${accessToken}` ||
        request.headers.apikey !== publicKey
      ) {
        response.writeHead(401).end();
        return;
      }
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ id: user, is_anonymous: false }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    if (
      request.headers.authorization !== `Bearer ${serviceKey}` ||
      request.headers.apikey !== serviceKey ||
      request.headers.prefer !== "tx=commit" ||
      request.headers["cache-control"] !== "no-store, no-cache"
    ) {
      response.writeHead(401).end();
      return;
    }
    requests.push(body);
    if (!db.handle(request.url, JSON.parse(body), response))
      response.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );

  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const url = `http://127.0.0.1:${address.port}`;
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
  };

  const expiry = databaseNow() + 60_000;
  const claim = {
    company_id: company,
    run_id: run,
    job_id: jobId,
    lease_token: lease,
    lease_expires_at: new Date(expiry).toISOString(),
    kind: "action_resume",
    decision_id: other,
    attempt: 1,
  };
  db.state.jobs.set(jobId, { token: lease, expiry });
  return {
    state: db.state,
    env,
    auth,
    claim,
    requests,
    signal: new AbortController().signal,
    worker: () => createAgentInvocationGuard(env)!,
  };
}

it("checks the configured gateway and independently verifies dispatch", async () => {
  const f = await fixture();
  for (const setting of [undefined, "http://127.0.0.1:1"]) {
    expect(
      createAgentInvocationGuard({
        ...f.env,
        AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: setting,
      }),
    ).toBeNull();
  }
  const worker = f.worker();
  const value = await worker.interactive(session, f.signal, async (owner) => {
    expect(f.state.calls.map(({ operation }) => operation)).toEqual([
      "acquire",
      "verify",
    ]);
    expect(Object.keys(owner).sort()).toEqual(["signal", "verify"]);
    await owner.verify(f.signal);
    return "paused";
  });

  expect(value).toBe("paused");
  expect(f.auth).toHaveBeenCalledTimes(1);
  const [acquire, verify] = f.state.calls;
  expect(acquire.args.p_verified_claims).toEqual(claims);
  expect(verify.args).toMatchObject(acquire.args);
  expect(verify.args.p_invocation_id).toBeDefined();
  expect(f.requests.some((body) => body.includes(session.accessToken))).toBe(
    false,
  );
  expect(f.state.calls.at(-1)?.operation).toBe("release");
  expect(f.state.terminal).toBeUndefined();
});

it("shares the run slot across interactive calls and distinct job leases", async () => {
  const f = await fixture();
  const [owner, contender] = [f.worker(), f.worker()];
  const expiry = Date.parse(f.claim.lease_expires_at);
  f.state.jobs.set(other, { token: other, expiry });
  const work = vi.fn(async () => "called");

  await owner.job(f.claim, f.signal, async () => {
    await expect(
      contender.interactive(session, f.signal, work),
    ).rejects.toThrow(unavailable);
    await expect(
      contender.job(
        { ...f.claim, job_id: other, lease_token: other },
        f.signal,
        work,
      ),
    ).rejects.toThrow(unavailable);
    expect(work).not.toHaveBeenCalled();
  });
  await expect(
    contender.job({ ...f.claim, lease_token: other }, f.signal, work),
  ).rejects.toThrow(unavailable);
  await expect(
    contender.job(f.claim, f.signal, work, () => "succeeded"),
  ).resolves.toBe("called");
  expect(f.state.terminal).toBe("succeeded");
  await expect(owner.interactive(session, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  expect(work).toHaveBeenCalledTimes(1);
});

it("stops on revocation or caller cancellation", async () => {
  const f = await fixture();
  const caller = new AbortController();
  const worker = f.worker();

  await expect(
    worker.interactive(session, caller.signal, async (owner) => {
      caller.abort(new Error("private fixture reason"));
      expect(owner.signal.aborted).toBe(true);
    }),
  ).rejects.toThrow(unavailable);
  expect(f.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
  ]);

  const g = await fixture();
  await expect(
    g.worker().job(g.claim, g.signal, async (owner) => {
      g.state.revoked = true;
      await expect(owner.verify(g.signal)).rejects.toThrow(unavailable);
      expect(owner.signal.aborted).toBe(true);
    }),
  ).rejects.toThrow(unavailable);
  expect(g.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
    "verify",
  ]);
});

it("cancels before database expiry and keeps that cutoff after recheck", async () => {
  const f = await fixture(useSlowWorkerClock());
  f.state.durationMs = 2_000;
  f.state.beforeVerify = () => {
    vi.advanceTimersByTime(200);
    f.state.beforeVerify = undefined;
  };
  const respond = f.state.respond;
  f.state.respond = (operation, _response, _receipt, send) => {
    if (operation === "verify") {
      vi.advanceTimersByTime(300);
      f.state.respond = respond;
    }
    send();
  };
  const [firstWorker, secondWorker] = [f.worker(), f.worker()];
  const entered = deferred();
  const finishOld = deferred();
  const aborted = vi.fn();
  const original = firstWorker.interactive(
    session,
    f.signal,
    async (owner) => {
      owner.signal.addEventListener("abort", aborted, { once: true });
      // This recheck has no latency and would otherwise move the cutoff later.
      await owner.verify(f.signal);
      entered.resolve();
      await finishOld.promise;
    },
    () => "cancelled",
  );
  const settled = original.then(
    () => undefined,
    (error: unknown) => error,
  );
  try {
    await Promise.race([entered.promise, original]);
    expect(f.state.now() - Date.now()).toBe(2_000);
    // The reply arrived at 500 ms. Its server sample was taken at 200 ms.
    vi.advanceTimersByTime(1_299);
    expect(aborted).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(aborted).toHaveBeenCalledTimes(1);
    const premature = vi.fn(async () => "unexpected");
    await expect(
      secondWorker.job(f.claim, f.signal, premature),
    ).rejects.toThrow(unavailable);
    expect(premature).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    await secondWorker.job(
      f.claim,
      f.signal,
      async () => {
        expect(aborted).toHaveBeenCalledTimes(1);
        finishOld.resolve();
        expect(await settled).toMatchObject({ message: unavailable });
      },
      () => "succeeded",
    );
  } finally {
    finishOld.resolve();
    await settled;
  }

  expect(f.state.terminal).toBe("succeeded");
  const first = f.state.calls[0].args.p_fence;
  expect(
    f.state.calls
      .filter(({ args }) => args.p_fence === first)
      .map(({ operation }) => operation),
  ).toEqual(["acquire", "verify", "verify"]);
});

it("rejects a verification reply arriving at the worker cutoff", async () => {
  const f = await fixture(useSlowWorkerClock());
  f.state.durationMs = 2_000;
  f.state.beforeVerify = () => vi.advanceTimersByTime(200);
  f.state.respond = (operation, _response, _receipt, send) => {
    if (operation === "verify") vi.advanceTimersByTime(1_600);
    send();
  };

  const work = vi.fn(async () => "unexpected");
  await expect(f.worker().interactive(session, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  expect(work).not.toHaveBeenCalled();
  expect(f.state.now()).toBe(serverEpoch + 1_800);
});

it.each([
  ["missing", undefined],
  ["invalid", "infinity"],
  ["without an offset", "2026-12-01T00:00:00.000000"],
  ["overprecise", "2026-12-01T00:00:00.0000001Z"],
  ["at expiry", "2026-12-01T00:00:00.001100Z"],
  ["after expiry", "2026-12-01T00:00:00.001101Z"],
  ["less than a millisecond before expiry", "2026-12-01T00:00:00.000900Z"],
] as const)("rejects a server sample %s", async (_mode, serverNow) => {
  const f = await fixture(useSlowWorkerClock());
  f.state.respond = (operation, response, receipt, send) => {
    if (operation !== "acquire" && operation !== "verify") return send();
    writeJson(response, {
      ...receipt,
      expires_at: "2026-12-01T01:00:00.001100+01:00",
      server_now: operation === "verify" ? serverNow : undefined,
    });
  };

  const work = vi.fn(async () => "unexpected");
  await expect(f.worker().interactive(session, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  expect(work).not.toHaveBeenCalled();
  expect(f.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
  ]);
});

it("rounds a fractional database duration down after subtraction", async () => {
  const f = await fixture(useSlowWorkerClock());
  f.state.respond = (operation, response, receipt, send) => {
    if (operation !== "acquire" && operation !== "verify") return send();
    writeJson(response, {
      ...receipt,
      expires_at: "2026-12-01T01:00:00.020100+01:00",
      server_now:
        operation === "verify" ? "2026-12-01T00:00:00.000900Z" : undefined,
    });
  };

  const observed: boolean[] = [];
  await expect(
    f.worker().interactive(session, f.signal, async (owner) => {
      vi.advanceTimersByTime(18);
      observed.push(owner.signal.aborted);
      vi.advanceTimersByTime(1);
      observed.push(owner.signal.aborted);
    }),
  ).rejects.toThrow(unavailable);
  expect(observed).toEqual([false, true]);
});

it("charges an earlier access token expiry against PostgreSQL time", async () => {
  const shortSession = {
    ...session,
    accessToken: token({ ...claims, exp: serverEpoch / 1_000 + 1 }),
  };
  const f = await fixture(useSlowWorkerClock(), shortSession.accessToken);
  f.state.durationMs = 2_000;
  f.state.beforeVerify = () => vi.advanceTimersByTime(200);
  const observed: boolean[] = [];
  await expect(
    f.worker().interactive(shortSession, f.signal, async (owner) => {
      vi.advanceTimersByTime(599);
      observed.push(owner.signal.aborted);
      vi.advanceTimersByTime(1);
      observed.push(owner.signal.aborted);
    }),
  ).rejects.toThrow(unavailable);
  expect(f.auth).toHaveBeenCalledTimes(1);
  expect(observed).toEqual([false, true]);
  expect(f.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
  ]);
});

it("recovers a crashed acquisition only after its committed slot expires", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  const f = await fixture();
  f.state.durationMs = 2_000;
  f.state.respond = (operation, response, _receipt, send) => {
    if (operation === "acquire") response.destroy();
    else send();
  };
  const work = vi.fn(async () => "recovered");
  await expect(f.worker().job(f.claim, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  f.state.respond = (_operation, _response, _receipt, send) => send();
  await expect(f.worker().interactive(session, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  expect(work).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2_001);
  await expect(f.worker().job(f.claim, f.signal, work)).resolves.toBe(
    "recovered",
  );
  expect(work).toHaveBeenCalledTimes(1);
});

it.each(["rolled back", "extended", "foreign", "duplicate", "redirect"])(
  "prevents dispatch for a %s acquisition or verification response",
  async (mode) => {
    const f = await fixture();
    f.state.rollbackAcquire = mode === "rolled back";
    f.state.respond = (operation, response, receipt, send) => {
      if (operation !== "verify") return send();
      if (mode === "redirect") {
        response.writeHead(307, { Location: "/elsewhere" }).end();
        return;
      }
      const value =
        mode === "extended"
          ? {
              ...receipt,
              expires_at: new Date(
                Date.parse(receipt.expires_at) + 1_000,
              ).toISOString(),
            }
          : mode === "foreign"
            ? { ...receipt, company_id: other }
            : receipt;
      const json = JSON.stringify(value);
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(
          mode === "duplicate" ? `{"run_id":"${run}",${json.slice(1)}` : json,
        );
    };
    const work = vi.fn(async () => "unexpected");
    await expect(
      f.worker().interactive(session, f.signal, work),
    ).rejects.toThrow(unavailable);
    expect(work).not.toHaveBeenCalled();
    expect(f.state.calls.map(({ operation }) => operation)).toEqual([
      "acquire",
      "verify",
    ]);
  },
);

it.each(["release", "finish"] as const)(
  "checks the void %s acknowledgement before returning work",
  async (cleanup) => {
    const f = await fixture();
    f.state.respond = (operation, response, _receipt, send) => {
      if (operation === cleanup) {
        response.writeHead(204, { "Preference-Applied": "tx=rollback" }).end();
      } else send();
    };
    const work = vi.fn(async () => "completed");
    const worker = f.worker();
    const status = cleanup === "finish" ? "succeeded" : undefined;
    await expect(
      worker.interactive(session, f.signal, work, () => status),
    ).rejects.toThrow(unavailable);
    expect(work).toHaveBeenCalledTimes(1);
    expect(
      f.state.calls.filter(({ operation }) => operation === cleanup),
    ).toHaveLength(1);
  },
);
