import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import process from "node:process";

export const webPort = 3400;
export const workerPort = 3401;

export function authBrowserWorkerMode(source: NodeJS.ProcessEnv) {
  const withExtraction = source.OPENCHARTER_AUTH_BROWSER_EXTRACTION === "1";
  return {
    withExtraction,
    withVault: withExtraction || source.OPENCHARTER_AUTH_BROWSER_WORKER === "1",
  };
}

export function isolatedAuthEnvironment(
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const names = [
    "PATH",
    "HOME",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "CI",
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
    "XDG_CACHE_HOME",
    "PLAYWRIGHT_BROWSERS_PATH",
  ];
  return {
    ...Object.fromEntries(
      names.filter((name) => source[name]).map((name) => [name, source[name]]),
    ),
    DO_NOT_TRACK: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    SUPABASE_TELEMETRY_DISABLED: "1",
    TURBO_TELEMETRY_DISABLED: "1",
  };
}

export async function requireCleanWebConfig(webDir: string) {
  for (const file of [
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local",
  ]) {
    try {
      await lstat(join(webDir, file));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        continue;
    }
    throw new Error(
      "Use an apps/web checkout without Next.js dotenv files for authenticated browser tests.",
    );
  }
}

export async function assertCallbackTraceClean(webDir: string, marker: string) {
  const failure = "Could not verify authenticated callback trace safety.";
  for (const path of [".next/trace", ".next/trace-build", ".next/dev/trace"]) {
    const trace = createReadStream(join(webDir, path), { encoding: "utf8" });
    let tail = "";
    try {
      for await (const chunk of trace) {
        const sample = tail + chunk;
        if (sample.includes(marker)) throw new Error(failure);
        tail = sample.slice(-marker.length);
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        continue;
      throw new Error(failure, { cause: error });
    }
  }
}

export function readBrowserCredentials(
  status: string,
  api: string,
  authJwtSecret: string,
) {
  const failure =
    "Could not read credentials for the disposable Supabase gateway.";
  try {
    const values = JSON.parse(status);
    if (
      values?.API_URL !== api ||
      values.JWT_SECRET !== authJwtSecret ||
      typeof values.ANON_KEY !== "string" ||
      !/^[!-~]+$/u.test(values.ANON_KEY)
    ) {
      throw new Error();
    }
    const key = values.SERVICE_ROLE_KEY;
    if (
      typeof key !== "string" ||
      key.length > 8192 ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(key) ||
      key === values.ANON_KEY
    ) {
      throw new Error();
    }
    return { anonKey: values.ANON_KEY, serviceKey: key };
  } catch {
    throw new Error(failure);
  }
}

type ProjectSettings = {
  api: string;
  anonKey: string;
  smtpPort: number;
  serviceKey: string;
  withVault?: boolean;
  withAssistant?: boolean;
  officeRoot?: string;
  extractionCompanyId?: string;
};

export function serverEnvironments(
  env: NodeJS.ProcessEnv,
  {
    api,
    anonKey,
    smtpPort,
    serviceKey,
    withVault = false,
    withAssistant = false,
    officeRoot,
    extractionCompanyId,
  }: ProjectSettings,
) {
  const runtime = { ...env };
  delete runtime.DOCKER_HOST;
  delete runtime.DOCKER_CONTEXT;
  delete runtime.PLAYWRIGHT_BROWSERS_PATH;
  const web: NodeJS.ProcessEnv = {
    ...runtime,
    APP_URL: `http://127.0.0.1:${webPort}`,
    NEXT_PUBLIC_SUPABASE_URL: api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_FROM: "opencharter@example.test",
    VAULT_WORKER_ORIGIN: `http://127.0.0.1:${workerPort}`,
  };
  const worker: NodeJS.ProcessEnv = {
    ...runtime,
    WORKER_HEALTH_PORT: String(workerPort),
    WORKER_EQUITY_POSTING_ENABLED: "1",
    WORKER_EQUITY_SCENARIO_SAVE_ENABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };
  if (withVault) {
    const master = randomBytes(32);
    try {
      worker.APP_ENCRYPTION_KEY = master.toString("base64");
    } finally {
      master.fill(0);
    }
    if (extractionCompanyId)
      worker.WORKER_EXTRACTION_COMPANY_ID = extractionCompanyId;
    if (officeRoot) worker.OPENCHARTER_CONVERTER_LIBREOFFICE = officeRoot;
  }
  if (withAssistant) {
    const secret = randomBytes(32).toString("base64url");
    web.WORKER_SECRET = secret;
    worker.WORKER_SECRET = secret;
    worker.WORKER_AGENT_RUN_ENABLED = "1";
    worker.LLM_ENABLED = "0";
    worker.AGENT_VAULT_COMMIT_ONLY_GATEWAY = api;
    worker.AGENT_INVOCATION_COMMIT_ONLY_GATEWAY = api;
  }
  return { web, worker };
}

export async function reservePort(port: number) {
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", () =>
      reject(new Error(`Could not reserve browser port ${port} on loopback.`)),
    );
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

export function releasePort(server: Server) {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

// Only a fixed readiness marker can leave the captured server stream. Web and
// worker stderr (including any subprocess diagnostics) is always discarded.
type LaunchOptions = {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  marker?: string;
  relay?: boolean;
  capture?: boolean;
  stopGraceMs?: number;
};

export function launchBrowserProcess(args: string[], options: LaunchOptions) {
  return launchProcess(process.execPath, args, options);
}

export function launchProcess(
  command: string,
  args: string[],
  {
    env,
    cwd,
    marker,
    relay = false,
    capture = false,
    stopGraceMs = 5_000,
  }: LaunchOptions,
) {
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    stdio: [
      "ignore",
      marker || capture ? "pipe" : relay ? "inherit" : "ignore",
      capture ? "pipe" : relay ? "inherit" : "ignore",
    ],
  });
  child.on("error", () => {});
  const exit = new Promise<number | null>((resolve) =>
    child.once("close", resolve),
  );
  const ready = new Promise<boolean>((resolve) => {
    if (!marker) return resolve(false);
    let tail = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (`${tail}${chunk}`.includes(marker)) resolve(true);
      tail = `${tail}${chunk}`.slice(-marker.length);
    });
    void exit.then(() => resolve(false));
  });
  function signalGroup(signal: NodeJS.Signals) {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ESRCH"
      ))
        throw error;
    }
  }
  return {
    exit,
    ready,
    stdout: child.stdout,
    stderr: child.stderr,
    async stop(signal: NodeJS.Signals = "SIGTERM") {
      signalGroup(signal);
      const grace = AbortSignal.timeout(stopGraceMs);
      try {
        await waitForProcess(
          exit.then(() => true),
          grace,
          "",
        ).catch(() => {});
      } finally {
        // A process can exit before all members of its group have closed.
        signalGroup("SIGKILL");
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
      }
    },
  };
}

export async function waitForProcess(
  result: Promise<boolean>,
  signal: AbortSignal,
  failure: string,
) {
  let interrupted = () => {};
  const cancellation = new Promise<boolean>((resolve) => {
    interrupted = () => resolve(false);
    if (signal.aborted) interrupted();
    else signal.addEventListener("abort", interrupted, { once: true });
  });
  try {
    if (!(await Promise.race([cancellation, result])) || signal.aborted)
      throw new Error(failure);
  } finally {
    signal.removeEventListener("abort", interrupted);
  }
}
