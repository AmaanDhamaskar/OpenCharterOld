import { EventEmitter } from "node:events";
import { type ClientRequest, get, IncomingMessage } from "node:http";
import { Socket } from "node:net";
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
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  get: vi.fn(),
}));

const project = "opencharter-auth-0123456789abcdef0123";
const reloadFailure = "Could not disable local gateway request logging.";
const turnoverFailure = "Could not confirm that the local gateway reloaded.";
const visibilityFailure = "Could not confirm local gateway log collection.";
const transportFailure =
  "Could not connect for the local gateway verification check.";
const deliveryFailure =
  "Could not confirm delivery of the local gateway verification probe.";
const interrupted = "The local gateway verification check was interrupted.";
const statusFailure =
  "The local gateway verification check received an unexpected response status.";
const loggedFailure =
  "The local gateway verification check found a logged probe.";
const logsUnavailable = "Could not verify local gateway logging.";

type Outcome = "refused" | "reset" | "aborted" | "status" | "clean";
type LogOutcome =
  | "pending"
  | "logged-stdout"
  | "logged-stderr"
  | "unreadable"
  | "different-attempt"
  | "stdout-only"
  | "stderr-only"
  | "swapped"
  | "clean";
type Scenario = {
  outcomeFor?: (attempt: number) => Outcome;
  workerPoll?: (poll: number) => string;
  logPoll?: (poll: number, attempt: number) => LogOutcome;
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
  const responses: IncomingMessage[] = [];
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
      const outcome = logPoll(++reads, attempts);
      if (outcome === "unreadable") {
        stderr.write("synthetic diagnostic");
        return 1;
      }
      if (outcome === "pending") return 0;
      const selected = outcome === "different-attempt" ? 9 : attempts - 1;
      const witness = `opencharter-gateway-log-check`;
      if (outcome === "logged-stdout") stdout.write(`${markers[0]}\n`);
      if (outcome === "logged-stderr") stderr.write(`${markers[0]}\n`);
      if (outcome !== "stderr-only") {
        stdout.write(
          `${witness} ${outcome === "swapped" ? "stderr" : "stdout"} ${generation}-${selected}\n`,
        );
      }
      if (outcome !== "stdout-only") {
        stderr.write(
          `${witness} ${outcome === "swapped" ? "stdout" : "stderr"} ${generation}-${selected}\n`,
        );
      }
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
      expect(url.pathname === "/auth/v1/health").toBe(true);
      expect(workerPolls).toBeGreaterThan(0);
      return new Response();
    }),
  );

  vi.mocked(get).mockImplementation((target, options, callback) => {
    const url = new URL(target);
    expect(url.origin === "http://127.0.0.1:1234").toBe(true);
    expect(url.pathname === "/auth/v1/verify").toBe(true);
    expect(url.searchParams.get("type") === "magiclink").toBe(true);
    expect(options.signal instanceof AbortSignal).toBe(true);
    expect(options.agent).toBe(false);
    const headers = new Headers(options.headers as Record<string, string>);
    expect(headers.get("Connection")).toBe("close");
    const nextHeader = headers.get("X-OpenCharter-Log-Check");
    expect(Boolean(nextHeader && nextHeader !== header)).toBe(true);
    header = nextHeader ?? "";
    const marker = url.searchParams.get("token") ?? "";
    expect(
      marker.startsWith("logging-probe-") && !markers.includes(marker),
    ).toBe(true);
    markers.push(marker);
    const outcome = outcomeFor(++attempts);
    const expectedWitness = `${generation}-${attempts - 1}`;
    expect(
      config.includes(`~^/auth/v1/verify:${header}$ "${expectedWitness}";`),
    ).toBe(true);
    expect(!config.includes(marker)).toBe(true);

    const request = new EventEmitter();
    queueMicrotask(() => {
      if (
        outcome === "refused" ||
        outcome === "reset" ||
        outcome === "aborted"
      ) {
        const error = new Error("Synthetic socket failure.");
        const code = {
          refused: "ECONNREFUSED",
          reset: "ECONNRESET",
          aborted: "ABORT_ERR",
        }[outcome];
        const syscall = outcome === "refused" ? "connect" : "read";
        request.emit("error", Object.assign(error, { code, syscall }));
        return;
      }
      const response = new IncomingMessage(new Socket());
      response.statusCode = outcome === "status" ? 503 : 303;
      response.headers.location = "/synthetic-redirect-target";
      responses.push(response);
      callback?.(response);
    });
    return request as ClientRequest;
  });
  return {
    counts: () => ({ attempts, reads, workerPolls }),
    allBodiesCancelled: () => responses.every((response) => response.destroyed),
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

it.each([
  { outcome: "refused", reads: 1 },
  { outcome: "status", reads: 2 },
] as const)(
  "waits for a clean redirect after a transient $outcome failure",
  async ({ outcome, reads }) => {
    const gateway = simulateGateway({
      outcomeFor: (attempt) => (attempt === 1 ? outcome : "clean"),
    });
    await secureLocalGateway(project, 1234);
    expect(gateway.counts()).toEqual({ attempts: 2, reads, workerPolls: 1 });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it.each([
  { outcome: "refused", message: transportFailure, reads: 0 },
  { outcome: "status", message: statusFailure, reads: 10 },
] as const)(
  "rejects persistent $outcome failures",
  async ({ outcome, message, reads }) => {
    const gateway = simulateGateway({ outcomeFor: () => outcome });
    await expectFailure(secureLocalGateway(project, 1234), message);
    expect(gateway.counts()).toEqual({
      attempts: 10,
      reads,
      workerPolls: 1,
    });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it.each(["reset", "aborted"] as const)(
  "fails closed after a %s when delivery is uncertain",
  async (outcome) => {
    const gateway = simulateGateway({
      outcomeFor: (attempt) => (attempt === 1 ? outcome : "clean"),
    });
    await expectFailure(secureLocalGateway(project, 1234), deliveryFailure);
    expect(gateway.counts()).toEqual({ attempts: 1, reads: 0, workerPolls: 1 });
  },
);

it("fails closed when Docker cannot read the logs", async () => {
  const gateway = simulateGateway({ logPoll: () => "unreadable" });
  await expectFailure(secureLocalGateway(project, 1234), logsUnavailable);
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1, workerPolls: 1 });
});

it.each(["clean", "logged-stderr"] as const)(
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
    if (outcome === "logged-stderr") await expectFailure(check, loggedFailure);
    else await check;
    expect(gateway.counts()).toEqual({ attempts: 1, reads: 3, workerPolls: 1 });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it.each(["pending", "stdout-only", "stderr-only", "swapped"] as const)(
  "fails closed when the log collector only shows %s records",
  async (outcome) => {
    const deadline = controlledDeadline();
    const gateway = simulateGateway({ logPoll: () => outcome });
    vi.mocked(setTimeout).mockImplementationOnce(async () => deadline.abort());
    await expectFailure(secureLocalGateway(project, 1234), visibilityFailure);
    expect(gateway.counts()).toEqual({ attempts: 1, reads: 1, workerPolls: 1 });
  },
);

it.each([
  { first: "stdout-only", later: "logged-stderr" },
  { first: "stderr-only", later: "logged-stdout" },
] as const)(
  "rejects a redirect when the other stream catches up after $first",
  async ({ first, later }) => {
    const gateway = simulateGateway({
      logPoll: (poll) => (poll === 1 ? first : later),
    });
    await expectFailure(secureLocalGateway(project, 1234), loggedFailure);
    expect(gateway.counts()).toEqual({ attempts: 1, reads: 2, workerPolls: 1 });
  },
);

it("rejects a delayed logged probe from a failed attempt before retrying", async () => {
  const gateway = simulateGateway({
    outcomeFor: (attempt) => (attempt === 1 ? "status" : "clean"),
    logPoll: (poll, attempt) => {
      if (attempt === 2) return "clean";
      return poll === 1 ? "pending" : "logged-stderr";
    },
  });
  await expectFailure(secureLocalGateway(project, 1234), loggedFailure);
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 2, workerPolls: 1 });
});

it("stops probing after cancellation", async () => {
  const controller = new AbortController();
  const gateway = simulateGateway({
    outcomeFor: () => {
      controller.abort();
      return "aborted";
    },
  });
  await expectFailure(
    secureLocalGateway(project, 1234, { signal: controller.signal }),
    interrupted,
  );
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 0, workerPolls: 1 });
});
