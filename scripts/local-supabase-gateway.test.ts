import { PassThrough } from "node:stream";
import { setTimeout } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { launchProcess } from "./auth-browser-process.mjs";
// @ts-expect-error The Node launcher helper has no TypeScript declarations.
import { secureLocalGateway } from "./local-supabase.mjs";

vi.mock("./auth-browser-process.mjs", async (original) => ({
  ...(await original<typeof import("./auth-browser-process.mjs")>()),
  launchProcess: vi.fn(),
}));
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(async () => {}) }));

const project = "opencharter-auth-0123456789abcdef0123";
const reloadFailure = "Could not disable local gateway request logging.";
const turnoverFailure = "Could not confirm that the local gateway reloaded.";
const visibilityFailure = "Could not confirm local gateway log collection.";
const transportFailure =
  "Could not connect for the local gateway verification check.";
const statusFailure =
  "The local gateway verification check received an unexpected response status.";
const loggedFailure =
  "The local gateway verification check found a logged probe.";
const logsUnavailable = "Could not verify local gateway logging.";

type Outcome = "transport" | "status" | "clean";
type Scenario = {
  outcomeFor?: (attempt: number) => Outcome;
  workerPoll?: (poll: number) => string;
  logPoll?: (
    poll: number,
  ) => "pending" | "logged" | "unreadable" | "different-attempt" | "clean";
  reload?: () => Promise<number>;
};

function simulateGateway({
  outcomeFor = () => "clean",
  workerPoll = () => "42\n",
  logPoll = () => "clean",
  reload = async () => 0,
}: Scenario = {}) {
  let attempts = 0;
  let reads = 0;
  let workerPolls = 0;
  let generation = "";
  let config = "";
  let header = "";
  const markers: string[] = [];
  const bodies: Response[] = [];
  const stop = vi.fn(async () => {});
  vi.mocked(launchProcess).mockImplementation((command, args) => {
    expect(command === "docker").toBe(true);
    expect(args[0] === "exec" || args[0] === "logs").toBe(true);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const exit = Promise.resolve().then(() => {
      if (args[0] === "exec") {
        if (args[6]) {
          generation = args[6];
          config = args[7];
          return reload();
        }
        stdout.write(workerPoll(++workerPolls));
        return 0;
      }
      if (!attempts) {
        stdout.write(`opencharter-gateway-worker ${generation} 42\n`);
        return 0;
      }
      const outcome = logPoll(++reads);
      if (outcome === "unreadable") {
        stderr.write("synthetic diagnostic");
        return 1;
      }
      if (outcome === "pending") return 0;
      const selected = outcome === "different-attempt" ? 9 : attempts - 1;
      const witness = `opencharter-gateway-log-check ${generation}-${selected}`;
      stdout.write(`${witness}\n`);
      if (outcome === "logged") stderr.write(`${markers[0]}\n`);
      return 0;
    });
    return { exit, ready: Promise.resolve(false), stdout, stderr, stop };
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.origin === "http://127.0.0.1:1234").toBe(true);
      expect(init.redirect === "manual").toBe(true);
      expect(init.signal instanceof AbortSignal).toBe(true);
      if (url.pathname === "/auth/v1/health") {
        expect(workerPolls).toBeGreaterThan(0);
        return new Response();
      }

      expect(url.pathname === "/auth/v1/verify").toBe(true);
      expect(url.searchParams.get("type") === "magiclink").toBe(true);
      expect(new Headers(init.headers).get("Connection")).toBe("close");
      const nextHeader = new Headers(init.headers).get(
        "X-OpenCharter-Log-Check",
      );
      expect(Boolean(nextHeader && nextHeader !== header)).toBe(true);
      header = nextHeader ?? "";
      const marker = url.searchParams.get("token") ?? "";
      expect(
        marker.startsWith("logging-probe-") && !markers.includes(marker),
      ).toBe(true);
      markers.push(marker);
      const outcome = outcomeFor(++attempts);
      const expectedWitness = `opencharter-gateway-log-check ${generation}-${attempts - 1}`;
      expect(
        config.includes(`~^/auth/v1/verify:${header}$ "${expectedWitness}";`),
      ).toBe(true);
      expect(!config.includes(marker)).toBe(true);
      if (outcome === "transport") throw new Error("Synthetic socket failure.");
      const response = new Response("synthetic response body", {
        status: outcome === "status" ? 503 : 303,
        headers: { Location: "/synthetic-redirect-target" },
      });
      bodies.push(response);
      return response;
    }),
  );
  return {
    counts: () => ({ attempts, reads, workerPolls }),
    allBodiesCancelled: () => bodies.every((response) => response.bodyUsed),
    stop,
  };
}

function controlledDeadline() {
  const deadline = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockImplementationOnce((duration) => {
    expect(duration).toBe(30_000);
    return deadline.signal;
  });
  return deadline;
}

async function expectFailure(result: Promise<unknown>, message: string) {
  const error = await result.catch((error: unknown) => error);
  expect(error instanceof Error && error.message === message).toBe(true);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("bounds a stalled reload even when called by the development launcher without options", async () => {
  const deadline = controlledDeadline();
  const gateway = simulateGateway({
    reload: () => {
      deadline.abort();
      return new Promise(() => {});
    },
  });
  await expectFailure(secureLocalGateway(project, 1234), reloadFailure);
  expect(gateway.counts()).toEqual({ attempts: 0, reads: 0, workerPolls: 0 });
  expect(gateway.stop).toHaveBeenCalledTimes(1);
});

it("cancels a stalled reload when the Auth launcher is interrupted", async () => {
  const controller = new AbortController();
  const gateway = simulateGateway({
    reload: () => {
      controller.abort();
      return new Promise(() => {});
    },
  });
  await expectFailure(
    secureLocalGateway(project, 1234, { signal: controller.signal }),
    reloadFailure,
  );
  expect(gateway.counts()).toEqual({ attempts: 0, reads: 0, workerPolls: 0 });
  expect(gateway.stop).toHaveBeenCalledTimes(1);
});

it("waits for every old worker to exit before sending a verification probe", async () => {
  const gateway = simulateGateway({
    workerPoll: (poll) => {
      expect(gateway.counts().attempts).toBe(0);
      return poll === 1 ? "41\n42\n" : "42\n";
    },
  });
  await secureLocalGateway(project, 1234);
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1, workerPolls: 2 });
});

it("fails before probing if old workers remain at the readiness deadline", async () => {
  const deadline = controlledDeadline();
  const gateway = simulateGateway({
    workerPoll: (poll) => {
      if (poll === 2) deadline.abort();
      return "41\n42\n";
    },
  });
  await expectFailure(secureLocalGateway(project, 1234), turnoverFailure);
  expect(gateway.counts()).toEqual({ attempts: 0, reads: 0, workerPolls: 2 });
});

it.each(["transport", "status"] as const)(
  "waits for a clean redirect after a transient %s failure",
  async (outcome) => {
    const gateway = simulateGateway({
      outcomeFor: (attempt) => (attempt === 1 ? outcome : "clean"),
    });
    await secureLocalGateway(project, 1234);
    expect(gateway.counts()).toEqual({ attempts: 2, reads: 1, workerPolls: 1 });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it.each([
  { outcome: "transport", message: transportFailure },
  { outcome: "status", message: statusFailure },
] as const)(
  "rejects persistent $outcome failures",
  async ({ outcome, message }) => {
    const gateway = simulateGateway({ outcomeFor: () => outcome });
    await expectFailure(secureLocalGateway(project, 1234), message);
    expect(gateway.counts()).toEqual({
      attempts: 10,
      reads: 0,
      workerPolls: 1,
    });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it("fails closed when Docker cannot read the logs", async () => {
  const gateway = simulateGateway({ logPoll: () => "unreadable" });
  await expectFailure(secureLocalGateway(project, 1234), logsUnavailable);
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1, workerPolls: 1 });
});

it.each(["clean", "logged"] as const)(
  "waits for delayed collection and checks a %s verification probe",
  async (outcome) => {
    const gateway = simulateGateway({
      logPoll: (poll) => {
        if (poll === 1) return "pending";
        if (poll === 2) return "different-attempt";
        return outcome;
      },
    });
    const check = secureLocalGateway(project, 1234);
    if (outcome === "logged") await expectFailure(check, loggedFailure);
    else await check;
    expect(gateway.counts()).toEqual({ attempts: 1, reads: 3, workerPolls: 1 });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it("fails closed when the log collector never shows the verification witness", async () => {
  const deadline = controlledDeadline();
  const gateway = simulateGateway({ logPoll: () => "pending" });
  vi.mocked(setTimeout).mockImplementationOnce(async () => deadline.abort());
  await expectFailure(secureLocalGateway(project, 1234), visibilityFailure);
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1, workerPolls: 1 });
});

it("rejects a logged probe from an earlier attempt", async () => {
  const gateway = simulateGateway({
    outcomeFor: (attempt) => (attempt === 1 ? "status" : "clean"),
    logPoll: () => "logged",
  });
  await expectFailure(secureLocalGateway(project, 1234), loggedFailure);
  expect(gateway.counts()).toEqual({ attempts: 2, reads: 1, workerPolls: 1 });
});

it("stops probing after cancellation", async () => {
  const controller = new AbortController();
  const gateway = simulateGateway({
    outcomeFor: () => {
      controller.abort();
      return "transport";
    },
  });
  await expectFailure(
    secureLocalGateway(project, 1234, { signal: controller.signal }),
    transportFailure,
  );
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 0, workerPolls: 1 });
});
