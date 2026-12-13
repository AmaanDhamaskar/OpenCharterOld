import { PassThrough } from "node:stream";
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
const transportFailure =
  "Could not connect for the local gateway verification check.";
const statusFailure =
  "The local gateway verification check received an unexpected response status.";
const loggedFailure =
  "The local gateway verification check found a logged probe.";
const logsUnavailable = "Could not verify local gateway logging.";

type Outcome = "transport" | "status" | "logged" | "unreadable" | "clean";

function simulateGateway(outcomeFor: (attempt: number) => Outcome) {
  let attempts = 0;
  let reads = 0;
  const markers = new Set<string>();
  const loggedMarkers: string[] = [];
  const bodies: Response[] = [];
  const stop = vi.fn(async () => {});
  const commands = vi.mocked(launchProcess);
  commands.mockImplementation((command, args) => {
    expect(command === "docker").toBe(true);
    expect(args[0] === "exec" || args[0] === "logs").toBe(true);
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const exit = Promise.resolve().then(() => {
      if (args[0] === "exec") return 0;
      reads++;
      const outcome = outcomeFor(attempts);
      // Keep earlier entries in the returned log, as Docker would.
      stderr.write(loggedMarkers.join("\n"));
      return outcome === "unreadable" ? 1 : 0;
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
        expect(commands.mock.calls.length).toBe(1);
        return new Response();
      }

      expect(url.pathname === "/auth/v1/verify").toBe(true);
      expect(url.searchParams.get("type") === "magiclink").toBe(true);
      expect(new Headers(init.headers).get("Connection")).toBe("close");
      const marker = url.searchParams.get("token") ?? "";
      expect(marker.startsWith("logging-probe-") && !markers.has(marker)).toBe(
        true,
      );
      markers.add(marker);
      const outcome = outcomeFor(++attempts);
      if (outcome === "transport") throw new Error("Synthetic socket failure.");
      if (outcome === "logged" || outcome === "unreadable")
        loggedMarkers.push(marker);
      const response = new Response("synthetic response body", {
        status: outcome === "status" ? 503 : 303,
        headers: { Location: "/synthetic-redirect-target" },
      });
      bodies.push(response);
      return response;
    }),
  );
  return {
    counts: () => ({ attempts, reads }),
    allBodiesCancelled: () => bodies.every((response) => response.bodyUsed),
    stop,
  };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each(["transport", "status", "logged"] as const)(
  "waits for a clean redirect after a transient %s failure",
  async (outcome) => {
    const gateway = simulateGateway((attempt) =>
      attempt === 1 ? outcome : "clean",
    );
    await secureLocalGateway(project, 1234, {});
    expect(gateway.counts()).toEqual({
      attempts: 2,
      reads: outcome === "logged" ? 2 : 1,
    });
    expect(gateway.allBodiesCancelled()).toBe(true);
  },
);

it.each([
  { outcome: "transport", message: transportFailure, reads: 0 },
  { outcome: "status", message: statusFailure, reads: 0 },
  { outcome: "logged", message: loggedFailure, reads: 10 },
] as const)("rejects persistent $outcome failures", async (row) => {
  const gateway = simulateGateway(() => row.outcome);
  const error = await secureLocalGateway(project, 1234, {}).catch(
    (error: unknown) => error,
  );
  expect(error instanceof Error && error.message === row.message).toBe(true);
  expect(gateway.counts()).toEqual({ attempts: 10, reads: row.reads });
  expect(gateway.allBodiesCancelled()).toBe(true);
});

it("fails closed when Docker cannot read the logs", async () => {
  const gateway = simulateGateway(() => "unreadable");
  const error = await secureLocalGateway(project, 1234, {}).catch(
    (error: unknown) => error,
  );
  expect(error instanceof Error && error.message === logsUnavailable).toBe(
    true,
  );
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1 });
  expect(gateway.stop).toHaveBeenCalledTimes(2);
});

it("stops probing after cancellation", async () => {
  const controller = new AbortController();
  const gateway = simulateGateway(() => {
    controller.abort();
    return "transport";
  });
  await secureLocalGateway(project, 1234, { signal: controller.signal }).then(
    () => expect.unreachable("A cancelled check succeeded."),
    () => expect(controller.signal.aborted).toBe(true),
  );
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 0 });
});

it("accepts a redirect only after a successful log read", async () => {
  const gateway = simulateGateway(() => "clean");
  await secureLocalGateway(project, 1234, {});
  expect(gateway.counts()).toEqual({ attempts: 1, reads: 1 });
  expect(gateway.allBodiesCancelled()).toBe(true);
});
