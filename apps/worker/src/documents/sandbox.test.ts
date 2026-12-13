import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_SANDBOX_INPUT_BYTES,
  MAX_SANDBOX_OUTPUT_BYTES,
  runSandboxedPython,
  type SandboxMode,
} from "./sandbox-process.ts";
import { DocumentSandboxError, runDocumentSandbox } from "./sandbox.ts";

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

async function fixtureProcessId(marker: string): Promise<string | undefined> {
  // Check recent PIDs first on hosts with many old processes.
  for (const pid of (await readdir("/proc")).reverse()) {
    if (!/^\d+$/.test(pid)) continue;
    const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(
      () => "",
    );
    if (cmdline.split("\0").includes(marker)) return pid;
  }
}

describe("document sandbox entry", () => {
  it("rejects inputs over 8 MiB even with a shadowed byteLength", async () => {
    const input = new Uint8Array(MAX_SANDBOX_INPUT_BYTES + 1);
    Object.defineProperty(input, "byteLength", { value: 0 });
    await expect(runDocumentSandbox("inspect", input)).rejects.toEqual(failure);
  });

  it("rejects unsupported modes and non-byte input", async () => {
    await expect(
      runDocumentSandbox("parse" as SandboxMode, Buffer.alloc(0)),
    ).rejects.toEqual(failure);
    await expect(
      runDocumentSandbox(
        "convert",
        new Uint16Array(2) as unknown as Uint8Array,
      ),
    ).rejects.toEqual(failure);
  });
});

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

    it("terminates a timed out job and a descendant in a separate session", async () => {
      const marker = `opencharter-sandbox-${randomUUID()}`;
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
          .poll(async () => (descendant = await fixtureProcessId(marker)), {
            timeout: 9500,
          })
          .toBeDefined(),
      ]);
      await expect
        .poll(() =>
          readFile(`/proc/${descendant}/cmdline`, "utf8").catch(() => ""),
        )
        .not.toContain(marker);
    }, 15_000);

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
        runSandboxedPython("inspect", bytes, {
          ...options,
          officeRoot: "/opt/opencharter-missing",
        }),
      ).rejects.toEqual(failure);
    }, 25_000);

    it("runs Poppler and converts a synthetic office fixture when LibreOffice is configured", async () => {
      const officeRoot = process.env.OPENCHARTER_CONVERTER_LIBREOFFICE;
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
