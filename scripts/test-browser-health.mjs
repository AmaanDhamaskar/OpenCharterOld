import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import {
  launchBrowserProcess,
  releasePort,
  reservePort,
  waitForProcess,
  webPort,
  workerPort,
} from "./auth-browser-process.mts";

/* global AbortController, AbortSignal, fetch */

const host = "127.0.0.1";
const failure = "Could not run the health smoke servers.";

function serverEnvironments(webPort, workerPort) {
  const runtime = Object.fromEntries(
    ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"].flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  Object.assign(runtime, {
    DO_NOT_TRACK: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    SUPABASE_TELEMETRY_DISABLED: "1",
    TURBO_TELEMETRY_DISABLED: "1",
  });
  return {
    web: {
      ...runtime,
      APP_URL: `http://${host}:${webPort}`,
      PORT: String(webPort),
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      SMTP_HOST: "",
      SMTP_PORT: "",
      SMTP_FROM: "",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      NEXT_TRACE_SPAN_THRESHOLD_MS: "9007199254740991",
      NEXT_TRACE_UPLOAD_DISABLED: "1",
    },
    worker: { ...runtime, WORKER_HEALTH_PORT: String(workerPort) },
  };
}

async function stageWeb(source, target) {
  // Keep Next's project directory inside the workspace for dependency and TS
  // resolution. Stage only runtime files so Next's dotenv watcher sees none.
  for (const name of [
    "app",
    "lib",
    "next.config.ts",
    "package.json",
    "postcss.config.mjs",
    "proxy.ts",
    "tsconfig.json",
  ]) {
    await cp(join(source, name), join(target, name), {
      recursive: true,
      filter: (path) => !basename(path).startsWith(".env"),
    });
  }
  await symlink(join(source, "node_modules"), join(target, "node_modules"));
}

async function warmWeb(port, signal) {
  // The staged project starts cold on every run. Compile the navigation
  // routes during startup so the browser timeout measures navigation itself.
  for (const path of ["/", "/sign-in"]) {
    const response = await fetch(`http://${host}:${port}${path}`, {
      redirect: "manual",
      signal,
    });
    await response.body?.cancel();
    if (response.status >= 400) return false;
  }
  return true;
}

async function runHealthBrowser(root, { webPort, workerPort }, signal) {
  const reservations = [];
  const children = [];
  let target;
  try {
    for (const port of [webPort, workerPort]) {
      reservations.push(await reservePort(port));
    }
    signal.throwIfAborted();
    const stagingRoot = join(root, ".next");
    await mkdir(stagingRoot, { recursive: true });
    target = await mkdtemp(join(stagingRoot, "health-"));
    const source = join(root, "apps/web");
    await stageWeb(source, target);

    const next = createRequire(join(source, "package.json")).resolve(
      "next/dist/bin/next",
    );
    const env = serverEnvironments(webPort, workerPort);
    await releasePort(reservations[0]);
    signal.throwIfAborted();
    children.push(
      launchBrowserProcess(
        [next, "dev", "--hostname", host, "--port", String(webPort)],
        { cwd: target, env: env.web, marker: "Ready in ", stopGraceMs: 750 },
      ),
    );
    await releasePort(reservations[1]);
    signal.throwIfAborted();
    // Invoke Node directly. The ordinary worker start command loads root dotenv.
    children.push(
      launchBrowserProcess([join(root, "apps/worker/src/index.ts")], {
        cwd: root,
        env: env.worker,
        marker: `Worker health server listening at http://${host}:${workerPort}/health`,
        stopGraceMs: 750,
      }),
    );

    const startup = new AbortController();
    const startupSignal = AbortSignal.any([
      signal,
      startup.signal,
      AbortSignal.timeout(150_000),
    ]);
    const exited = Promise.race(children.map(({ exit }) => exit)).then(
      () => false,
    );
    const ready = Promise.all(children.map(({ ready }) => ready)).then(
      (results) => results.every(Boolean) && warmWeb(webPort, startupSignal),
    );
    try {
      await waitForProcess(
        Promise.race([ready, exited]),
        startupSignal,
        failure,
      );
    } finally {
      startup.abort();
    }
    process.stdout.write("Health smoke servers ready\n");
    await waitForProcess(exited, signal, failure);
  } finally {
    try {
      await Promise.all(children.map((child) => child.stop()));
    } finally {
      await Promise.all(
        reservations.filter((server) => server.listening).map(releasePort),
      );
      if (target) await rm(target, { force: true, recursive: true });
    }
  }
}

export async function superviseHealthBrowser(root, ports) {
  const cancellation = new AbortController();
  const interrupt = () => cancellation.abort();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, interrupt);
  }
  // Playwright keeps stdin open for the webServer command. A runner that
  // disappears before its teardown closes that pipe and triggers cleanup.
  process.stdin.on("end", interrupt).on("error", interrupt).resume();
  process.stdout.on("error", interrupt);
  process.stderr.on("error", interrupt);
  try {
    await runHealthBrowser(root, ports, cancellation.signal);
  } catch (error) {
    if (!cancellation.signal.aborted) {
      const message = [ports.webPort, ports.workerPort]
        .map((port) => `Could not reserve browser port ${port} on loopback.`)
        .find((message) => error?.message === message);
      process.stderr.write(`${message ?? failure}\n`);
      process.exitCode = 1;
    }
  } finally {
    process.stdin.destroy();
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  await superviseHealthBrowser(root, { webPort, workerPort });
}
