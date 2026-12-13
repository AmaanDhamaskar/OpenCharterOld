import { execFile } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { URL } from "node:url";

/* global AbortSignal, fetch */

const execFileAsync = promisify(execFile);
const cliEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !name.startsWith("SUPABASE_") && !name.startsWith("GOTRUE_"),
  ),
);
cliEnv.DO_NOT_TRACK = "1";
cliEnv.SUPABASE_TELEMETRY_DISABLED = "1";

// Keep command output in memory. Supabase can report keys, and gateway logs
// from a stack previously started outside this launcher can contain old links.
async function quiet(command, args, failure, env = process.env) {
  try {
    return await execFileAsync(command, args, {
      env,
      maxBuffer: 16 * 1024 ** 2,
    });
  } catch {
    throw new Error(failure);
  }
}

export function docker(args, failure) {
  return quiet("docker", args, failure);
}

export async function supabase(workdir, args, failure) {
  const { stdout } = await quiet(
    "pnpm",
    ["exec", "supabase", ...args, "--workdir", workdir, "--agent=no"],
    failure,
    cliEnv,
  );
  return stdout;
}

export async function requireLocalDocker() {
  const socket =
    (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST) ||
    (
      await docker(
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        "Could not read the Docker context.",
      )
    ).stdout.trim();
  if (!socket.startsWith("unix://"))
    throw new Error("Local Supabase requires a local Docker socket.");
  return socket;
}

async function assertProjectOwner(projectId, workdir) {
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

export async function startLocalSupabase(workdir, projectId, extraFlags = []) {
  await requireLocalDocker();
  await assertProjectOwner(projectId, workdir);
  await supabase(
    workdir,
    [
      "start",
      "--ignore-health-check",
      ...optionalServices.flatMap((name) => ["-x", name]),
      ...extraFlags,
    ],
    "Could not start local Supabase. Check Docker and the Supabase configuration.",
  );
  await assertProjectOwner(projectId, workdir);
}

export async function stopBrowserSupabase(workdir, projectId) {
  if (!/^opencharter-auth-[a-f0-9]{20}$/u.test(projectId))
    throw new Error(
      "Refused to stop a project outside the browser test runner.",
    );
  await assertProjectOwner(projectId, workdir);
  await supabase(
    workdir,
    ["stop", "--project-id", projectId, "--no-backup"],
    "Could not remove the disposable browser Supabase project.",
  );
}

export async function publishedPort(
  container,
  internalPort,
  loopbackOnly = false,
) {
  const { stdout } = await docker(
    ["port", container, `${internalPort}/tcp`],
    "Could not read a local Supabase port.",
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

export async function gatewayLogs(projectId, since) {
  const { stdout, stderr } = await docker(
    ["logs", "--since", since, `supabase_kong_${projectId}`],
    "Could not verify local gateway logging.",
  );
  return `${stdout}\n${stderr}`;
}

export async function secureLocalGateway(projectId, apiPort) {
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
  );
  await waitForHttp(
    localUrl(apiPort, "/auth/v1/health"),
    "Supabase Auth is unavailable through the local gateway.",
  );

  const since = new Date().toISOString();
  for (let attempt = 0; attempt < 10; attempt++) {
    const marker = `logging-probe-${randomUUID()}`;
    const probe = localUrl(apiPort, "/auth/v1/verify");
    probe.searchParams.set("token", marker);
    probe.searchParams.set("type", "magiclink");
    try {
      const response = await fetch(probe, {
        headers: { Connection: "close" },
        redirect: "manual",
        signal: AbortSignal.timeout(2_000),
      });
      await response.body?.cancel();
      if (response.status !== 303) break;
    } catch {
      break;
    }
    if (!(await gatewayLogs(projectId, since)).includes(marker)) return;
    // A worker from before the reload may still have handled the first probe.
    await setTimeout(250);
  }
  throw new Error(
    "The local gateway failed the verification URL logging check.",
  );
}

export async function requireEmailConfirmation(projectId) {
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
