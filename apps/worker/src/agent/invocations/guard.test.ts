import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import { decodeIntegerRpcJson } from "../journal/rpc-json.ts";
import type { AgentJournalSession } from "../journal/schema.ts";
import { createAgentInvocationGuard } from "./index.ts";
import type { JobJournalRequest } from "./job-journal.ts";
import { invocationDatabase } from "./fixture.ts";
import { factItemByteLimit } from "./sweep-facts-schema.ts";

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

type TestRpc = (
  path: string | undefined,
  args: unknown,
  reply: ServerResponse,
) => boolean;

async function fixture(
  databaseNow = () => Date.now(),
  accessToken = session.accessToken,
) {
  const db = invocationDatabase(company, run, claims);
  db.state.now = databaseNow;
  const auth = vi.fn();
  const journalRpc = vi.fn<TestRpc>();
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
    const args: unknown = JSON.parse(body);
    if (
      !db.handle(request.url, args, response) &&
      !journalRpc(request.url, args, response)
    ) {
      response.writeHead(404).end();
    }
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
    journalRpc,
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
  ).rejects.toThrow(unavailable);
  await expect(
    contender.job({ ...f.claim, ...sweep }, f.signal, work, () => "succeeded"),
  ).resolves.toBe("called");
  expect(f.state.terminal).toBe("succeeded");
  await expect(owner.interactive(session, f.signal, work)).rejects.toThrow(
    unavailable,
  );
  expect(work).toHaveBeenCalledTimes(2);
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
      { ...f.claim, ...sweep },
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

const payloadId = "00000000-0000-4000-8000-000000000008";
const envelope = {
  formatVersion: 1,
  nonce: "AAAAAAAAAAAAAAAA",
  ciphertext: "AA",
  tag: "AAAAAAAAAAAAAAAAAAAAAA",
} as const;
const receipt = {
  company_id: company,
  run_id: run,
  actor_id: user,
  payload_id: payloadId,
  sequence: 1,
  purpose: "checkpoint",
  created_at: "2026-12-01T00:00:00.123456+00:00",
};
const append = {
  operation: "append",
  args: {
    p_sequence: 1,
    p_payload_id: payloadId,
    p_purpose: "checkpoint",
    p_envelope: envelope,
  },
} as const;
const read = {
  operation: "read",
  args: { p_after_sequence: 0, p_limit: 1 },
} as const;
const manifest = {
  operation: "manifest",
  args: { p_after_sequence: 0, p_through_sequence: null, p_limit: 100 },
} as const;
const sweep = { kind: "compliance_sweep", decision_id: null };

it("binds all three journal RPCs to the verified invocation", async () => {
  const f = await fixture();
  const worker = f.worker();
  const row = { ...receipt, envelope };
  const descriptors = [
    { sequence: 1, payload_id: payloadId, purpose: "checkpoint" },
  ];
  const page = {
    company_id: company,
    run_id: run,
    run_status: "running",
    committed_last_sequence: 1,
    through_sequence: 1,
    next_after_sequence: null,
    entries: descriptors,
  };
  f.journalRpc
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, [receipt]);
      return true;
    })
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, [page]);
      return true;
    })
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, [row]);
      return true;
    });

  await worker.job({ ...f.claim, ...sweep }, f.signal, async (owner) => {
    expect(Object.keys(owner).sort()).toEqual(["signal", "verify"]);
    const request = worker.jobJournal(owner);
    expect(() => worker.jobJournal({ ...owner })).toThrow(unavailable);
    expect(() => f.worker().jobJournal(owner)).toThrow(unavailable);
    for (const field of Object.keys(f.state.calls[1].args)) {
      const replaced = { ...read, args: { ...read.args, [field]: other } };
      await expect(request(replaced, owner.signal)).rejects.toThrow(
        unavailable,
      );
    }
    expect(f.journalRpc).not.toHaveBeenCalled();
    await expect(request(append, owner.signal)).resolves.toMatchObject({
      rows: [receipt],
    });
    await expect(request(manifest, owner.signal)).resolves.toMatchObject({
      rows: [page],
    });
    await expect(request(read, owner.signal)).resolves.toMatchObject({
      rows: [row],
    });
  });

  const expected = {
    ...f.state.calls[1].args,
    p_action_id: null,
    p_decision_id: null,
  };
  expect(f.journalRpc.mock.calls.map(([path, args]) => [path, args])).toEqual([
    ["/rest/v1/rpc/append_agent_job_event", { ...expected, ...append.args }],
    ["/rest/v1/rpc/read_agent_job_manifest", { ...expected, ...manifest.args }],
    ["/rest/v1/rpc/read_agent_job_events", { ...expected, ...read.args }],
  ]);
  expect(f.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
    "verify",
    "verify",
    "verify",
    "verify",
    "verify",
    "verify",
    "verify",
    "release",
  ]);
});

it("uses the private action resolution for continuation history", async () => {
  const f = await fixture();
  const worker = f.worker();
  const action = {
    company_id: company,
    run_id: run,
    job_id: jobId,
    action_id: payloadId,
    decision_id: other,
    decided_by: user,
    review_id: sessionId,
    status: "approved",
    replacement_action_id: null,
    execution_id: null,
  };
  f.journalRpc
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, { ...action, decision_id: payloadId });
      return true;
    })
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, action);
      return true;
    })
    .mockImplementationOnce((_path, _args, response) => {
      writeJson(response, [receipt]);
      return true;
    });

  await worker.job(f.claim, f.signal, async (owner) => {
    const request = worker.jobJournal(owner);
    await expect(
      request(
        { ...append, args: { ...append.args, p_purpose: "input" } },
        f.signal,
      ),
    ).rejects.toThrow(unavailable);
    expect(f.journalRpc).not.toHaveBeenCalled();
    await expect(request(append, f.signal)).rejects.toThrow(unavailable);
    expect(f.journalRpc).toHaveBeenCalledTimes(1);
    await expect(request(append, f.signal)).resolves.toMatchObject({
      rows: [receipt],
    });
  });

  const [path, args] = f.journalRpc.mock.calls[2];
  expect(path).toBe("/rest/v1/rpc/append_agent_job_event");
  expect(args).toEqual({
    ...f.state.calls[1].args,
    p_action_id: payloadId,
    p_decision_id: other,
    ...append.args,
  });
});

it("rejects journal use outside the exact job callback", async () => {
  const f = await fixture();
  const worker = f.worker();
  await worker.interactive(session, f.signal, async (owner) => {
    expect(() => worker.jobJournal(owner)).toThrow(unavailable);
  });
  let expiredOwner: RunInvocationOwnership | undefined;
  let expiredRequest: JobJournalRequest | undefined;
  const claim = { ...f.claim, ...sweep };
  await worker.job(claim, f.signal, async (owner) => {
    expiredOwner = owner;
    expiredRequest = worker.jobJournal(owner);
  });
  expect(() => worker.jobJournal(expiredOwner!)).toThrow(unavailable);
  await worker.job(claim, f.signal, async (owner) => {
    expect(worker.jobJournal(owner)).not.toBe(expiredRequest);
    await expect(expiredRequest!(read, f.signal)).rejects.toThrow(unavailable);
  });
  expect(f.journalRpc).not.toHaveBeenCalled();
});

it.each(["revoked", "expired", "replaced", "interrupted"])(
  "withholds a valid journal reply if authority is %s during the request",
  async (mode) => {
    let now = Date.now();
    const f = await fixture(() => now);
    const caller = new AbortController();
    const worker = f.worker();
    f.journalRpc.mockImplementation((_path, _args, response) => {
      if (mode === "revoked") f.state.revoked = true;
      if (mode === "expired") now += 60_001;
      if (mode === "replaced") {
        f.state.jobs.set(jobId, { token: other, expiry: now + 60_000 });
      }
      if (mode === "interrupted") caller.abort(new Error("private reason"));
      writeJson(response, []);
      return true;
    });

    await expect(
      worker.job({ ...f.claim, ...sweep }, caller.signal, async (owner) => {
        await expect(
          worker.jobJournal(owner)(read, owner.signal),
        ).rejects.toThrow(unavailable);
        expect(owner.signal.aborted).toBe(true);
      }),
    ).rejects.toThrow(unavailable);
    expect(f.journalRpc).toHaveBeenCalledTimes(1);
    expect(f.state.calls.some(({ operation }) => operation === "release")).toBe(
      false,
    );
  },
);

it.each(["rollback", "duplicate JSON", "oversized", "foreign", "leaked token"])(
  "rejects a %s append reply and rechecks ownership before release",
  async (mode) => {
    const f = await fixture();
    f.journalRpc.mockImplementation((_path, _args, response) => {
      const value = {
        ...receipt,
        actor_id: mode === "leaked token" ? lease : receipt.actor_id,
        company_id: mode === "foreign" ? other : company,
      };
      response
        .writeHead(200, {
          "Content-Type": "application/json",
          ...(mode === "rollback" && { "Preference-Applied": "tx=rollback" }),
        })
        .end(
          mode === "oversized"
            ? " ".repeat(1_025)
            : mode === "duplicate JSON"
              ? '[{"sequence":1,' + JSON.stringify(value).slice(1) + "]"
              : JSON.stringify([value]),
        );
      return true;
    });

    const worker = f.worker();
    await expect(
      worker.job({ ...f.claim, ...sweep }, f.signal, async (owner) =>
        worker.jobJournal(owner)(append, owner.signal),
      ),
    ).rejects.toThrow(unavailable);
    expect(f.journalRpc).toHaveBeenCalledTimes(1);
    expect(f.state.calls.at(-1)?.operation).toBe("release");
  },
);

it.each([
  ["padded ciphertext", { ciphertext: "AA==" }],
  ["ciphertext with invalid length", { ciphertext: "A" }],
  ["ciphertext with nonzero padding bits", { ciphertext: "AB" }],
  ["tag with nonzero padding bits", { tag: "AAAAAAAAAAAAAAAAAAAAAB" }],
] as const)("rejects a journal envelope with %s", async (_mode, fields) => {
  const f = await fixture();
  const worker = f.worker();
  const malformed = { ...envelope, ...fields };
  f.journalRpc.mockImplementation((_path, _args, response) => {
    writeJson(response, [{ ...receipt, envelope: malformed }]);
    return true;
  });

  await worker.job({ ...f.claim, ...sweep }, f.signal, async (owner) => {
    const request = worker.jobJournal(owner);
    await expect(
      request(
        { ...append, args: { ...append.args, p_envelope: malformed } },
        owner.signal,
      ),
    ).rejects.toMatchObject({ message: unavailable });
    expect(f.journalRpc).not.toHaveBeenCalled();

    await expect(request(read, owner.signal)).rejects.toMatchObject({
      message: unavailable,
    });
  });
  expect(f.journalRpc.mock.calls.map(([path]) => path)).toEqual([
    "/rest/v1/rpc/read_agent_job_events",
  ]);
});

it("withholds settlement if the callback returns mid-append", async () => {
  const f = await fixture();
  const worker = f.worker();
  const dispatched = deferred();
  let pending: Promise<unknown> | undefined;
  f.journalRpc.mockImplementation((path) => {
    if (path !== "/rest/v1/rpc/append_agent_job_event") return false;
    dispatched.resolve();
    return true;
  });

  await expect(
    worker.job(
      { ...f.claim, ...sweep },
      f.signal,
      async (owner) => {
        pending = worker
          .jobJournal(owner)(append, owner.signal)
          .catch((error: unknown) => error);
        await dispatched.promise;
        return "completed";
      },
      () => "succeeded",
    ),
  ).rejects.toMatchObject({ message: unavailable });

  await expect(pending).resolves.toMatchObject({ message: unavailable });
  expect(f.journalRpc).toHaveBeenCalledTimes(1);
  expect(f.state.calls.map(({ operation }) => operation)).toEqual([
    "acquire",
    "verify",
    "verify",
  ]);
  expect(f.state.terminal).toBeUndefined();
});

it("confirms a lost append reply without retrying the write", async () => {
  const f = await fixture();
  const worker = f.worker();
  let stored: object | undefined;
  f.journalRpc.mockImplementation((path, _args, response) => {
    if (path === "/rest/v1/rpc/append_agent_job_event") {
      stored = { ...receipt, envelope };
      response.destroy();
    } else {
      writeJson(response, stored ? [stored] : []);
    }
    return true;
  });
  await worker.job(
    { ...f.claim, ...sweep },
    f.signal,
    async (owner) => {
      const request = worker.jobJournal(owner);
      await expect(request(append, f.signal)).rejects.toThrow(unavailable);
      await expect(request(read, f.signal)).resolves.toMatchObject({
        rows: [{ ...receipt, envelope }],
      });
    },
    () => "succeeded",
  );
  expect(f.journalRpc).toHaveBeenCalledTimes(2);
  expect(f.state.terminal).toBe("succeeded");
});

const resolveDecisionPath = "/rest/v1/rpc/resolve_agent_action_job";
const lineagePath = "/rest/v1/rpc/read_agent_decision_lineage";
const settlementPath = "/rest/v1/rpc/settle_agent_decision_job";

function decisionReply(remaining: boolean) {
  return {
    decision: {
      company_id: company,
      run_id: run,
      job_id: jobId,
      decision_id: other,
      action_id: payloadId,
      decided_by: user,
      review_id: sessionId,
      status: "rejected",
      replacement_action_id: null,
      execution_id: null,
    },
    actor_id: user,
    membership_id: other,
    membership_updated_at: "2026-12-01T00:00:00.000001+00:00",
    effect: "close_obligation",
    obligation_id: other,
    obligation_revision: 1,
    root: {
      action_id: payloadId,
      request_id: other,
      evidence_document_id: other,
      evidence_document_version_id: sessionId,
      proposed_at: "2026-12-01T00:00:00.000001+00:00",
      expires_at: "2026-12-02T00:00:00.000001+00:00",
    },
    evidence_document_id: other,
    evidence_document_version_id: sessionId,
    has_remaining_decision_work: remaining,
  };
}

async function decisionFixture(remaining: boolean) {
  const f = await fixture();
  const lineage = decisionReply(remaining);
  f.journalRpc.mockImplementation((path, _args, response) => {
    if (path === resolveDecisionPath) writeJson(response, lineage.decision);
    else if (path === lineagePath) writeJson(response, lineage);
    else if (path === settlementPath) response.writeHead(204).end();
    else return false;
    return true;
  });
  return { ...f, lineage };
}

it.each(["intermediate", "succeeded"] as const)(
  "settles %s only from the exact durable lineage selected by trusted work",
  async (outcome) => {
    const f = await decisionFixture(outcome === "intermediate");
    const worker = f.worker();
    let ended: RunInvocationOwnership | undefined;
    await expect(
      worker.decisionJob(
        f.claim,
        f.signal,
        async (owner) => {
          ended = owner;
          const lineage = await worker.decisionLineage(owner, owner.signal);
          expect(lineage).toEqual(f.lineage);
          expect(Object.isFrozen(lineage)).toBe(true);
          expect(Object.isFrozen(lineage.decision)).toBe(true);
          expect(Object.isFrozen(lineage.root)).toBe(true);
          expect(Object.keys(owner).sort()).toEqual(["signal", "verify"]);
          await expect(
            worker.decisionLineage({ ...owner }, owner.signal),
          ).rejects.toThrow(unavailable);
          await expect(
            f.worker().decisionLineage(owner, owner.signal),
          ).rejects.toThrow(unavailable);
          return { lineage };
        },
        ({ lineage }) => lineage,
      ),
    ).resolves.toEqual({
      result: { lineage: f.lineage },
      settlement: outcome,
    });
    const ownerArgs = f.state.calls[1].args;
    const binding = {
      ...ownerArgs,
      p_action_id: payloadId,
      p_decision_id: other,
    };
    const calls = f.journalRpc.mock.calls.map(([path, args]) => [path, args]);
    expect(calls).toEqual([
      [
        resolveDecisionPath,
        {
          p_company_id: company,
          p_run_id: run,
          p_job_id: jobId,
          p_lease_token: lease,
        },
      ],
      [lineagePath, binding],
      [settlementPath, { ...binding, p_outcome: outcome }],
    ]);
    const operations = f.state.calls.map(({ operation }) => operation);
    expect(operations).not.toContain("finish");
    expect(operations).not.toContain("release");
    expect(f.auth).not.toHaveBeenCalled();
    await expect(worker.decisionLineage(ended!, f.signal)).rejects.toThrow(
      unavailable,
    );
  },
);

it("separates retryable release from a durable decision result", async () => {
  const f = await decisionFixture(false);
  const worker = f.worker();
  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      (owner) => worker.decisionLineage(owner, owner.signal),
      () => undefined,
    ),
  ).resolves.toMatchObject({ settlement: "released" });
  expect(f.state.calls.at(-1)?.operation).toBe("release");
  const paths = () => f.journalRpc.mock.calls.map(([path]) => path);
  expect(paths()).not.toContain(settlementPath);

  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      (owner) => worker.decisionLineage(owner, owner.signal),
      (lineage) => ({ ...lineage }),
    ),
  ).rejects.toThrow(unavailable);
  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      async (owner) => {
        const old = await worker.decisionLineage(owner, owner.signal);
        await worker.decisionLineage(owner, owner.signal);
        return old;
      },
      (lineage) => lineage,
    ),
  ).rejects.toThrow(unavailable);
  f.lineage.decision.status = "approved";
  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      (owner) => worker.decisionLineage(owner, owner.signal),
      (lineage) => lineage,
    ),
  ).rejects.toThrow(unavailable);
  expect(paths()).not.toContain(settlementPath);

  await worker.interactive(session, f.signal, async (owner) => {
    const reading = worker.decisionLineage(owner, owner.signal);
    await expect(reading).rejects.toThrow(unavailable);
  });
  const work = vi.fn(async () => undefined);
  await expect(
    worker.decisionJob(
      { ...f.claim, ...sweep },
      f.signal,
      work,
      () => undefined,
    ),
  ).rejects.toThrow(unavailable);
  expect(work).not.toHaveBeenCalled();
});

it("denies forged lineage and rollback responses", async () => {
  const f = await decisionFixture(true);
  const worker = f.worker();
  const send = f.journalRpc.getMockImplementation()!;
  const alternate = [
    {
      ...f.lineage,
      decision: { ...f.lineage.decision, decision_id: payloadId },
    },
    { ...f.lineage, decision: { ...f.lineage.decision, review_id: other } },
    { ...f.lineage, actor_id: lease },
    { ...f.lineage, root: { ...f.lineage.root, evidence_document_id: user } },
    { ...f.lineage, membership_updated_at: "2026-12-01T00:00:00.0000001Z" },
    { ...f.lineage, transport: lease },
  ];
  for (const reply of alternate) {
    f.journalRpc.mockImplementation((path, args, response) => {
      if (path !== lineagePath) return send(path, args, response);
      writeJson(response, reply);
      return true;
    });
    await expect(
      worker.decisionJob(
        f.claim,
        f.signal,
        (owner) => worker.decisionLineage(owner, owner.signal),
        (lineage) => lineage,
      ),
    ).rejects.toThrow(unavailable);
  }
  f.journalRpc.mockImplementation((path, args, response) => {
    if (path !== lineagePath) return send(path, args, response);
    response
      .writeHead(200, {
        "Content-Type": "application/json",
        "Preference-Applied": "tx=rollback",
      })
      .end(JSON.stringify(f.lineage));
    return true;
  });
  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      (owner) => worker.decisionLineage(owner, owner.signal),
      (lineage) => lineage,
    ),
  ).rejects.toThrow(unavailable);
  const paths = f.journalRpc.mock.calls.map(([path]) => path);
  expect(paths).not.toContain(settlementPath);
});

it.each(["stale", "lost", "rollback", "body"] as const)(
  "fails closed on %s settlement without another write",
  async (failure) => {
    const f = await decisionFixture(true);
    const worker = f.worker();
    const send = f.journalRpc.getMockImplementation()!;
    f.journalRpc.mockImplementation((path, args, response) => {
      if (path !== settlementPath) return send(path, args, response);
      if (failure === "stale") response.writeHead(500).end();
      else if (failure === "lost") response.destroy();
      else if (failure === "rollback") {
        response.writeHead(204, { "Preference-Applied": "tx=rollback" }).end();
      } else writeJson(response, { status: "succeeded" });
      return true;
    });
    await expect(
      worker.decisionJob(
        f.claim,
        f.signal,
        (owner) => worker.decisionLineage(owner, owner.signal),
        (lineage) => lineage,
      ),
    ).rejects.toThrow(unavailable);
    const writes = f.journalRpc.mock.calls.filter(
      ([path]) => path === settlementPath,
    );
    expect(writes).toHaveLength(1);
    expect(f.state.calls.at(-1)?.operation).toBe("verify");
  },
);

it("withholds cleanup during an outstanding lineage read", async () => {
  const f = await decisionFixture(true);
  const worker = f.worker();
  const started = deferred();
  const send = f.journalRpc.getMockImplementation()!;
  f.journalRpc.mockImplementation((path, args, response) => {
    if (path !== lineagePath) return send(path, args, response);
    started.resolve();
    return true;
  });
  let outstanding: Promise<unknown> | undefined;
  await expect(
    worker.decisionJob(
      f.claim,
      f.signal,
      async (owner) => {
        outstanding = worker
          .decisionLineage(owner, owner.signal)
          .catch((error: unknown) => error);
        await started.promise;
        const overlap = worker.decisionLineage(owner, owner.signal);
        await expect(overlap).rejects.toThrow(unavailable);
      },
      () => undefined,
    ),
  ).rejects.toThrow(unavailable);
  await expect(outstanding).resolves.toMatchObject({ message: unavailable });
  expect(f.journalRpc.mock.calls.map(([path]) => path)).toEqual([
    resolveDecisionPath,
    lineagePath,
  ]);
  expect(f.state.calls.at(-1)?.operation).toBe("verify");
});

it.each(["cancelled", "expired"] as const)(
  "does not settle a durable snapshot after the owner is %s",
  async (failure) => {
    const f = await decisionFixture(false);
    const worker = f.worker();
    const caller = new AbortController();
    await expect(
      worker.decisionJob(
        f.claim,
        caller.signal,
        async (owner) => {
          const lineage = await worker.decisionLineage(owner, owner.signal);
          if (failure === "cancelled") caller.abort();
          else f.state.now = () => Date.parse(f.claim.lease_expires_at);
          return lineage;
        },
        (lineage) => lineage,
      ),
    ).rejects.toThrow(unavailable);
    const paths = f.journalRpc.mock.calls.map(([path]) => path);
    expect(paths).not.toContain(settlementPath);
    expect(f.state.calls.at(-1)?.operation).toBe("verify");
  },
);

const factsPath = "/rest/v1/rpc/read_sweep_facts";
const reviewPath = "/rest/v1/rpc/read_sweep_instrument_review";
const sweepRevision = "f".repeat(64);
const enrollmentVersion = "9007199254740993";
const instrument = {
  document_id: "00000000-0000-4000-8000-000000000009",
  document_version_id: "00000000-0000-4000-8000-000000000010",
};

function sweepFactFixture(equity: boolean, count = 51, emptyTargets = false) {
  const kind = equity ? "record_integrity_sweep" : "compliance_sweep";
  const binding = {
    company_id: company,
    run_id: run,
    job_id: jobId,
    attempt: 1,
    actor_id: user,
    membership_id: other,
    membership_updated_at: "2026-12-01T00:00:00.123456+00:00",
    role: "admin",
    workspace_scopes: [equity ? "equity" : "compliance"],
    workspace: equity ? "equity" : "compliance",
    task: equity ? "record_integrity" : "compliance_deadlines",
    job_kind: kind,
    schedule_id: payloadId,
    schedule_version: enrollmentVersion,
  };
  const items = Array.from({ length: count }, (_, index) => {
    const id =
      "00000000-0000-4000-8000-" + String(index + 100).padStart(12, "0");
    if (!equity) {
      return {
        companyId: company,
        obligationId: id,
        workspace: "compliance",
        privileged: false,
        sourceType: "manual",
        status: "open",
        revision: 1,
        dueOn: "2027-01-01",
        reviewerRole: "finance",
        ruleReference: "Synthetic rule",
        sourceCitation: "Synthetic source",
        lastReviewedOn: "2026-12-01",
      };
    }
    const ocfId = "fictional-row-" + index;
    const objectType = index === 1 ? "TX_CONVERTIBLE_ISSUANCE" : "ISSUER";
    return {
      row: {
        company_id: company,
        id,
        ledger_revision: "1",
        position: index + 1,
        ocf_id: ocfId,
        object_type: objectType,
        source: "native",
        payload: {
          id: ocfId,
          object_type: objectType,
          ...(index === 1 && {
            investment_amount: {
              amount: "9007199254740993.05",
              currency: "USD",
            },
          }),
        },
      },
      transaction:
        index === 1
          ? {
              selected: !emptyTargets,
              consent_linked: false,
              instrument_status: "current",
              suppress_instrument_finding: false,
              instrument,
              review_available: !emptyTargets,
            }
          : null,
    };
  });

  function page(value: unknown) {
    const args = value as {
      p_invocation_id: string;
      p_offset: number;
      p_limit: number;
    };
    const end = args.p_offset + args.p_limit;
    return {
      ...binding,
      invocation_id: args.p_invocation_id,
      revision: sweepRevision,
      ledger_revision: equity ? (count === 0 ? "0" : "1") : null,
      targets: emptyTargets ? [] : null,
      offset: args.p_offset,
      next_offset: end < items.length ? end : null,
      complete: end >= items.length,
      items: items.slice(args.p_offset, end),
    };
  }

  return { kind, page, items };
}

it.each([true, false])(
  "loads a complete pinned sweep with Equity %s",
  async (equity) => {
    const f = await fixture();
    const worker = f.worker();
    const source = sweepFactFixture(equity);
    f.journalRpc.mockImplementation((_path, args, response) => {
      writeJson(response, source.page(args));
      return true;
    });

    const claim = { ...f.claim, decision_id: null, kind: source.kind };
    await worker.job(claim, f.signal, async (owner) => {
      expect(() => worker.sweepFacts({ ...owner }, f.signal)).toThrow(
        unavailable,
      );
      expect(() => f.worker().sweepFacts(owner, f.signal)).toThrow(unavailable);
      const owned = await worker.sweepFacts(owner, f.signal);
      expect(owned.snapshot.items).toEqual(source.items);
      expect(owned.snapshot.grant).toMatchObject({
        kind: "scheduled",
        membershipUpdatedAt: "2026-12-01T00:00:00.123456Z",
        trustedTool: equity
          ? "detect_record_integrity"
          : "detect_compliance_deadlines",
        tools: [],
      });
      expect(JSON.stringify(owned.snapshot)).not.toContain(claim.lease_token);
      expect(JSON.stringify(owned.snapshot)).not.toContain(
        owned.budgetBinding.invocation_id,
      );
      expect(owned.budgetBinding.schedule_version).toBe(enrollmentVersion);
      expect(
        await worker.sweepBudget(owner, owned.budgetBinding),
      ).toBeDefined();
      expect(
        await worker.sweepBudget(owner, {
          ...owned.budgetBinding,
          membership_updated_at: "2026-12-01T00:00:00.123457Z",
        }),
      ).toBeUndefined();
    });

    const calls = f.journalRpc.mock.calls.map(([path, args]) => ({
      path,
      args,
    }));
    expect(calls).toEqual(
      [
        { p_offset: 0, p_limit: 50, p_expected_revision: null },
        { p_offset: 50, p_limit: 50, p_expected_revision: sweepRevision },
        { p_offset: 50, p_limit: 1, p_expected_revision: sweepRevision },
      ].map((args) => ({
        path: factsPath,
        args: { ...f.state.calls[1].args, ...args },
      })),
    );
  },
);

const factLimitFailure = {
  code: "54000",
  details: null,
  hint: null,
  message: "Sweep fact limit exceeded",
};

it.each([0, 50])(
  "reduces an oversized Equity page at offset %s and completes the scan",
  async (offset) => {
    const f = await fixture();
    const worker = f.worker();
    const source = sweepFactFixture(true, 101);
    const comment = "x".repeat(320 * 1024);
    for (const [index, item] of source.items.entries()) {
      if (!item.row) throw new Error();
      item.row.ledger_revision = String(Math.floor(index / 20) + 1);
      item.row.position = (index % 20) + 1;
      if (index >= offset && index < offset + 40) {
        Object.assign(item.row.payload, { comments: [comment] });
      }
    }
    f.journalRpc.mockImplementation((_path, args, response) => {
      const page = source.page(args);
      if (Buffer.byteLength(JSON.stringify(page.items)) > factItemByteLimit) {
        response
          .writeHead(500, { "Content-Type": "application/json" })
          .end(JSON.stringify(factLimitFailure));
      } else {
        writeJson(response, { ...page, ledger_revision: "6" });
      }
      return true;
    });

    const claim = { ...f.claim, kind: source.kind, decision_id: null };
    await worker.job(claim, f.signal, async (owner) => {
      const { snapshot } = await worker.sweepFacts(owner, f.signal);
      expect(snapshot.items).toEqual(source.items);
    });
    const coordinates = f.journalRpc.mock.calls.map(([, args]) => {
      const { p_offset, p_limit, p_expected_revision } = args as {
        p_offset: number;
        p_limit: number;
        p_expected_revision: string | null;
      };
      return [p_offset, p_limit, p_expected_revision];
    });
    expect(coordinates).toEqual([
      [0, 50, null],
      ...(offset === 0
        ? [
            [0, 25, null],
            [25, 25, sweepRevision],
          ]
        : [[50, 50, sweepRevision]]),
      [50, 25, sweepRevision],
      [75, 25, sweepRevision],
      [100, 25, sweepRevision],
      [100, 1, sweepRevision],
    ]);
  },
  15_000,
);

it.each(["limit", "non-limit", "rollback", "duplicate code"] as const)(
  "withholds a sweep snapshot on a %s error and bounds any retry",
  async (mode) => {
    const f = await fixture();
    const worker = f.worker();
    const body = JSON.stringify({
      ...factLimitFailure,
      ...(mode === "non-limit" && { code: "P0002" }),
    });
    f.journalRpc.mockImplementation((_path, _args, response) => {
      response
        .writeHead(500, {
          "Content-Type": "application/json",
          ...(mode === "rollback" && { "Preference-Applied": "tx=rollback" }),
        })
        .end(
          mode === "duplicate code" ? '{"code":"P0002",' + body.slice(1) : body,
        );
      return true;
    });

    await expect(
      worker.job({ ...f.claim, ...sweep }, f.signal, (owner) =>
        worker.sweepFacts(owner, f.signal),
      ),
    ).rejects.toThrow(unavailable);
    expect(f.journalRpc.mock.calls.map(([, args]) => args)).toEqual(
      (mode === "limit" ? [50, 25, 12, 6, 3, 1] : [50]).map((p_limit) => ({
        ...f.state.calls[1].args,
        p_offset: 0,
        p_limit,
        p_expected_revision: null,
      })),
    );
  },
);

it.each([
  ["evidence_document", other, "current", false, true, false],
  ["evidence_document", other, "missing", false, true, false],
  ["evidence_document", instrument.document_id, "current", false, false, false],
  ["evidence_document", instrument.document_id, "current", false, true, true],
  ["evidence_document", other, "current", true, true, true],
  ["evidence_document", other, "unavailable", false, true, true],
  ["equity_posting", other, "missing", false, true, true],
] as const)(
  "checks an Equity target %s %s for %s instrument, consent %s, selected %s",
  async (kind, id, status, consentLinked, selected, accepted) => {
    const f = await fixture();
    const worker = f.worker();
    const source = sweepFactFixture(true, 2);
    const transaction = source.items[1]?.transaction;
    if (!transaction) throw new Error();
    Object.assign(transaction, {
      selected,
      consent_linked: consentLinked,
      instrument_status: status,
      instrument: status === "current" ? instrument : null,
      review_available: false,
    });
    f.journalRpc.mockImplementation((_path, args, response) => {
      writeJson(response, { ...source.page(args), targets: [{ kind, id }] });
      return true;
    });

    const claim = { ...f.claim, kind: source.kind, decision_id: null };
    const snapshot = worker.job(claim, f.signal, async (owner) => {
      const owned = await worker.sweepFacts(owner, f.signal);
      return owned.snapshot;
    });
    if (accepted) {
      await expect(snapshot).resolves.toMatchObject({
        items: source.items,
        targets: [{ kind, id }],
      });
    } else {
      await expect(snapshot).rejects.toThrow(unavailable);
    }
  },
);

it.each([
  ["1.0", true],
  ["1.00000000000000000", true],
  ["1.00000000000000001", false],
  ["9007199254740992.0", false],
] as const)(
  "reads the exact OCF integer spelling %s only when safe",
  async (seniority, accepted) => {
    const f = await fixture();
    const worker = f.worker();
    const source = sweepFactFixture(true, 1);
    const item = source.items[0];
    if (!item?.row) throw new Error();
    item.row.object_type = "STOCK_CLASS";
    item.row.payload.object_type = "STOCK_CLASS";
    Object.assign(item.row.payload, { seniority: 1 });
    f.journalRpc.mockImplementation((_path, args, response) => {
      const body = JSON.stringify(source.page(args)).replace(
        '"seniority":1',
        '"seniority":' + seniority,
      );
      response.writeHead(200, { "Content-Type": "application/json" }).end(body);
      return true;
    });

    const claim = { ...f.claim, kind: source.kind, decision_id: null };
    const snapshot = worker.job(claim, f.signal, async (owner) => {
      const owned = await worker.sweepFacts(owner, f.signal);
      return owned.snapshot;
    });
    if (accepted) {
      await expect(snapshot).resolves.toMatchObject({ items: [item] });
    } else {
      await expect(snapshot).rejects.toThrow(unavailable);
    }
    const integerRpc = '{"number":' + seniority + "}";
    expect(() => decodeIntegerRpcJson(integerRpc)).toThrow();
  },
);

it.each([true, false])(
  "preserves empty targeted work with Equity %s",
  async (equity) => {
    const f = await fixture();
    const worker = f.worker();
    const source = sweepFactFixture(equity, equity ? 2 : 0, true);
    f.journalRpc.mockImplementation((_path, args, response) => {
      writeJson(response, source.page(args));
      return true;
    });

    const claim = { ...f.claim, kind: source.kind, decision_id: null };
    await worker.job(claim, f.signal, async (owner) => {
      const { snapshot, readReview } = await worker.sweepFacts(owner, f.signal);
      expect(snapshot.targets).toEqual([]);
      expect(snapshot.items).toEqual(source.items);
      await expect(readReview(1, "status", f.signal)).rejects.toThrow(
        unavailable,
      );
    });
    expect(f.journalRpc.mock.calls.every(([path]) => path === factsPath)).toBe(
      true,
    );
  },
);

it.each([
  "changed revision",
  "changed enrollment",
  "changed grant microsecond",
  "wrong invocation",
  "wrong attempt",
  "foreign tenant",
  "foreign row",
  "scope mismatch",
  "mixed targets",
  "bad offset",
  "truncated",
  "substituted tail",
  "unknown field",
  "rounded integer",
  "oversized",
  "rollback",
] as const)("withholds a sweep snapshot on %s", async (failure) => {
  const f = await fixture();
  const worker = f.worker();
  const source = sweepFactFixture(false);
  f.journalRpc.mockImplementation((_path, args, response) => {
    const page = source.page(args);
    const continuation = page.offset === 50;
    const substituteTail =
      failure === "substituted tail" &&
      continuation &&
      (args as { p_limit: number }).p_limit === 1;
    if (failure === "oversized") {
      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": 13 * 1024 * 1024,
        })
        .end();
    } else if (failure === "rollback") {
      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Preference-Applied": "tx=rollback",
        })
        .end(JSON.stringify(page));
    } else if (failure === "rounded integer") {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(page).replace(
            '"revision":1',
            '"revision":1.00000000000000001',
          ),
        );
    } else {
      writeJson(response, {
        ...page,
        ...(failure === "changed revision" &&
          continuation && { revision: "a".repeat(64) }),
        ...(failure === "changed enrollment" &&
          continuation && { schedule_id: other }),
        ...(failure === "changed grant microsecond" &&
          continuation && {
            membership_updated_at: "2026-12-01T00:00:00.123457+00:00",
          }),
        ...(failure === "wrong invocation" && { invocation_id: other }),
        ...(failure === "wrong attempt" && { attempt: 2 }),
        ...(failure === "foreign tenant" && { company_id: other }),
        ...(failure === "foreign row" && {
          items: [
            { ...page.items[0], companyId: other },
            ...page.items.slice(1),
          ],
        }),
        ...(failure === "scope mismatch" && { workspace: "equity" }),
        ...(failure === "mixed targets" && {
          targets: [{ kind: "equity_posting", id: other }],
        }),
        ...(failure === "bad offset" && { next_offset: 2 }),
        ...(failure === "truncated" &&
          page.offset === 0 && { next_offset: null, complete: true }),
        ...(substituteTail && {
          items: [{ ...page.items[0], sourceCitation: "Different source" }],
        }),
        ...(failure === "unknown field" && { lease_token: lease }),
      });
    }
    return true;
  });

  await expect(
    worker.job({ ...f.claim, ...sweep }, f.signal, (owner) =>
      worker.sweepFacts(owner, f.signal),
    ),
  ).rejects.toThrow(unavailable);
});

function sweepReviewFixture() {
  const scope = { company_id: company, ...instrument };
  const wrappedKey = {
    ...envelope,
    masterKeyVersion: 1,
    ciphertext: "A".repeat(43),
  };
  const encrypted = { ...envelope, ciphertext: "QUJDRA" };
  const counts = { page_count: 1, proposal_count: 2 };
  const derivative = {
    ...scope,
    ...counts,
    text_status: "text",
    wrapped_key: wrappedKey,
    encrypted_payload: encrypted,
  };
  const decision = {
    actor_id: user,
    created_at: receipt.created_at,
    decision_envelope: encrypted,
  };
  return {
    status: {
      ...scope,
      ...counts,
      is_current: true,
      status: "ready",
      has_pdf: false,
    },
    text: { ...derivative, derivative: "text" },
    suggestions: { ...derivative, derivative: "suggestions" },
    decisions: {
      ...scope,
      wrapped_key: wrappedKey,
      decisions: [
        {
          ...decision,
          decision_id: payloadId,
          proposal_index: 0,
          action: "confirm",
        },
        {
          ...decision,
          decision_id: other,
          proposal_index: 1,
          action: "dismiss",
        },
      ],
    },
  };
}

it("binds every audited review read to its exact eligible row and pinned revision", async () => {
  const f = await fixture();
  const worker = f.worker();
  const source = sweepFactFixture(true, 3);
  const materials = sweepReviewFixture();
  type Material = keyof typeof materials;
  let rollback = false;
  let stale = false;
  let foreign = false;
  f.journalRpc.mockImplementation((path, args, response) => {
    if (path === reviewPath) {
      const { p_material } = args as { p_material: Material };
      const result = materials[p_material];
      if (rollback) {
        response
          .writeHead(200, {
            "Content-Type": "application/json",
            "Preference-Applied": "tx=rollback",
          })
          .end(JSON.stringify(result));
      } else {
        writeJson(
          response,
          foreign ? { ...result, document_id: other } : result,
        );
      }
    } else {
      const page = source.page(args);
      writeJson(
        response,
        stale && page.offset === 2
          ? { ...page, revision: "a".repeat(64) }
          : page,
      );
    }
    return true;
  });

  const claim = { ...f.claim, kind: source.kind, decision_id: null };
  await worker.job(claim, f.signal, async (owner) => {
    const owned = await worker.sweepFacts(owner, f.signal);
    for (const material of Object.keys(materials) as Material[]) {
      await expect(owned.readReview(1, material, f.signal)).resolves.toEqual(
        materials[material],
      );
    }
    await expect(owned.readReview(0, "text", f.signal)).rejects.toThrow(
      unavailable,
    );
    await expect(
      owned.readReview(1, "pdf" as Material, f.signal),
    ).rejects.toThrow(unavailable);
    await owned.recheck(f.signal);
    const reviews = f.journalRpc.mock.calls.filter(
      ([path]) => path === reviewPath,
    );
    expect(reviews.map(([, args]) => args)).toEqual(
      Object.keys(materials).map((material) => ({
        ...f.state.calls[1].args,
        p_offset: 1,
        p_material: material,
        p_expected_revision: sweepRevision,
      })),
    );
    foreign = true;
    await expect(owned.readReview(1, "status", f.signal)).rejects.toThrow(
      unavailable,
    );
    foreign = false;
    rollback = true;
    await expect(owned.readReview(1, "text", f.signal)).rejects.toThrow(
      unavailable,
    );
    rollback = false;
    stale = true;
    await expect(owned.readReview(1, "decisions", f.signal)).rejects.toThrow(
      unavailable,
    );
  });
});

it("accepts only exact JSONB integers in the two wrapped key versions", async () => {
  const f = await fixture();
  const worker = f.worker();
  const source = sweepFactFixture(true, 3);
  const materials = sweepReviewFixture();
  const wrapped = JSON.stringify(materials.text.wrapped_key);
  const text = JSON.stringify(materials.text);
  const decisions = JSON.stringify(materials.decisions);
  const maximumScale = "0".repeat(16_383);
  let wireBody = "";

  f.journalRpc.mockImplementation((path, args, response) => {
    if (path === reviewPath) {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(wireBody);
    } else {
      writeJson(response, source.page(args));
    }
    return true;
  });

  const claim = { ...f.claim, kind: source.kind, decision_id: null };
  await worker.job(claim, f.signal, async (owner) => {
    const owned = await worker.sweepFacts(owner, f.signal);
    for (const zeros of ["0", maximumScale]) {
      const scaled = wrapped
        .replace('"formatVersion":1', '"format\\u0056ersion": 1.' + zeros)
        .replace('"masterKeyVersion":1', '"masterKeyVersion": 1.' + zeros);
      for (const material of ["text", "suggestions", "decisions"] as const) {
        wireBody = JSON.stringify(materials[material]).replace(
          '"wrapped_key":' + wrapped,
          '"wrapped\\u005fkey": ' + scaled,
        );
        await expect(owned.readReview(1, material, f.signal)).resolves.toEqual(
          materials[material],
        );
      }
    }

    for (const [description, version] of [
      ["fractional", "1.25"],
      ["rounded", "1." + maximumScale.slice(1) + "1"],
      ["unsafe", "9007199254740993.0"],
      ["too many fractional zeros", "1." + maximumScale + "0"],
      ["exponent", "1e0"],
      ["leading zero", "01.0"],
      ["string", '"1.0"'],
      ["duplicate", '1,"masterKey\\u0056ersion":1.0'],
    ]) {
      wireBody = text.replace(
        '"masterKeyVersion":1',
        '"masterKeyVersion":' + version,
      );
      await expect(
        owned.readReview(1, "text", f.signal),
        description,
      ).rejects.toThrow(unavailable);
    }

    for (const [canonical, scaled] of [
      ['"page_count":1', '"page_count":1.0'],
      ['"proposal_count":2', '"proposal_count":2.0'],
      [
        '"encrypted_payload":{"formatVersion":1',
        '"encrypted_payload":{"formatVersion":1.0',
      ],
      ['"wrapped_key":', '"wrapped_key":' + wrapped + ',"wrapped\\u005fkey":'],
    ]) {
      wireBody = text.replace(canonical, scaled);
      await expect(owned.readReview(1, "text", f.signal)).rejects.toThrow(
        unavailable,
      );
    }
    wireBody = decisions.replace('"proposal_index":0', '"proposal_index":0.0');
    await expect(owned.readReview(1, "decisions", f.signal)).rejects.toThrow(
      unavailable,
    );
  });
});

it.each(["cancellation", "expiry"])(
  "rejects a sweep after %s in transit",
  async (mode) => {
    let now = Date.now();
    const f = await fixture(() => now);
    const caller = new AbortController();
    const worker = f.worker();
    const source = sweepFactFixture(false);
    f.journalRpc.mockImplementation((_path, args, response) => {
      if (mode === "expiry") now += 60_001;
      else caller.abort(new Error("private cancellation reason"));
      writeJson(response, source.page(args));
      return true;
    });
    await expect(
      worker.job({ ...f.claim, ...sweep }, caller.signal, (owner) =>
        worker.sweepFacts(owner, caller.signal),
      ),
    ).rejects.toThrow(unavailable);
    expect(f.state.calls.some(({ operation }) => operation === "release")).toBe(
      false,
    );
  },
);

it("refuses sweep requests after release and from a decision job", async () => {
  const f = await fixture();
  const worker = f.worker();
  const source = sweepFactFixture(false, 0);
  let retired: RunInvocationOwnership | undefined;
  let recheck: ((signal: AbortSignal) => Promise<void>) | undefined;
  f.journalRpc.mockImplementation((_path, args, response) => {
    writeJson(response, source.page(args));
    return true;
  });
  await worker.job(f.claim, f.signal, async (owner) => {
    expect(() => worker.sweepFacts(owner, f.signal)).toThrow(unavailable);
  });
  await worker.job({ ...f.claim, ...sweep }, f.signal, async (owner) => {
    retired = owner;
    recheck = (await worker.sweepFacts(owner, f.signal)).recheck;
  });
  await worker.job({ ...f.claim, ...sweep }, f.signal, async () => {
    expect(() => worker.sweepFacts(retired!, f.signal)).toThrow(unavailable);
    await expect(recheck!(f.signal)).rejects.toThrow(unavailable);
  });
  expect(f.journalRpc).toHaveBeenCalledTimes(2);
});
