import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  releasePort,
  reservePort,
  waitForProcess,
} from "./auth-browser-process.mjs";

const moduleUrl = new URL("./local-supabase.mjs", import.meta.url).href;
const project = "opencharter-auth-0123456789abcdef0123";
const network = "f".repeat(64);
const authJwtSecret = "fictional disposable signing secret";
const stalledListener = `
  const { createServer } = require('node:net');
  const { writeFileSync, renameSync } = require('node:fs');
  const path = process.argv[1];
  process.on('SIGTERM', () => {});
  const server = createServer().listen(0, '127.0.0.1', () => {
    writeFileSync(path + '.tmp', String(server.address().port));
    renameSync(path + '.tmp', path);
  });
`;

const fixture = String.raw`#!/usr/bin/env node
const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const [command, action, ...args] = process.argv.slice(2);
const { TMPDIR, SCENARIO } = process.env;
const project = '${project}';
const network = '${network}';
const owner = 'org.opencharter.auth-browser-workdir=' + TMPDIR;
const record = (event) => appendFileSync(join(TMPDIR, 'events'), event + '\n');

function stall(phase) {
  process.on('SIGTERM', () => {});
  appendFileSync(join(TMPDIR, 'groups'), process.pid + '\n');
  spawn(process.execPath, ['--eval', ${JSON.stringify(stalledListener)}, join(TMPDIR, phase)], {
    stdio: 'ignore',
  });
  console.error('synthetic diagnostic');
  setInterval(() => {}, 60_000);
}

if (basename(process.argv[1]) === 'docker' && !process.env.SUPABASE_AUTH_JWT_SECRET) {
  if (command === 'network' && action === 'create' &&
      args.includes('--label=' + owner) && args.at(-1) === project) {
    record('create network');
    if (SCENARIO === 'network') stall('network');
    else console.log(network);
  } else if (command === 'network' && action === 'ls' &&
      args.includes('label=' + owner) && args.includes('name=^' + project + '$')) {
    record('find owned network');
    console.log(network);
  } else if (command === 'network' && action === 'rm' && args[0] === network) {
    record('remove owned network');
  } else if (command === 'ps') {
    console.log(TMPDIR);
  } else if (command === 'deadline') {
    stall('deadline');
  } else {
    process.exitCode = 9;
  }
} else if (command === 'exec' && action === 'supabase' && args.includes(TMPDIR) &&
    process.env.SUPABASE_AUTH_JWT_SECRET === '${authJwtSecret}' &&
    !args.includes('${authJwtSecret}')) {
  if (args[0] === 'start' && args.includes(network)) {
    record('start stack');
    stall('start');
  } else if (args[0] === 'stop' && args.includes(project) && args.includes('--no-backup')) {
    record('stop stack');
    if (SCENARIO === 'stop') stall('stop');
  } else {
    process.exitCode = 9;
  }
} else {
  process.exitCode = 9;
}
`;

async function fakeTools(
  scenario: string,
  check: (path: string, env: NodeJS.ProcessEnv) => Promise<void>,
) {
  const path = await mkdtemp(join(tmpdir(), "opencharter-provision-test-"));
  try {
    await Promise.all([
      writeFile(join(path, "docker"), fixture, { mode: 0o700 }),
      writeFile(join(path, "pnpm"), fixture, { mode: 0o700 }),
      symlink(process.execPath, join(path, "node")),
    ]);
    await check(path, {
      PATH: path,
      TMPDIR: path,
      SCENARIO: scenario,
      DOCKER_HOST: "unix:///fictional/docker.sock",
    });
  } finally {
    const groups = await readFile(join(path, "groups"), "utf8").catch(() => "");
    for (const pid of groups.trim().split("\n").filter(Boolean)) {
      try {
        process.kill(-Number(pid), "SIGKILL");
      } catch {
        // The runner normally already stopped the fixture process group.
      }
    }
    await rm(path, { force: true, recursive: true });
  }
}

it.each(["network", "start", "stop"])(
  "cancels provisioning and attempts owned cleanup independently (%s)",
  async (scenario) => {
    await fakeTools(scenario, async (path, env) => {
      const runner = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `
          import { withBrowserSupabase } from ${JSON.stringify(moduleUrl)};
          const original = AbortSignal.timeout;
          AbortSignal.timeout = (duration) => original(duration === 120_000 ? 2_000 : duration);
          const cancellation = new AbortController();
          process.once('SIGTERM', () => cancellation.abort());
          try {
            await withBrowserSupabase(
              process.env.TMPDIR,
              '${project}',
              { signal: cancellation.signal, authJwtSecret: '${authJwtSecret}' },
              () => { throw new Error('Setup unexpectedly completed'); },
            );
          } catch {
            process.exitCode = cancellation.signal.aborted ? 1 : 2;
          }
        `,
        ],
        { env, stdio: ["ignore", "ignore", "pipe"] },
      );
      let stderr = "";
      runner.stderr.setEncoding("utf8").on("data", (text: string) => {
        stderr += text;
      });
      const finished = once(runner, "close");
      try {
        const pending = scenario === "network" ? "network" : "start";
        const port = await vi.waitFor(
          async () => Number(await readFile(join(path, pending), "utf8")),
          { timeout: 5_000 },
        );
        runner.kill("SIGTERM");
        await waitForProcess(
          finished.then(([code]) => code === 1),
          AbortSignal.timeout(8_000),
          "The interrupted fixture runner did not exit.",
        );
        await releasePort(await reservePort(port));
        if (scenario === "stop") {
          const cleanupPort = Number(
            await readFile(join(path, "stop"), "utf8"),
          );
          await releasePort(await reservePort(cleanupPort));
        }
        expect(await readFile(join(path, "events"), "utf8")).toBe(
          [
            "create network",
            ...(scenario === "network" ? [] : ["start stack", "stop stack"]),
            "find owned network",
            "remove owned network",
            "",
          ].join("\n"),
        );
        expect(stderr).toBe(
          scenario === "stop"
            ? "Could not remove the disposable browser Supabase project.\n"
            : "",
        );
      } finally {
        runner.kill("SIGTERM");
      }
    });
  },
  15_000,
);

it("times out a stalled Docker command and keeps its diagnostics private", async () => {
  await fakeTools("deadline", async (path, env) => {
    const runner = spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
        import { docker } from ${JSON.stringify(moduleUrl)};
        try {
            await docker(['deadline'], 'Fictional bounded command error.', { timeout: 1_500 });
        } catch (error) {
          console.error(error.message);
          process.exitCode = 1;
        }
      `,
      ],
      { env, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    runner.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    try {
      await waitForProcess(
        once(runner, "close").then(([code]) => code === 1),
        AbortSignal.timeout(5_000),
        "The fixture command did not time out.",
      );
      expect(stderr).toBe("Fictional bounded command error.\n");
      const port = Number(await readFile(join(path, "deadline"), "utf8"));
      await releasePort(await reservePort(port));
    } finally {
      runner.kill("SIGTERM");
    }
  });
}, 6_000);
