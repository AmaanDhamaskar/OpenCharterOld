import { randomUUID } from "node:crypto";
import { getEventListeners } from "node:events";
import {
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_SANDBOX_INPUT_BYTES,
  MAX_SANDBOX_OUTPUT_BYTES,
  runSandboxedPython,
} from "./sandbox-process.ts";
import { DocumentSandboxError } from "./sandbox.ts";

const options = {
  entryPath: fileURLToPath(
    new URL("./sandbox-fixtures/probe.py", import.meta.url),
  ),
  timeoutMs: 20_000,
};
const failure = new DocumentSandboxError();
const run = (input: string) =>
  runSandboxedPython("inspect", Buffer.from(input), options);

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) =>
    server.once("error", reject).listen(path, resolve),
  );
}

async function fixtureProcessId(
  marker: string,
  beforeLaunch: ReadonlySet<string>,
): Promise<string | undefined> {
  // The fixture can only appear after launch. Avoid opening existing processes' cmdlines.
  for (const pid of await readdir("/proc")) {
    if (beforeLaunch.has(pid) || !/^\d+$/.test(pid)) continue;
    const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(
      () => "",
    );
    if (cmdline.split("\0").includes(marker)) return pid;
  }
}

describe.skipIf(process.env.OPENCHARTER_SANDBOX_INTEGRATION !== "1")(
  "real sandbox",
  () => {
    it("round trips the maximum input and only the selected byte view", async () => {
      const backing = Buffer.alloc(MAX_SANDBOX_INPUT_BYTES + 4, 0xa5);
      const input = backing.subarray(2, -2);
      input.write("echo\0");
      const output = await runSandboxedPython("convert", input, options);
      expect(output.subarray(0, 8).toString()).toBe("convert\0");
      expect(output.subarray(8).equals(input.subarray(5))).toBe(true);

      const oversized = backing.subarray(0, MAX_SANDBOX_INPUT_BYTES + 1);
      oversized.write("echo\0");
      await expect(
        runSandboxedPython("convert", oversized, options),
      ).rejects.toEqual(failure);
    }, 25_000);

    it("isolates files, environment, processes and sockets in each run", async () => {
      const dir = await mkdtemp(join(tmpdir(), "opencharter-probe-"));
      const hostFile = join(dir, "fictional.txt");
      const hostSocket = join(dir, "probe.sock");
      const abstract = `opencharter-${randomUUID()}`;
      const servers = [
        createServer((s) => s.destroy()),
        createServer((s) => s.destroy()),
      ];
      vi.stubEnv("OPENCHARTER_SANDBOX_TEST_SECRET", "fictional sentinel");
      try {
        await writeFile(hostFile, "fictional sentinel");
        await listen(servers[0], hostSocket);
        await listen(servers[1], `\0${abstract}`);
        const request = `isolate\0${JSON.stringify([hostFile, hostSocket, abstract, process.pid])}`;
        expect((await run(request)).toString()).toBe("isolated\n");
        expect((await run(request)).toString()).toBe("isolated\n");
        expect((await readdir(dir)).sort()).toEqual([
          "fictional.txt",
          "probe.sock",
        ]);
        expect(await readFile(hostFile, "utf8")).toBe("fictional sentinel");
      } finally {
        vi.unstubAllEnvs();
        await Promise.all(
          servers.map(
            (server) => new Promise((resolve) => server.close(resolve)),
          ),
        );
        await rm(dir, { recursive: true, force: true });
      }
    }, 45_000);

    it("enforces a low aggregate address-space ceiling across live children", async () => {
      const memoryLimits = { addressSpaceBytes: 64 * 1024 * 1024, tasks: 4 };
      const request = `memory-limits\0${JSON.stringify([memoryLimits.addressSpaceBytes, memoryLimits.tasks])}`;
      const output = await runSandboxedPython("inspect", Buffer.from(request), {
        ...options,
        memoryLimits,
      });
      expect(output.toString()).toBe("memory bounded\n");
    }, 25_000);

    it("leaves no live launcher or namespace supervisor when cancelled at startup", async () => {
      const dir = await mkdtemp(join(tmpdir(), "opencharter-probe-"));
      const entryPath = join(dir, "probe.py");
      const controller = new AbortController();
      try {
        await copyFile(options.entryPath, entryPath);
        const beforeLaunch = new Set(await readdir("/proc"));
        const result = runSandboxedPython(
          "inspect",
          Buffer.from("echo\0fictional data"),
          { ...options, entryPath, signal: controller.signal },
        );
        controller.abort();
        await expect(result).rejects.toEqual(failure);
        await expect
          .poll(() => fixtureProcessId(entryPath, beforeLaunch))
          .toBeUndefined();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }, 10_000);

    it("terminates a timed out job and a descendant in a separate session", async () => {
      const marker = `opencharter-sandbox-${randomUUID()}`;
      const beforeLaunch = new Set(await readdir("/proc"));
      let descendant: string | undefined;
      const timedOut = expect(
        runSandboxedPython("inspect", Buffer.from(`timeout\0${marker}`), {
          ...options,
          timeoutMs: 10_000,
        }),
      ).rejects.toEqual(failure);
      await Promise.all([
        timedOut,
        expect
          .poll(
            async () =>
              (descendant = await fixtureProcessId(marker, beforeLaunch)),
            { timeout: 9500 },
          )
          .toBeDefined(),
      ]);
      await expect
        .poll(() =>
          readFile(`/proc/${descendant}/cmdline`, "utf8").catch(() => ""),
        )
        .not.toContain(marker);
    }, 15_000);

    it("terminates an active job and its descendant on cancellation", async () => {
      const marker = `opencharter-sandbox-${randomUUID()}`;
      const controller = new AbortController();
      const beforeLaunch = new Set(await readdir("/proc"));
      let descendant: string | undefined;
      const result = runSandboxedPython(
        "inspect",
        Buffer.from(`timeout\0${marker}`),
        { ...options, signal: controller.signal },
      ).catch((error: unknown) => error);
      try {
        await expect
          .poll(
            async () =>
              (descendant = await fixtureProcessId(marker, beforeLaunch)),
            { timeout: 5000 },
          )
          .toBeDefined();
      } finally {
        controller.abort(new Error("fictional abort reason"));
      }
      expect(await result).toEqual(failure);
      expect(getEventListeners(controller.signal, "abort")).toEqual([]);
      await expect
        .poll(() =>
          readFile(`/proc/${descendant}/cmdline`, "utf8").catch(() => ""),
        )
        .not.toContain(marker);
    }, 10_000);

    it("removes the cancellation listener after successful and failed exits", async () => {
      const { signal } = new AbortController();
      const runWithSignal = (input: string) =>
        runSandboxedPython("inspect", Buffer.from(input), {
          ...options,
          signal,
        });
      await expect(runWithSignal("echo\0fictional data")).resolves.toEqual(
        Buffer.from("inspect\0fictional data"),
      );
      expect(getEventListeners(signal, "abort")).toEqual([]);
      await expect(runWithSignal("failure")).rejects.toEqual(failure);
      expect(getEventListeners(signal, "abort")).toEqual([]);
    }, 25_000);

    it("bounds stdout and discards output from a failed job", async () => {
      expect((await run("output-limit")).length).toBe(MAX_SANDBOX_OUTPUT_BYTES);
      await expect(run("overflow")).rejects.toEqual(failure);
      const rejected = run("failure");
      await expect(rejected).rejects.toMatchObject({
        name: failure.name,
        message: failure.message,
        stack: failure.stack,
      });
      await expect(rejected).rejects.not.toHaveProperty("cause");
    }, 65_000);

    it("fails closed when the script or a configured dependency is absent", async () => {
      const bytes = Buffer.from("echo\0fictional data");
      await expect(
        runSandboxedPython("inspect", bytes, {
          ...options,
          entryPath: options.entryPath + ".missing",
        }),
      ).rejects.toEqual(failure);
      await expect(
        runSandboxedPython("convert", bytes, {
          ...options,
          officeRoot: "/opt/opencharter-missing",
        }),
      ).rejects.toEqual(failure);
    }, 25_000);

    it("runs Poppler and converts a synthetic office fixture when LibreOffice is configured", async () => {
      const officeRoot =
        process.env.OPENCHARTER_CONVERTER_LIBREOFFICE || undefined;
      const bytes = Buffer.from(
        officeRoot === undefined ? "dependencies" : "dependencies\0office",
      );
      const output = await runSandboxedPython("convert", bytes, {
        ...options,
        officeRoot,
        timeoutMs: 45_000,
      });
      expect(output.toString()).toBe("dependencies ready\n");
    }, 50_000);
  },
);
