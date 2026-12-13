import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { URL } from "node:url";
import { promisify } from "node:util";
import { launchProcess, waitForProcess } from "./auth-browser-process.mts";

/* global AbortController, AbortSignal, fetch */

const execFileAsync = promisify(execFile);
const maxBuffer = 16 * 1024 ** 2;
const cliEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !name.startsWith("SUPABASE_") && !name.startsWith("GOTRUE_"),
  ),
);
cliEnv.DO_NOT_TRACK = "1";
cliEnv.SUPABASE_TELEMETRY_DISABLED = "1";

// Keep command output in memory. Supabase can report keys, and gateway logs
// from a stack previously started outside this launcher can contain old links.
async function quiet(command, args, failure, env, options) {
  try {
    // The normal local database launcher keeps the terminal's process group.
    if (!options) return await execFileAsync(command, args, { env, maxBuffer });
    const { signal, timeout = 30_000 } = options;
    const limit = new AbortController();
    const deadline = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(timeout),
      limit.signal,
    ]);
    deadline.throwIfAborted();
    const child = launchProcess(command, args, {
      env,
      capture: true,
      stopGraceMs: 1_000,
    });
    try {
      function collect(stream) {
        const chunks = [];
        let size = 0;
        stream.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBuffer) limit.abort();
          else chunks.push(chunk);
        });
        return chunks;
      }
      const stdout = collect(child.stdout);
      const stderr = collect(child.stderr);
      await waitForProcess(
        child.exit.then((code) => code === 0),
        deadline,
        failure,
      );
      return {
        stdout: Buffer.concat(stdout).toString(),
        stderr: Buffer.concat(stderr).toString(),
      };
    } finally {
      await child.stop();
    }
  } catch {
    throw new Error(failure);
  }
}

export function docker(args, failure, options) {
  return quiet("docker", args, failure, process.env, options);
}

export async function supabase(workdir, args, failure, options) {
  const { stdout } = await quiet(
    "pnpm",
    ["exec", "supabase", ...args, "--workdir", workdir, "--agent=no"],
    failure,
    cliEnv,
    options,
  );
  return stdout;
}

export async function requireLocalDocker(options) {
  const socket =
    (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST) ||
    (
      await docker(
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        "Could not read the Docker context.",
        options,
      )
    ).stdout.trim();
  if (!socket.startsWith("unix://"))
    throw new Error("Local Supabase requires a local Docker socket.");
  return socket;
}

async function assertProjectOwner(projectId, workdir, options) {
  const { stdout } = await docker(
    [
      "ps",
      "--all",
      "--filter",
      `label=com.supabase.cli.project=${projectId}`,
      "--format",
      '{{.Label "com.supabase.cli.workdir"}}',
    ],
    "Could not inspect local Supabase containers.",
    options,
  );
  if (
    stdout.trim() &&
    stdout
      .trimEnd()
      .split("\n")
      .some((dir) => dir !== workdir)
  )
    throw new Error("The local Supabase project belongs to another checkout.");
}

const optionalServices = [
  "realtime",
  "storage-api",
  "imgproxy",
  "postgres-meta",
  "studio",
  "edge-runtime",
  "logflare",
  "vector",
  "supavisor",
];

export async function startLocalSupabase(
  workdir,
  projectId,
  extraFlags = [],
  options,
) {
  await requireLocalDocker(options);
  await assertProjectOwner(projectId, workdir, options);
  await supabase(
    workdir,
    [
      "start",
      "--ignore-health-check",
      ...optionalServices.flatMap((name) => ["-x", name]),
      ...extraFlags,
    ],
    "Could not start local Supabase. Check Docker and the Supabase configuration.",
    options && { timeout: 360_000, ...options },
  );
  await assertProjectOwner(projectId, workdir, options);
}

async function stopBrowserSupabase(workdir, projectId) {
  const timeout = 120_000;
  const signal = AbortSignal.timeout(timeout);
  await assertProjectOwner(projectId, workdir, { signal });
  await supabase(
    workdir,
    ["stop", "--project-id", projectId, "--no-backup"],
    "Could not remove the disposable browser Supabase project.",
    { signal, timeout },
  );
}

const browserNetworkOwner = "org.opencharter.auth-browser-workdir";

async function removeBrowserNetwork(workdir, projectId) {
  const failure = "Could not remove the disposable browser network.";
  const options = { signal: AbortSignal.timeout(30_000) };
  // Network creation can succeed in Docker before the client returns an ID.
  const { stdout } = await docker(
    [
      "network",
      "ls",
      "--no-trunc",
      "--filter",
      `label=${browserNetworkOwner}=${workdir}`,
      "--filter",
      `name=^${projectId}$`,
      "--format",
      "{{.ID}}",
    ],
    failure,
    options,
  );
  const id = stdout.trim();
  if (!id) return;
  if (!/^[a-f0-9]{64}$/u.test(id)) throw new Error(failure);
  await docker(["network", "rm", id], failure, options);
}

export async function withBrowserSupabase(
  workdir,
  projectId,
  signal,
  useProject,
) {
  if (!/^opencharter-auth-[a-f0-9]{20}$/u.test(projectId))
    throw new Error(
      "Refused to provision a project outside the browser test runner.",
    );
  signal.throwIfAborted();
  let startRequested = false;
  try {
    const { stdout } = await docker(
      [
        "network",
        "create",
        "--driver=bridge",
        "--opt=com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
        `--label=${browserNetworkOwner}=${workdir}`,
        projectId,
      ],
      "Could not create the disposable browser network.",
      { signal },
    );
    const networkId = stdout.trim();
    if (!/^[a-f0-9]{64}$/u.test(networkId))
      throw new Error("Could not identify the disposable browser network.");
    signal.throwIfAborted();
    startRequested = true;
    await startLocalSupabase(workdir, projectId, ["--network-id", networkId], {
      signal,
    });
    return await useProject();
  } finally {
    // Cleanup must still run when the setup signal has already been aborted.
    if (startRequested)
      await stopBrowserSupabase(workdir, projectId).catch(reportFailure);
    await removeBrowserNetwork(workdir, projectId).catch(reportFailure);
  }
}

export async function publishedPort(
  container,
  internalPort,
  loopbackOnly = false,
  options,
) {
  const { stdout } = await docker(
    ["port", container, `${internalPort}/tcp`],
    "Could not read a local Supabase port.",
    options,
  );
  const entry = loopbackOnly
    ? stdout.trim().match(/^127\.0\.0\.1:([0-9]+)$/u)
    : stdout.match(/^(?:0\.0\.0\.0|127\.0\.0\.1):([0-9]+)$/mu);
  if (!entry) throw new Error("A local Supabase port is unavailable.");
  return Number(entry[1]);
}

export function localUrl(port, pathname = "/") {
  return new URL(pathname, `http://127.0.0.1:${port}`);
}

export async function waitForHttp(url, failure, init) {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (init?.signal?.aborted) break;
    try {
      const timeout = AbortSignal.timeout(2_000);
      const response = await fetch(url, {
        ...init,
        redirect: "manual",
        signal: init?.signal
          ? AbortSignal.any([init.signal, timeout])
          : timeout,
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // Retest readiness. The default Docker Auth probe can use a host proxy.
    }
    await setTimeout(250, undefined, { signal: init?.signal }).catch(() => {});
  }
  throw new Error(failure);
}

export async function gatewayLogs(projectId, since, options) {
  const { stdout, stderr } = await docker(
    ["logs", "--since", since, `supabase_kong_${projectId}`],
    "Could not verify local gateway logging.",
    options,
  );
  return `${stdout}\n${stderr}`;
}

export async function secureLocalGateway(projectId, apiPort, options) {
  // CLI 3.5.0 has no project setting for these directives. Update Kong's
  // generated Nginx files and reload Nginx without regenerating them.
  await docker(
    [
      "exec",
      `supabase_kong_${projectId}`,
      "sh",
      "-ec",
      String.raw`sed -i -E 's/^([[:space:]]*)access_log[[:space:]]+[^;]+;/\1access_log off;/; s/^([[:space:]]*)error_log[[:space:]]+[^;]+;/\1error_log \/dev\/null;/' /usr/local/kong/nginx*.conf
nginx -t -p /usr/local/kong -c nginx.conf
nginx -s reload -p /usr/local/kong -c nginx.conf`,
    ],
    "Could not disable local gateway request logging.",
    options,
  );
  await waitForHttp(
    localUrl(apiPort, "/auth/v1/health"),
    "Supabase Auth is unavailable through the local gateway.",
    { signal: options?.signal },
  );

  const deadline = AbortSignal.timeout(30_000);
  const signal = options?.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  const since = new Date().toISOString();
  const interrupted = "The local gateway verification check was interrupted.";
  let failure = interrupted;
  for (let attempt = 0; attempt < 10 && !signal.aborted; attempt++) {
    if (attempt > 0) {
      await setTimeout(250, undefined, { signal }).catch(() => {});
      if (signal.aborted) break;
    }
    const marker = `logging-probe-${randomUUID()}`;
    const probe = localUrl(apiPort, "/auth/v1/verify");
    probe.searchParams.set("token", marker);
    probe.searchParams.set("type", "magiclink");
    let status;
    try {
      const response = await fetch(probe, {
        headers: { Connection: "close" },
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
      });
      await response.body?.cancel();
      status = response.status;
    } catch {
      failure = "Could not connect for the local gateway verification check.";
      continue;
    }
    if (status !== 303) {
      failure =
        "The local gateway verification check received an unexpected response status.";
      continue;
    }
    // Give Docker time to collect the request log before checking for the marker.
    await setTimeout(250, undefined, { signal }).catch(() => {});
    if (signal.aborted) throw new Error(interrupted);
    const logs = await gatewayLogs(projectId, since, { ...options, signal });
    if (signal.aborted) throw new Error(interrupted);
    if (!logs.includes(marker)) return;
    // A worker from before the reload may still have handled this probe.
    failure = "The local gateway verification check found a logged probe.";
  }
  throw new Error(failure);
}

export async function requireEmailConfirmation(projectId, options) {
  const failure = "Could not verify the running Supabase Auth settings.";
  // Query GoTrue on its container loopback without sending an API key.
  const { stdout } = await docker(
    [
      "exec",
      `supabase_auth_${projectId}`,
      "wget",
      "-qO-",
      "-T",
      "2",
      "-Y",
      "off",
      "http://127.0.0.1:9999/settings",
    ],
    failure,
    options,
  );
  let settings;
  try {
    settings = JSON.parse(stdout);
  } catch {
    throw new Error(failure);
  }
  if (
    settings?.external?.email !== true ||
    settings?.mailer_autoconfirm !== false
  ) {
    throw new Error(
      "Supabase Auth must require email confirmation. See docs/DATABASE.md for local project instructions.",
    );
  }
}

export function reportFailure(error) {
  console.error(error.message);
  process.exitCode = 1;
}
