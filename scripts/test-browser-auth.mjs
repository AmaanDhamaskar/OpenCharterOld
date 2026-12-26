import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { assistantBrowserFixture } from "./auth-browser-assistant-fixture.mts";
import {
  browserDatabaseCommand,
  inspectBrowserDatabase,
} from "./auth-browser-database.mts";
import { verifyComplianceGateway } from "./auth-browser-compliance.mts";
import { holderBrowserFixture } from "./auth-browser-holder-fixture.mts";
import { verifyHistoryAuditCommits } from "./auth-browser-history.mts";
import { verifyInvocationGateway } from "./auth-browser-invocations.mts";
import {
  assertCallbackTraceClean,
  authBrowserWorkerMode,
  launchBrowserProcess,
  isolatedAuthEnvironment,
  readBrowserCredentials,
  releasePort,
  requireCleanWebConfig,
  reservePort,
  serverEnvironments,
  waitForProcess,
  webPort,
  workerPort,
} from "./auth-browser-process.mts";
import { verifySignOutHttp } from "./auth-browser-sign-out.mts";
import { verifyVaultAuditCommits } from "./auth-browser-vault-audit.mts";

/* global AbortController, AbortSignal, fetch */

const { withVault, withExtraction } = authBrowserWorkerMode(process.env);
const officeSetting =
  withVault && process.env.OPENCHARTER_AUTH_BROWSER_OFFICE_ROOT;
const env = isolatedAuthEnvironment(process.env);
// The Docker and Supabase helpers also run in this allowlisted environment.
for (const name of Object.keys(process.env)) delete process.env[name];
Object.assign(process.env, env);
const {
  docker,
  gatewayLogs,
  localUrl,
  publishedPort,
  reportFailure,
  requireEmailConfirmation,
  requireLocalDocker,
  secureLocalGateway,
  supabase,
  waitForHttp,
  withBrowserSupabase,
} = await import("./local-supabase.mjs");

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const webDir = join(rootDir, "apps/web");
const workerEntry = join(rootDir, "apps/worker/src/index.ts");
const webUrl = localUrl(webPort).origin;
const workerUrl = localUrl(workerPort).origin;
const nextCli = createRequire(join(webDir, "package.json"));
const cancellation = new AbortController();
const setup = { signal: cancellation.signal };
const interrupted = "The browser test run was interrupted.";
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => cancellation.abort(new Error(interrupted)));
}

async function browserPorts() {
  const listeners = [];
  try {
    // Reserve each port while selecting the others, and let Supabase bind them
    // when it starts the dedicated containers.
    for (let index = 0; index < 5; index++) {
      listeners.push(await reservePort(0));
    }
    const [apiPort, dbPort, shadowPort, mailPort, smtpPort] = listeners.map(
      (listener) => listener.address().port,
    );
    return { apiPort, dbPort, shadowPort, mailPort, smtpPort };
  } finally {
    await Promise.all(listeners.map(releasePort));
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
enable_anonymous_sign_ins = true
site_url = "${webUrl}"
additional_redirect_urls = ["${webUrl}/auth/confirm"]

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

async function checkSandbox() {
  const failure = withExtraction
    ? "The local PDF extraction sandbox is unavailable. See docs/document-conversion.md."
    : "The local document sandbox is unavailable. See docs/document-conversion.md.";
  // Probe only the sandbox operation needed by this browser mode.
  const probe = launchBrowserProcess(
    [
      "--input-type=module",
      "--eval",
      `
    import { convertDocument, inspectDocument } from './apps/worker/src/documents/conversion.ts';
    import { pdf } from './apps/worker/src/documents/conversion-fixtures.ts';
    const source = pdf(['Fictional sandbox check']);
    const extraction = process.argv[1] === 'extract';
    const result = await (extraction ? convertDocument : inspectDocument)(source);
    if (result.status !== (extraction ? 'text' : 'supported') || result.format !== 'pdf')
      process.exitCode = 1;
  `,
      ...(withExtraction ? ["extract"] : []),
    ],
    { env, cwd: rootDir },
  );
  try {
    await waitForProcess(
      probe.exit.then((code) => code === 0),
      AbortSignal.any([cancellation.signal, AbortSignal.timeout(25_000)]),
      failure,
    );
  } finally {
    await probe.stop();
  }
}

async function createExtractionCompany(projectId, workdir) {
  const failure = "Could not provision the disposable extraction company.";
  const { stdout } = await docker(
    inspectBrowserDatabase(projectId),
    failure,
    setup,
  );
  const db = browserDatabaseCommand(stdout.trim(), projectId, workdir);
  const id = randomUUID();
  await docker(
    [
      ...db,
      "--command",
      `insert into public.companies (id, name) values ('${id}', 'Lumen Labs, Inc. (fictional extraction fixture)');`,
    ],
    failure,
    setup,
  );
  return id;
}

async function createEncryptedFixtures(projectId, workdir, masterKey) {
  const failure = "Could not provision disposable encrypted browser fixtures.";
  const { stdout } = await docker(
    inspectBrowserDatabase(projectId),
    failure,
    setup,
  );
  const db = browserDatabaseCommand(stdout.trim(), projectId, workdir);
  const { sql: holderSql, ...holderFixture } = holderBrowserFixture(masterKey);
  const { sql: agentSql, ...agentFixture } = assistantBrowserFixture(masterKey);
  await docker([...db, "--command", holderSql], failure, setup);
  await docker([...db, "--command", agentSql], failure, setup);
  return { holderFixture, agentFixture };
}

async function officeRoot() {
  if (!officeSetting) return undefined;
  try {
    if (isAbsolute(officeSetting)) {
      const path = await realpath(officeSetting);
      if (path.startsWith("/opt/") || path.startsWith("/usr/lib/")) {
        await access(join(path, "program/soffice"), constants.X_OK);
        return path;
      }
    }
  } catch {
    // Paths and raw errors can expose deployment details.
  }
  throw new Error(
    "The local test Office installation is unavailable. See docs/document-conversion.md.",
  );
}

async function waitForServer(server, health, timeout, failure) {
  const finished = new AbortController();
  const signal = AbortSignal.any([
    cancellation.signal,
    finished.signal,
    AbortSignal.timeout(timeout),
  ]);
  const readHealth = async () => {
    if (!(await server.ready)) return false;
    await waitForHttp(health, failure, { signal });
    return true;
  };
  try {
    await waitForProcess(
      Promise.race([readHealth(), server.exit.then(() => false)]),
      signal,
      failure,
    );
  } finally {
    finished.abort();
  }
}

async function sendCallbackProbe(marker) {
  const failure = "The authenticated callback trace probe failed.";
  const url = new URL("/auth/confirm", webUrl);
  url.searchParams.set("code", marker);
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.any([
        cancellation.signal,
        AbortSignal.timeout(10_000),
      ]),
    });
    await response.body?.cancel();
    if (response.status === 303) return;
  } catch {
    // Keep request and response details out of diagnostics.
  }
  throw new Error(failure);
}

async function checkPrivateAssistant(status) {
  const failure = "The private assistant activation probe failed.";
  try {
    const response = await fetch(`${workerUrl}/agent/run`, {
      method: "POST",
      headers: {
        Authorization: "Bearer fictional-activation-probe",
        "Content-Type": "application/json",
      },
      body: "{}",
      redirect: "error",
      signal: AbortSignal.any([
        cancellation.signal,
        AbortSignal.timeout(10_000),
      ]),
    });
    await response.body?.cancel();
    if (response.status === status) return;
  } catch {
    // Report a fixed error without request or response details.
  }
  throw new Error(failure);
}

async function startWeb(next, webEnv) {
  const server = launchBrowserProcess(
    [next, "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
    { cwd: webDir, env: webEnv, marker: "Ready in " },
  );
  try {
    await waitForServer(
      server,
      `${webUrl}/api/health`,
      60_000,
      "The authenticated browser web app did not start.",
    );
    return server;
  } catch (error) {
    await server.stop();
    throw error;
  }
}

async function runBrowser(settings, ports, configureEnvs) {
  const next = nextCli.resolve("next/dist/bin/next");
  let build;
  let worker;
  let web;
  let browser;
  let callbackProbe;
  try {
    // Next's development server writes unredacted callback URLs to its trace.
    build = launchBrowserProcess([next, "build"], { env, cwd: webDir });
    await waitForProcess(
      build.exit.then((code) => code === 0),
      AbortSignal.any([cancellation.signal, AbortSignal.timeout(480_000)]),
      "Could not build the authenticated browser web app.",
    );
    await build.stop();
    build = undefined;
    cancellation.signal.throwIfAborted();
    const { environments, holderFixture, agentFixture } = await configureEnvs();
    await releasePort(ports.worker);
    cancellation.signal.throwIfAborted();
    async function startWorker(workerEnv) {
      worker = launchBrowserProcess([workerEntry], {
        cwd: rootDir,
        env: workerEnv,
        marker: `Worker health server listening at ${workerUrl}/health`,
      });
      await waitForServer(
        worker,
        `${workerUrl}/health`,
        30_000,
        "The disposable browser worker did not start.",
      );
    }

    await startWorker({
      ...environments.worker,
      WORKER_AGENT_RUN_ENABLED: "0",
    });
    await checkPrivateAssistant(503);
    await worker.stop();
    cancellation.signal.throwIfAborted();
    await startWorker({
      ...environments.worker,
      WORKER_AGENT_POLL_ENABLED: "1",
      WORKER_AGENT_POLL_COMPANY_ID: agentFixture.companyId,
      WORKER_AGENT_COMPLIANCE_TIME_ZONE: "UTC",
      WORKER_AGENT_COMPLIANCE_LEAD_DAYS: "7",
    });
    delete environments.worker.APP_ENCRYPTION_KEY;
    delete environments.worker.SUPABASE_SERVICE_ROLE_KEY;
    delete environments.worker.WORKER_SECRET;
    await checkPrivateAssistant(401);
    process.stdout.write("Disposable assistant activation checks passed.\n");
    cancellation.signal.throwIfAborted();
    await releasePort(ports.web);
    await verifySignOutHttp(webUrl, cancellation.signal, async (api, check) => {
      const probe = await startWeb(next, {
        ...env,
        APP_URL: webUrl,
        NEXT_PUBLIC_SUPABASE_URL: api,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-sign-out-key",
      });
      try {
        await check();
      } finally {
        await probe.stop();
      }
    });
    process.stdout.write("Protected sign-out HTTP checks passed.\n");
    cancellation.signal.throwIfAborted();
    web = await startWeb(next, environments.web);
    // The dot makes this deliberately invalid as an authorization code.
    callbackProbe = `synthetic-callback.${randomBytes(12).toString("hex")}`;
    await sendCallbackProbe(callbackProbe);

    const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
    browser = launchBrowserProcess(
      [
        cli,
        "test",
        ...process.argv.slice(2),
        "--config=playwright.auth.config.ts",
        "--trace=off",
        "--reporter=line",
      ],
      {
        cwd: rootDir,
        env: {
          ...env,
          OPENCHARTER_AUTH_BROWSER: JSON.stringify({
            ...settings,
            holderFixture,
            agentFixture,
          }),
        },
        relay: true,
      },
    );
    await waitForProcess(
      Promise.race([
        browser.exit.then((code) => code === 0),
        web.exit.then(() => false),
        worker.exit.then(() => false),
      ]),
      cancellation.signal,
      "The authenticated browser tests did not complete successfully.",
    );
  } finally {
    await Promise.allSettled([
      browser?.stop("SIGINT"),
      web?.stop(),
      worker?.stop(),
      build?.stop(),
    ]).then((results) => {
      if (results.some((result) => result.status === "rejected"))
        throw new Error(
          "Could not stop all authenticated browser subprocesses.",
        );
    });
    if (callbackProbe) await assertCallbackTraceClean(webDir, callbackProbe);
  }
}

async function run() {
  await requireCleanWebConfig(webDir);
  const office = await officeRoot();
  const socket = await requireLocalDocker(setup);
  if (env.DOCKER_HOST && env.DOCKER_HOST !== socket)
    throw new Error(
      "Select the same local Docker socket for Docker and Supabase.",
    );
  const version = await docker(
    ["version", "--format", "{{.Server.Os}} {{.Server.Version}}"],
    "Could not read the local Docker Engine version.",
    setup,
  );
  const major = version.stdout.trim().match(/^linux ([0-9]+)\./u);
  if (!major || Number(major[1]) < 28)
    throw new Error(
      "Worker-backed browser tests require Linux Docker Engine 28 or later.",
    );
  cancellation.signal.throwIfAborted();
  const projectId = `opencharter-auth-${randomBytes(10).toString("hex")}`;
  const authJwtSecret = randomBytes(32).toString("hex");
  const disposableProjectOptions = { ...setup, authJwtSecret };
  const workdir = await realpath(
    await mkdtemp(join(tmpdir(), `${projectId}-`)),
  );
  const reservations = {};
  try {
    reservations.web = await reservePort(webPort);
    reservations.worker = await reservePort(workerPort);
    if (withVault) await checkSandbox();
    cancellation.signal.throwIfAborted();
    const ports = await browserPorts();
    await configureProject(workdir, projectId, ports);
    await withBrowserSupabase(
      workdir,
      projectId,
      disposableProjectOptions,
      async () => {
        const { apiPort, dbPort, mailPort, smtpPort } = ports;
        if (
          apiPort !==
            (await publishedPort(
              `supabase_kong_${projectId}`,
              8000,
              true,
              setup,
            )) ||
          dbPort !==
            (await publishedPort(
              `supabase_db_${projectId}`,
              5432,
              true,
              setup,
            )) ||
          mailPort !==
            (await publishedPort(
              `supabase_inbucket_${projectId}`,
              8025,
              true,
              setup,
            )) ||
          smtpPort !==
            (await publishedPort(
              `supabase_inbucket_${projectId}`,
              1025,
              true,
              setup,
            ))
        ) {
          throw new Error(
            "The published loopback ports do not match the disposable browser project.",
          );
        }
        await secureLocalGateway(projectId, apiPort, setup);
        await requireEmailConfirmation(projectId, setup);
        const api = localUrl(apiPort).origin;
        const status = await supabase(
          workdir,
          ["status", "--output", "json"],
          "Could not read the disposable project status.",
          disposableProjectOptions,
        );
        const { anonKey, serviceKey } = readBrowserCredentials(
          status,
          api,
          authJwtSecret,
        );
        await waitForHttp(
          localUrl(apiPort, "/rest/v1/"),
          "The disposable database API is unavailable.",
          {
            headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
            signal: cancellation.signal,
          },
        );
        await waitForHttp(
          localUrl(mailPort, "/api/v1/info"),
          "The disposable mailbox is unavailable.",
          { signal: cancellation.signal },
        );

        const fixtureFailure =
          "Could not query the disposable gateway fixtures.";
        const inspection = await docker(
          inspectBrowserDatabase(projectId),
          fixtureFailure,
          setup,
        );
        const fixtureDb = browserDatabaseCommand(
          inspection.stdout.trim(),
          projectId,
          workdir,
        );
        const gatewayFixture = {
          apiPort,
          anonKey,
          serviceKey,
          signal: cancellation.signal,
          async query(sql, signal) {
            const { stdout } = await docker(
              [...fixtureDb, "--command", sql],
              fixtureFailure,
              { signal, timeout: 10_000 },
            );
            return stdout.trim();
          },
        };
        await verifyVaultAuditCommits(gatewayFixture);
        process.stdout.write("Disposable vault gateway audit checks passed.\n");
        await verifyComplianceGateway(gatewayFixture);
        process.stdout.write("Disposable Compliance gateway checks passed.\n");
        await verifyInvocationGateway(gatewayFixture);
        process.stdout.write("Disposable invocation gateway checks passed.\n");
        await verifyHistoryAuditCommits(gatewayFixture);
        process.stdout.write("Disposable history gateway checks passed.\n");

        const extractionCompanyId = withExtraction
          ? await createExtractionCompany(projectId, workdir)
          : undefined;
        const since = new Date().toISOString();
        await runBrowser(
          {
            projectId,
            workdir,
            apiPort,
            mailPort,
            anonKey,
            production: true,
            workerPort,
            withVault,
            ...(extractionCompanyId ? { extractionCompanyId } : {}),
          },
          reservations,
          async () => {
            const environments = serverEnvironments(env, {
              api,
              anonKey,
              smtpPort,
              serviceKey,
              withVault: true,
              withAssistant: true,
              officeRoot: office,
              extractionCompanyId,
            });
            environments.web.WEB_AGENT_HISTORY_ENABLED = "1";
            environments.worker.WORKER_AGENT_HISTORY_ENABLED = "1";
            const fixtures = await createEncryptedFixtures(
              projectId,
              workdir,
              environments.worker.APP_ENCRYPTION_KEY,
            );
            return { environments, ...fixtures };
          },
        ).finally(async () => {
          // Check logs even if cancellation stopped the browser.
          const logs = await gatewayLogs(projectId, since, { timeout: 30_000 });
          if (logs.includes("/auth/v1/verify?"))
            throw new Error(
              "A verification URL appeared in the disposable gateway logs.",
            );
        });
        cancellation.signal.throwIfAborted();
      },
    );
  } finally {
    await Promise.all(Object.values(reservations).map(releasePort));
    await rm(workdir, { force: true, recursive: true });
  }
}

await run().catch((error) =>
  reportFailure(cancellation.signal.reason ?? error),
);
