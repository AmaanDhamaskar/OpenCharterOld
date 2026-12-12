import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import {
  docker,
  gatewayLogs,
  localUrl,
  publishedPort,
  reportFailure,
  requireEmailConfirmation,
  requireLocalDocker,
  secureLocalGateway,
  startLocalSupabase,
  stopBrowserSupabase,
  supabase,
  waitForHttp,
} from "./local-supabase.mjs";

async function browserPorts() {
  const listeners = [];
  try {
    // Reserve each port while selecting the others, and let Supabase bind them
    // when it starts the dedicated containers.
    for (let index = 0; index < 5; index++) {
      const listener = createServer().listen(0, "127.0.0.1");
      listeners.push(listener);
      await once(listener, "listening");
    }
    const [apiPort, dbPort, shadowPort, mailPort, smtpPort] = listeners.map(
      (listener) => listener.address().port,
    );
    return { apiPort, dbPort, shadowPort, mailPort, smtpPort };
  } finally {
    for (const listener of listeners) listener.close();
  }
}

async function configureProject(workdir, projectId, ports) {
  const { apiPort, dbPort, shadowPort, mailPort, smtpPort } = ports;
  const config = `project_id = "${projectId}"

[api]
port = ${apiPort}
schemas = ["public"]

[db]
port = ${dbPort}
shadow_port = ${shadowPort}
major_version = 17

[db.seed]
enabled = false

[realtime]
enabled = false

[storage]
enabled = false

[auth]
site_url = "http://127.0.0.1:3400"
additional_redirect_urls = ["http://127.0.0.1:3400/auth/confirm"]

[auth.email]
enable_confirmations = true

[local_smtp]
port = ${mailPort}
smtp_port = ${smtpPort}
`;
  await mkdir(join(workdir, "supabase"));
  await writeFile(join(workdir, "supabase", "config.toml"), config);
  await cp(
    new URL("../supabase/migrations/", import.meta.url),
    join(workdir, "supabase", "migrations"),
    { recursive: true },
  );
}

async function readAnonKey(workdir, apiPort) {
  const failure = "Could not read the disposable Supabase public API key.";
  const status = await supabase(
    workdir,
    ["status", "--output", "json"],
    failure,
  );
  let values;
  try {
    values = JSON.parse(status);
  } catch {
    throw new Error(failure);
  }
  if (
    values?.API_URL !== localUrl(apiPort).origin ||
    typeof values.ANON_KEY !== "string" ||
    !values.ANON_KEY
  ) {
    throw new Error(failure);
  }
  return values.ANON_KEY;
}

let interrupted = false;
let browser;

function interrupt(signal) {
  interrupted = true;
  browser?.kill(signal);
}

process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

async function runBrowser(settings) {
  if (interrupted) throw new Error("The browser test run was interrupted.");
  const env = {
    ...process.env,
    OPENCHARTER_AUTH_BROWSER: JSON.stringify(settings),
  };
  delete env.DEBUG;
  delete env.PWDEBUG;
  const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  browser = spawn(
    process.execPath,
    [
      cli,
      "test",
      ...process.argv.slice(2),
      "--config=playwright.auth.config.ts",
      "--trace=off",
    ],
    { env, stdio: "inherit" },
  );
  try {
    const [exitCode] = await once(browser, "close");
    if (exitCode !== 0 || interrupted) process.exitCode = exitCode || 1;
  } catch {
    throw new Error("Could not launch the authenticated browser tests.");
  } finally {
    browser = undefined;
  }
}

async function run() {
  await requireLocalDocker();
  const projectId = `opencharter-auth-${randomBytes(10).toString("hex")}`;
  const workdir = await realpath(
    await mkdtemp(join(tmpdir(), `${projectId}-`)),
  );
  let networkId;
  let started = false;
  try {
    const ports = await browserPorts();
    await configureProject(workdir, projectId, ports);
    const network = await docker(
      [
        "network",
        "create",
        "--driver=bridge",
        "--opt=com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
        projectId,
      ],
      "Could not create the disposable browser network.",
    );
    networkId = network.stdout.trim();
    started = true;
    await startLocalSupabase(workdir, projectId, ["--network-id", networkId]);

    const { apiPort, mailPort, smtpPort } = ports;
    if (
      apiPort !== (await publishedPort(`supabase_kong_${projectId}`, 8000)) ||
      mailPort !==
        (await publishedPort(`supabase_inbucket_${projectId}`, 8025)) ||
      smtpPort !== (await publishedPort(`supabase_inbucket_${projectId}`, 1025))
    ) {
      throw new Error(
        "The disposable gateway and Mailpit ports do not match the test project.",
      );
    }
    await secureLocalGateway(projectId, apiPort);
    await requireEmailConfirmation(projectId);
    const anonKey = await readAnonKey(workdir, apiPort);
    await waitForHttp(
      localUrl(apiPort, "/rest/v1/"),
      "The disposable database API is unavailable.",
      {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      },
    );
    await waitForHttp(
      localUrl(mailPort, "/api/v1/info"),
      "The disposable mailbox is unavailable.",
    );

    const since = new Date().toISOString();
    await runBrowser({
      projectId,
      workdir,
      apiPort,
      mailPort,
      smtpPort,
      anonKey,
    });
    if ((await gatewayLogs(projectId, since)).includes("/auth/v1/verify?"))
      throw new Error(
        "A verification URL appeared in the disposable gateway logs.",
      );
  } finally {
    if (started)
      await stopBrowserSupabase(workdir, projectId).catch(reportFailure);
    if (networkId)
      await docker(
        ["network", "rm", networkId],
        "Could not remove the disposable browser network.",
      ).catch(reportFailure);
    await rm(workdir, { force: true, recursive: true });
  }
}

await run().catch(reportFailure);
