import { spawn, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, test } from "vitest";
import config from "../playwright.config";
import { releasePort, reservePort } from "./auth-browser-process.mjs";

const blocked = {
  APP_ENCRYPTION_KEY: "synthetic-master-key",
  WORKER_EXTRACTION_COMPANY_ID: "a1000000-0000-4000-8000-000000000001",
  OPENAI_API_KEY: "synthetic-model-key",
  VAULT_WORKER_ORIGIN: "https://worker.example.test",
  NEXT_PUBLIC_UNKNOWN_SETTING: "synthetic-public-setting",
  NODE_OPTIONS: "--no-warnings",
  HTTP_PROXY: "https://proxy.example.test",
  UNKNOWN_DEPLOYMENT_SETTING: "synthetic-deployment-setting",
};
const emptied = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_FROM",
  "SMTP_USER",
  "SMTP_PASSWORD",
];
const telemetry = {
  DO_NOT_TRACK: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  SUPABASE_TELEMETRY_DISABLED: "1",
  TURBO_TELEMETRY_DISABLED: "1",
};
const readyMessage = "Health smoke servers ready\n";
const deployment = {
  ...blocked,
  ...Object.fromEntries(
    [...emptied, ...Object.keys(telemetry), "WORKER_HEALTH_PORT"].map(
      (name) => [name, "synthetic-caller-value"],
    ),
  ),
  APP_URL: "https://app.example.test",
  PORT: "1234",
};
const launcher = pathToFileURL(resolve("scripts/test-browser-health.mjs"));
const workdirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    workdirs
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true })),
  );
});

async function workdir() {
  const path = await mkdtemp(join(tmpdir(), "opencharter-health-test-"));
  workdirs.push(path);
  return path;
}

function runtime(cwd: string) {
  return {
    PATH: [cwd, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    HOME: cwd,
    TMPDIR: cwd,
    LANG: "C",
    LC_ALL: "C",
  };
}

async function listen(response = "stale") {
  const server = createServer((socket) => socket.end(response));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, port: (server.address() as AddressInfo).port };
}

async function openPorts() {
  const web = await reservePort(0);
  const worker = await reservePort(0);
  const ports = {
    webPort: (web.address() as AddressInfo).port,
    workerPort: (worker.address() as AddressInfo).port,
  };
  await Promise.all([releasePort(web), releasePort(worker)]);
  return ports;
}

type Ports = Awaited<ReturnType<typeof openPorts>>;

async function fixture({ webPort, workerPort }: Ports, workerFails = false) {
  const root = await workdir();
  const web = join(root, "apps/web");
  const next = join(web, "node_modules/next/dist/bin");
  const worker = join(root, "apps/worker/src");
  await Promise.all(
    [join(web, "app"), join(web, "lib"), next, worker].map((path) =>
      mkdir(path, { recursive: true }),
    ),
  );
  const dotenv = [
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
  ];
  const fileValue = "OPENAI_API_KEY=synthetic-file-model-key\n";
  await Promise.all([
    writeFile(join(root, ".env.local"), fileValue),
    writeFile(join(web, "lib/.env.local"), fileValue),
    ...dotenv.map((name) => writeFile(join(web, name), fileValue)),
    ...[
      "next.config.ts",
      "postcss.config.mjs",
      "proxy.ts",
      "tsconfig.json",
    ].map((name) => writeFile(join(web, name), "")),
    writeFile(join(web, "package.json"), "{}"),
  ]);

  const base = { ...runtime(root), ...telemetry };
  const probe = (env: NodeJS.ProcessEnv) => `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const net = require('node:net');
    assert.deepEqual({ ...process.env }, ${JSON.stringify(env)});
    assert.deepEqual(process.execArgv, []);
    process.stderr.write('synthetic child output https://app.example.test/private\\n');
  `;
  await writeFile(
    join(next, "next"),
    probe({
      ...base,
      APP_URL: `http://127.0.0.1:${webPort}`,
      PORT: String(webPort),
      ...Object.fromEntries(emptied.map((name) => [name, ""])),
      NEXT_TRACE_SPAN_THRESHOLD_MS: "9007199254740991",
      NEXT_TRACE_UPLOAD_DISABLED: "1",
    }) +
      `
      assert.deepEqual(process.argv.slice(2), ['dev', '--hostname', '127.0.0.1', '--port', '${webPort}']);
      assert.equal(fs.existsSync('app'), true);
      for (const path of ${JSON.stringify([...dotenv, "lib/.env.local"])}) {
        assert.equal(fs.existsSync(path), false);
      }
      // Model Next's dev child, including a descendant that ignores shutdown.
      require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(`
        process.on('SIGTERM', () => {});
        process.on('SIGINT', () => {});
        require('node:http').createServer((request, response) => {
          require('node:fs').appendFileSync(${JSON.stringify(join(root, "route-probe.txt"))}, request.url + '\\n');
          response.end();
        }).listen(
          ${webPort}, '127.0.0.1', () => console.log('Ready in 1ms'),
        );
      `)}], { stdio: 'inherit' });
      `,
  );
  await writeFile(
    join(worker, "index.ts"),
    probe({ ...base, WORKER_HEALTH_PORT: String(workerPort) }) +
      (workerFails
        ? `
        function failAfterWebBinds() {
          const attempt = net.connect(${webPort}, '127.0.0.1');
          attempt.once('connect', () => {
            fs.writeFileSync(${JSON.stringify(join(root, "worker-observed-web.txt"))}, 'listening');
            process.exit(1);
          });
          attempt.once('error', () => setTimeout(failAfterWebBinds, 20));
        }
        failAfterWebBinds();
        `
        : `
        net.createServer((socket) => socket.destroy()).listen(
          ${workerPort}, '127.0.0.1', () => console.log(
            'Worker health server listening at http://127.0.0.1:${workerPort}/health',
          ),
        );
        `),
  );
  return root;
}

function launch(root: string, ports: Ports) {
  const script = `
    import { superviseHealthBrowser } from ${JSON.stringify(launcher.href)};
    await superviseHealthBrowser(${JSON.stringify(root)}, ${JSON.stringify(ports)});
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...runtime(root), ...deployment },
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 20_000,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data) => (stdout += data));
  child.stderr.setEncoding("utf8").on("data", (data) => (stderr += data));
  const result = new Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
  return {
    result,
    async ready() {
      await Promise.race([
        expect.poll(() => stdout, { timeout: 15_000 }).toBe(readyMessage),
        result.then(({ code, stderr }) => {
          throw new Error(
            `Smoke launcher exited before readiness (${code}). ${stderr}`,
          );
        }),
      ]);
    },
    stop(reason: "SIGINT" | "SIGTERM" | "parent disconnect") {
      if (reason === "parent disconnect") child.stdin.end();
      else child.kill(reason);
      return result;
    },
  };
}

async function expectReleased(ports: Ports) {
  for (const port of [ports.webPort, ports.workerPort]) {
    await expect
      .poll(async () => {
        try {
          await releasePort(await reservePort(port));
          return true;
        } catch {
          return false;
        }
      })
      .toBe(true);
  }
}

test("Playwright clears the launcher's environment before invoking Node", async () => {
  const server = config.webServer;
  if (!server || Array.isArray(server))
    throw new Error("Missing health launcher.");
  const cwd = await workdir();
  await writeFile(
    join(cwd, "node"),
    `#!/bin/sh\nexec '${process.execPath}' -p 'JSON.stringify({ env: process.env, args: process.argv.slice(1) })' -- "$@"\n`,
    { mode: 0o700 },
  );
  const result = spawnSync(server.command, {
    cwd,
    shell: true,
    env: { ...runtime(cwd), ...deployment, ...server.env },
    encoding: "utf8",
    timeout: 5_000,
  });
  expect(result.status).toBe(0);
  const { PWD, ...env } = JSON.parse(result.stdout).env;
  expect(PWD === undefined || PWD === cwd).toBe(true);
  expect(env).toEqual({ ...runtime(cwd), ...telemetry });
  expect(JSON.parse(result.stdout).args).toEqual([
    "scripts/test-browser-health.mjs",
  ]);
  expect(server.wait?.stdout?.test(readyMessage)).toBe(true);
  expect(server.url).toBeUndefined();
  expect(server.port).toBeUndefined();
});

test.each(["SIGTERM", "SIGINT", "parent disconnect"] as const)(
  "%s releases isolated listeners and descendants while preserving an unrelated listener",
  async (signal) => {
    const unrelated = await listen();
    try {
      const ports = await openPorts();
      const root = await fixture(ports);
      const run = launch(root, ports);
      try {
        await run.ready();
        expect(await readFile(join(root, "route-probe.txt"), "utf8")).toBe(
          "/\n/sign-in\n",
        );
        await expect(reservePort(ports.webPort)).rejects.toThrow();
        await expect(reservePort(ports.workerPort)).rejects.toThrow();
      } finally {
        await run.stop(signal);
      }
      expect(await run.result).toEqual({
        code: 0,
        stdout: readyMessage,
        stderr: "",
      });
      await expectReleased(ports);
      await expect(reservePort(unrelated.port)).rejects.toThrow();
      expect(await readdir(join(root, ".next"))).toEqual([]);
    } finally {
      await releasePort(unrelated.server);
    }
  },
  25_000,
);

test.each(["webPort", "workerPort"] as const)(
  "rejects an occupied %s without taking ownership of the listener",
  async (occupiedPort) => {
    const stale = await listen("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
    try {
      const ports = await openPorts();
      ports[occupiedPort] = stale.port;
      const root = await fixture(ports);
      const run = launch(root, ports);
      try {
        expect(await run.result).toEqual({
          code: 1,
          stdout: "",
          stderr: `Could not reserve browser port ${stale.port} on loopback.\n`,
        });
        await expect(reservePort(stale.port)).rejects.toThrow();
        const other =
          ports[occupiedPort === "webPort" ? "workerPort" : "webPort"];
        await releasePort(await reservePort(other));
        await expect(readdir(join(root, ".next"))).rejects.toThrow();
      } finally {
        await run.stop("SIGTERM");
      }
    } finally {
      await releasePort(stale.server);
    }
  },
  25_000,
);

test("worker startup failure releases an already bound web descendant and discards its output", async () => {
  const ports = await openPorts();
  const root = await fixture(ports, true);
  const run = launch(root, ports);
  try {
    expect(await run.result).toEqual({
      code: 1,
      stdout: "",
      stderr: "Could not run the health smoke servers.\n",
    });
    expect(await readFile(join(root, "worker-observed-web.txt"), "utf8")).toBe(
      "listening",
    );
    await expectReleased(ports);
    expect(await readdir(join(root, ".next"))).toEqual([]);
  } finally {
    await run.stop("SIGTERM");
  }
}, 25_000);
