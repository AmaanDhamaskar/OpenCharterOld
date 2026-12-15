import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import { get } from "node:http";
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
  // Only the disposable browser project supplies an explicit JWT secret.
  const env = options?.authJwtSecret
    ? { ...cliEnv, SUPABASE_AUTH_JWT_SECRET: options.authJwtSecret }
    : cliEnv;
  const { stdout } = await quiet(
    "pnpm",
    ["exec", "supabase", ...args, "--workdir", workdir, "--agent=no"],
    failure,
    env,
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

async function stopBrowserSupabase(workdir, projectId, authJwtSecret) {
  const timeout = 120_000;
  const signal = AbortSignal.timeout(timeout);
  await assertProjectOwner(projectId, workdir, { signal });
  await supabase(
    workdir,
    ["stop", "--project-id", projectId, "--no-backup"],
    "Could not remove the disposable browser Supabase project.",
    { signal, timeout, authJwtSecret },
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
  { signal, authJwtSecret },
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
      authJwtSecret,
    });
    return await useProject();
  } finally {
    // Cleanup must still run when the setup signal has already been aborted.
    if (startRequested)
      await stopBrowserSupabase(workdir, projectId, authJwtSecret).catch(
        reportFailure,
      );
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

function readGatewayLogs(projectId, since, options) {
  return docker(
    ["logs", "--since", since, `supabase_kong_${projectId}`],
    "Could not verify local gateway logging.",
    options,
  );
}

export async function gatewayLogs(projectId, since, options) {
  const { stdout, stderr } = await readGatewayLogs(projectId, since, options);
  return `${stdout}\n${stderr}`;
}

const gatewayProbeAttempts = 10;
const workerWitness = "opencharter-gateway-worker";
const probeWitness = "opencharter-gateway-log-check";
const reloadFailure = "Could not disable local gateway request logging.";
const turnoverFailure = "Could not confirm that the local gateway reloaded.";
const logVisibilityFailure = "Could not confirm local gateway log collection.";

// Kong 2.8.1 includes nginx-kong.conf in the HTTP context. Give each
// initialized worker a generation witness and allow only preflight requests
// to write an unbuffered completion record to each Docker log stream.
const reloadGateway = String.raw`cd /usr/local/kong
master=$(cat pids/nginx.pid)
case "$master" in ''|0|*[!0-9]*) exit 1 ;; esac
# Nginx redirects fd 2 when the main error log moves to /dev/null. On
# subsequent reloads, reopen the pipe held by the existing completion log.
stderr_pipe=$(readlink "/proc/$master/fd/2")
if [ "$stderr_pipe" = /dev/null ]; then
  stderr_pipe=$(sed -n '1s/^# Docker stderr: //p' opencharter-log-check.conf)
fi
case "$stderr_pipe" in 'pipe:['*']') ;; *) exit 1 ;; esac
stderr_log=
for fd in /proc/"$master"/fd/*; do
  if [ "$(readlink "$fd" 2>/dev/null)" = "$stderr_pipe" ]; then
    stderr_log=$fd
    break
  fi
done
[ -n "$stderr_log" ]
printf '# Docker stderr: %s\n%s\n' "$stderr_pipe" "$2" > opencharter-log-check.conf
sed -i -E 's/^([[:space:]]*)access_log[[:space:]]+[^;]+;/\1access_log off;/; s/^([[:space:]]*)error_log[[:space:]]+[^;]+;/\1error_log \/dev\/null;/' nginx*.conf
awk -v generation="$1" -v stderr_log="$stderr_log" '
  /OpenCharter gateway readiness$/ { next }
  BEGIN { print "include /usr/local/kong/opencharter-log-check.conf; # OpenCharter gateway readiness" }
  $1 == "server_name" && $2 == "kong;" { proxy = 1 }
  proxy && $1 == "access_log" {
    sub(/off;/, "/dev/stdout opencharter_check_stdout if=$opencharter_check;")
    print
    sub(/\/dev\/stdout opencharter_check_stdout/, stderr_log " opencharter_check_stderr")
    $0 = $0 " # OpenCharter gateway readiness"
    proxy = 0
    access_logs++
  }
  { print }
  /^[[:space:]]*Kong\.init_worker\(\)/ {
    print "    assert(io.stdout:write(\"${workerWitness} " generation " \" .. ngx.worker.pid() .. \"\\n\")) -- OpenCharter gateway readiness"
    print "    assert(io.stdout:flush()) -- OpenCharter gateway readiness"
    worker_hooks++
  }
  END { if (access_logs != 1 || worker_hooks != 1) exit 1 }
' nginx-kong.conf > opencharter-nginx-kong.conf.new
mv opencharter-nginx-kong.conf.new nginx-kong.conf
nginx -t -p /usr/local/kong -c nginx.conf
nginx -s reload -p /usr/local/kong -c nginx.conf`;

function gatewayExec(projectId, script, args, failure, signal) {
  return docker(
    ["exec", `supabase_kong_${projectId}`, "sh", "-ec", script, "sh", ...args],
    failure,
    { signal },
  );
}

function nextGatewayCheck(signal) {
  return setTimeout(250, undefined, { signal }).catch(() => {});
}

async function confirmGatewayWorkers(projectId, since, generation, signal) {
  while (!signal.aborted) {
    // Include workers still shutting down. Each current child must prove it
    // initialized with this configuration, even if it started during reload.
    const { stdout } = await gatewayExec(
      projectId,
      `master=$(cat /usr/local/kong/pids/nginx.pid)
case "$master" in ''|0|*[!0-9]*) exit 1 ;; esac
kill -0 "$master"
processes=$(ps -o pid,ppid,args)
printf '%s\n' "$processes" | awk -v master="$master" '
  $2 == master && $3 == "nginx:" && $4 == "worker" && $5 == "process" { print $1 }
'`,
      [],
      turnoverFailure,
      signal,
    );
    const workers = stdout.trim();
    if (workers) {
      if (!/^[1-9][0-9]*(?:\n[1-9][0-9]*)*$/u.test(workers))
        throw new Error(turnoverFailure);
      const logs = await gatewayLogs(projectId, since, { signal });
      const lines = new Set(logs.split("\n"));
      if (
        !signal.aborted &&
        workers
          .split("\n")
          .every((worker) =>
            lines.has(`${workerWitness} ${generation} ${worker}`),
          )
      )
        return;
    }
    await nextGatewayCheck(signal);
  }
  throw new Error(turnoverFailure);
}

async function confirmGatewayProbe(projectId, since, witness, markers, signal) {
  while (!signal.aborted) {
    const { stdout, stderr } = await readGatewayLogs(projectId, since, {
      signal,
    });
    if (
      markers.some(
        (marker) => stdout.includes(marker) || stderr.includes(marker),
      )
    )
      throw new Error(
        "The local gateway verification check found a logged probe.",
      );
    if (
      !signal.aborted &&
      stdout.split("\n").includes(`${probeWitness} stdout ${witness}`) &&
      stderr.split("\n").includes(`${probeWitness} stderr ${witness}`)
    )
      return;
    await nextGatewayCheck(signal);
  }
  throw new Error(logVisibilityFailure);
}

function probeVerification(probe, header, signal) {
  // Use one dedicated connection with no redirect or retry handling. Only a
  // refusal from connect proves that this request could not have reached Kong.
  return new Promise((resolve, reject) => {
    const request = get(
      probe,
      {
        agent: false,
        headers: { Connection: "close", "X-OpenCharter-Log-Check": header },
        signal,
      },
      (response) => {
        resolve(response.statusCode);
        response.destroy();
      },
    );
    request.on("error", reject);
  }).catch((error) => {
    return error?.code === "ECONNREFUSED" && error.syscall === "connect"
      ? "refused"
      : "uncertain";
  });
}

export async function secureLocalGateway(projectId, apiPort, options) {
  const deadline = AbortSignal.timeout(options?.timeout ?? 30_000);
  const signal = options?.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  const since = new Date().toISOString();
  const generation = randomUUID();
  const checkKey = randomUUID();
  const checks = Array.from({ length: gatewayProbeAttempts }, (_, index) => ({
    header: `${checkKey}-${index}`,
    witness: `${generation}-${index}`,
  }));
  const config = [
    'map "$uri:$http_x_opencharter_log_check" $opencharter_check {',
    '  default "";',
    ...checks.map(
      ({ header, witness }) => `  ~^/auth/v1/verify:${header}$ "${witness}";`,
    ),
    "}",
    `log_format opencharter_check_stdout '${probeWitness} stdout $opencharter_check';`,
    `log_format opencharter_check_stderr '${probeWitness} stderr $opencharter_check';`,
  ].join("\n");

  await gatewayExec(
    projectId,
    reloadGateway,
    [generation, config],
    reloadFailure,
    signal,
  );
  await confirmGatewayWorkers(projectId, since, generation, signal);
  await waitForHttp(
    localUrl(apiPort, "/auth/v1/health"),
    "Supabase Auth is unavailable through the local gateway.",
    { signal },
  );

  const interrupted = "The local gateway verification check was interrupted.";
  let failure = interrupted;
  const markers = [];
  for (const { header, witness } of checks) {
    if (markers.length) await nextGatewayCheck(signal);
    if (signal.aborted) break;
    const marker = `logging-probe-${randomUUID()}`;
    markers.push(marker);
    const probe = localUrl(apiPort, "/auth/v1/verify");
    probe.searchParams.set("token", marker);
    probe.searchParams.set("type", "magiclink");
    const status = await probeVerification(
      probe,
      header,
      AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
    );
    if (signal.aborted) throw new Error(interrupted);
    if (status === "uncertain")
      throw new Error(
        "Could not confirm delivery of the local gateway verification probe.",
      );
    if (status === "refused") {
      failure = "Could not connect for the local gateway verification check.";
      continue;
    }
    // Before retrying or accepting this status, confirm Docker collected this
    // request's log-phase record on both streams and scan for probe markers.
    await confirmGatewayProbe(projectId, since, witness, markers, signal);
    if (status !== 303) {
      failure =
        "The local gateway verification check received an unexpected response status.";
      continue;
    }
    return;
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
