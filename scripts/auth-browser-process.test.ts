import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  browserDatabaseCommand,
  inspectBrowserDatabase,
} from "./auth-browser-database.mjs";
import {
  assertCallbackTraceClean,
  authBrowserWorkerMode,
  isolatedAuthEnvironment,
  launchBrowserProcess,
  readBrowserCredentials,
  releasePort,
  requireCleanWebConfig,
  reservePort,
  serverEnvironments,
  waitForProcess,
} from "./auth-browser-process.mjs";

const api = "http://127.0.0.1:38120";
const authJwtSecret = "fictional disposable signing secret";
const credentials = {
  API_URL: api,
  JWT_SECRET: authJwtSecret,
  ANON_KEY: "fictional-anon",
  SERVICE_ROLE_KEY: "fixture.service.value",
};
const companyId = "a1000000-0000-4000-8000-000000000001";
const workerEntry = fileURLToPath(
  new URL("../apps/worker/src/index.ts", import.meta.url),
);

describe("authenticated browser process isolation", () => {
  it.each([
    [{}, false, false],
    [{ OPENCHARTER_AUTH_BROWSER_WORKER: "1" }, true, false],
    [{ OPENCHARTER_AUTH_BROWSER_EXTRACTION: "1" }, true, true],
    [
      {
        OPENCHARTER_AUTH_BROWSER_EXTRACTION: "true",
        WORKER_EXTRACTION_COMPANY_ID: companyId,
      },
      false,
      false,
    ],
  ] as const)(
    "requires explicit vault or extraction browser opt-in (case %#)",
    (env, withVault, withExtraction) => {
      expect(authBrowserWorkerMode(env)).toEqual({ withVault, withExtraction });
      const isolated = isolatedAuthEnvironment(env);
      expect(isolated).not.toHaveProperty("OPENCHARTER_AUTH_BROWSER_WORKER");
      expect(isolated).not.toHaveProperty(
        "OPENCHARTER_AUTH_BROWSER_EXTRACTION",
      );
      expect(isolated).not.toHaveProperty("WORKER_EXTRACTION_COMPANY_ID");
    },
  );

  it("starts the Equity worker with isolated project settings", () => {
    const env = isolatedAuthEnvironment({
      PATH: "/usr/bin",
      NEXT_PUBLIC_SUPABASE_URL: "https://deployment.example.test",
      SUPABASE_SERVICE_ROLE_KEY: "fictional deployment service credential",
      APP_ENCRYPTION_KEY: "fictional deployment master key",
      WORKER_EXTRACTION_COMPANY_ID: "a1000000-0000-4000-8000-000000000001",
      VAULT_WORKER_ORIGIN: "https://worker.example.test",
      SUPABASE_AUTH_JWT_SECRET: "fictional deployment signing secret",
      OPENCHARTER_AUTH_BROWSER_OFFICE_ROOT: "/opt/deployment",
      DOCKER_HOST: "unix:///var/run/docker.sock",
      PLAYWRIGHT_BROWSERS_PATH: "/tmp/fictional-browsers",
      OPENAI_API_KEY: "fictional model key",
      OPENCHARTER_CONVERTER_LIBREOFFICE: "/opt/deployment",
      SMTP_PASSWORD: "fictional SMTP password",
      NODE_OPTIONS: "--require=deployment-module",
      HTTP_PROXY: "https://proxy.example.test",
      PWDEBUG: "1",
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      DOCKER_HOST: "unix:///var/run/docker.sock",
      PLAYWRIGHT_BROWSERS_PATH: "/tmp/fictional-browsers",
      DO_NOT_TRACK: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      SUPABASE_TELEMETRY_DISABLED: "1",
      TURBO_TELEMETRY_DISABLED: "1",
    });
    const project = readBrowserCredentials(
      JSON.stringify(credentials),
      api,
      authJwtSecret,
    );
    const { web, worker } = serverEnvironments(env, {
      ...project,
      api,
      smtpPort: 38125,
      officeRoot: "/opt/fictional",
      extractionCompanyId: companyId,
    });
    expect(web.VAULT_WORKER_ORIGIN).toBe("http://127.0.0.1:3401");
    expect(worker.WORKER_HEALTH_PORT).toBe("3401");
    expect(worker.WORKER_EQUITY_POSTING_ENABLED).toBe("1");
    expect(web).not.toHaveProperty("WORKER_EQUITY_POSTING_ENABLED");
    expect(worker.WORKER_EQUITY_SCENARIO_SAVE_ENABLED).toBe("1");
    expect(web).not.toHaveProperty("WORKER_EQUITY_SCENARIO_SAVE_ENABLED");
    expect(worker.NEXT_PUBLIC_SUPABASE_URL).toBe(api);
    expect(web.NEXT_PUBLIC_SUPABASE_URL).toBe(api);
    expect(
      worker.NEXT_PUBLIC_SUPABASE_ANON_KEY === credentials.ANON_KEY &&
        web.NEXT_PUBLIC_SUPABASE_ANON_KEY === credentials.ANON_KEY,
    ).toBe(true);
    expect(
      worker.SUPABASE_SERVICE_ROLE_KEY === credentials.SERVICE_ROLE_KEY,
    ).toBe(true);
    expect(web).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
    expect(worker).not.toHaveProperty("SMTP_HOST");
    for (const processEnv of [web, worker]) {
      for (const name of [
        "APP_ENCRYPTION_KEY",
        "WORKER_EXTRACTION_COMPANY_ID",
        "OPENCHARTER_CONVERTER_LIBREOFFICE",
        "SUPABASE_AUTH_JWT_SECRET",
        "DOCKER_HOST",
        "PLAYWRIGHT_BROWSERS_PATH",
      ]) {
        expect(processEnv).not.toHaveProperty(name);
      }
    }
  });

  it("supplies vault settings only after opt-in", () => {
    const project = {
      api,
      anonKey: credentials.ANON_KEY,
      serviceKey: credentials.SERVICE_ROLE_KEY,
      smtpPort: 38125,
      withVault: true,
    };
    const vault = serverEnvironments(
      {},
      { ...project, officeRoot: "/opt/fictional" },
    );
    const extraction = serverEnvironments(
      {},
      { ...project, extractionCompanyId: companyId },
    );
    expect(vault.worker.OPENCHARTER_CONVERTER_LIBREOFFICE).toBe(
      "/opt/fictional",
    );
    expect(vault.worker).not.toHaveProperty("WORKER_EXTRACTION_COMPANY_ID");
    expect(extraction.worker.WORKER_EXTRACTION_COMPANY_ID).toBe(companyId);
    expect(extraction.worker).not.toHaveProperty(
      "OPENCHARTER_CONVERTER_LIBREOFFICE",
    );
    for (const { web, worker } of [vault, extraction]) {
      expect(web).not.toHaveProperty("OPENCHARTER_CONVERTER_LIBREOFFICE");
      expect(web).not.toHaveProperty("WORKER_EXTRACTION_COMPANY_ID");
      expect(web).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
      expect(web).not.toHaveProperty("APP_ENCRYPTION_KEY");
      const masterKeyLength = Buffer.from(
        worker.APP_ENCRYPTION_KEY ?? "",
        "base64",
      ).length;
      expect(masterKeyLength).toBe(32);
    }
    expect(
      vault.worker.APP_ENCRYPTION_KEY === extraction.worker.APP_ENCRYPTION_KEY,
    ).toBe(false);
  });

  it("addresses the fully identified launcher database and rejects unowned containers", () => {
    const id = "a".repeat(64);
    const projectId = "opencharter-auth-0123456789abcdef0123";
    const path = "/tmp/disposable project";
    const inspection = `${id} ${projectId} ${path}`;
    expect(inspectBrowserDatabase(projectId).at(-1)).toBe(
      `supabase_db_${projectId}`,
    );
    expect(
      browserDatabaseCommand(inspection, projectId, path).slice(0, 4),
    ).toEqual(["exec", "-i", id, "psql"]);
    for (const reply of [
      null,
      `${id} ${projectId} /tmp/elsewhere`,
      `${id} other ${path}`,
    ]) {
      expect(() => browserDatabaseCommand(reply, projectId, path)).toThrow(
        "The disposable browser database is unavailable",
      );
    }
    expect(() =>
      browserDatabaseCommand(`${id} development ${path}`, "development", path),
    ).toThrow("The disposable browser database is unavailable");
  });

  it.each([
    { API_URL: "https://deployment.example.test" },
    { API_URL: "http://127.0.0.1:34444" },
    { ANON_KEY: null },
    { JWT_SECRET: undefined },
    { JWT_SECRET: "another fictional signing secret" },
    { SERVICE_ROLE_KEY: undefined },
    { SERVICE_ROLE_KEY: "fixture-malformed" },
    {
      SERVICE_ROLE_KEY: "fixture.service.value",
      ANON_KEY: "fixture.service.value",
    },
  ])("fails closed on invalid project status (case %#)", (overrides) => {
    const status = JSON.stringify({ ...credentials, ...overrides });
    expect(() => readBrowserCredentials(status, api, authJwtSecret)).toThrow(
      "Could not read credentials for the disposable Supabase gateway.",
    );
  });

  it("refuses dotenv files, including a symlink to a file outside the worktree", async () => {
    const workdir = await mkdtemp(
      join(tmpdir(), "opencharter-browser-process-test-"),
    );
    try {
      await requireCleanWebConfig(workdir);
      await writeFile(join(workdir, ".env.development.local"), "");
      await requireCleanWebConfig(workdir);
      await symlink("/nonexistent", join(workdir, ".env.production.local"));
      await expect(requireCleanWebConfig(workdir)).rejects.toThrow(
        "without Next.js dotenv files",
      );
    } finally {
      await rm(workdir, { force: true, recursive: true });
    }
  });

  it.each(["trace", "trace-build", "dev/trace"])(
    "fails with a sanitized error if a callback query reaches .next/%s",
    async (file) => {
      const workdir = await mkdtemp(join(tmpdir(), "opencharter-trace-test-"));
      const marker = "synthetic-callback.012345";
      try {
        await mkdir(join(workdir, ".next", "dev"), { recursive: true });
        await assertCallbackTraceClean(workdir, marker);
        await writeFile(join(workdir, ".next", file), "Unrelated trace");
        await assertCallbackTraceClean(workdir, marker);
        await writeFile(
          join(workdir, ".next", file),
          `{"url":"/auth/confirm?code=${marker}"}`,
        );
        await expect(assertCallbackTraceClean(workdir, marker)).rejects.toThrow(
          /^Could not verify authenticated callback trace safety\.$/u,
        );
      } finally {
        await rm(workdir, { force: true, recursive: true });
      }
    },
  );

  it("refuses a loopback port collision without stopping the existing listener", async () => {
    const original = await reservePort(0);
    const { port } = original.address() as AddressInfo;
    try {
      await expect(reservePort(port)).rejects.toThrow(
        "Could not reserve browser port",
      );
      expect(original.listening).toBe(true);
    } finally {
      await releasePort(original);
    }
    await releasePort(await reservePort(port));
  });

  it("returns a sanitized setup error when a server exits without binding", async () => {
    const child = launchBrowserProcess(
      ["--eval", "console.error('synthetic diagnostic'); process.exit(1)"],
      { env: {}, marker: "Fictional listener ready" },
    );
    try {
      await expect(
        waitForProcess(
          child.ready,
          AbortSignal.timeout(5000),
          "The test server did not start.",
        ),
      ).rejects.toThrow("The test server did not start.");
      expect(await child.exit).toBe(1);
    } finally {
      await child.stop();
    }
  });

  it("fails readiness when the extraction worker rejects disposable startup settings", async () => {
    const { worker } = serverEnvironments(
      {},
      {
        ...readBrowserCredentials(
          JSON.stringify(credentials),
          api,
          authJwtSecret,
        ),
        api,
        smtpPort: 38125,
        withVault: true,
        extractionCompanyId: companyId,
      },
    );
    const child = launchBrowserProcess([workerEntry], {
      env: worker,
      marker: "Worker health server listening at ",
    });
    try {
      await expect(
        waitForProcess(
          child.ready,
          AbortSignal.timeout(5_000),
          "The disposable vault worker did not start.",
        ),
      ).rejects.toThrow("The disposable vault worker did not start.");
      expect(await child.exit).toBe(1);
    } finally {
      await child.stop();
    }
  });

  it("stops a ready extraction worker and its outstanding claim on cancellation", async () => {
    let claimStarted!: () => void;
    let claimClosed!: () => void;
    const started = new Promise<void>((resolve) => {
      claimStarted = resolve;
    });
    const closed = new Promise<void>((resolve) => {
      claimClosed = resolve;
    });
    const upstream = createServer((request, response) => {
      if (request.url !== "/rest/v1/rpc/claim_document_extraction_job") {
        response.writeHead(404).end();
        return;
      }
      request.resume();
      response.once("close", claimClosed);
      claimStarted();
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, "127.0.0.1", resolve),
    );
    const upstreamPort = (upstream.address() as AddressInfo).port;
    const serviceKey = [
      Buffer.from('{"alg":"HS256"}').toString("base64url"),
      Buffer.from('{"role":"service_role"}').toString("base64url"),
      Buffer.alloc(32).toString("base64url"),
    ].join(".");
    const { worker } = serverEnvironments(
      {},
      {
        api: `http://127.0.0.1:${upstreamPort}`,
        anonKey: credentials.ANON_KEY,
        smtpPort: 38125,
        serviceKey,
        withVault: true,
        extractionCompanyId: companyId,
      },
    );
    const reserved = await reservePort(0);
    const { port } = reserved.address() as AddressInfo;
    await releasePort(reserved);
    const child = launchBrowserProcess([workerEntry], {
      env: { ...worker, WORKER_HEALTH_PORT: String(port) },
      marker: `Worker health server listening at http://127.0.0.1:${port}/health`,
    });
    try {
      await waitForProcess(
        child.ready,
        AbortSignal.timeout(5_000),
        "The disposable vault worker did not start.",
      );
      await waitForProcess(
        started.then(() => true),
        AbortSignal.timeout(5_000),
        "No fictional claim was started.",
      );
      const cancellation = new AbortController();
      const wait = waitForProcess(
        child.exit.then((code) => code === 0),
        cancellation.signal,
        "The browser test run was interrupted.",
      );
      cancellation.abort();
      await expect(wait).rejects.toThrow(
        "The browser test run was interrupted.",
      );
      await child.stop();
      await waitForProcess(
        closed.then(() => true),
        AbortSignal.timeout(5_000),
        "The fictional claim was left open.",
      );
      expect(await child.exit).toBe(0);
      await releasePort(await reservePort(port));
    } finally {
      await child.stop();
      upstream.close();
      upstream.closeAllConnections();
    }
  }, 20_000);

  it("releases the server listener after cancellation", async () => {
    const listener = await reservePort(0);
    const { port } = listener.address() as AddressInfo;
    await releasePort(listener);
    const child = launchBrowserProcess(
      [
        "--eval",
        `require('node:net').createServer().listen(${port}, '127.0.0.1', () => console.log('Fictional listener ready'));`,
      ],
      { env: {}, marker: "Fictional listener ready" },
    );
    try {
      await waitForProcess(
        child.ready,
        AbortSignal.timeout(5_000),
        "The test server did not start.",
      );
      const controller = new AbortController();
      const waiting = waitForProcess(
        child.exit.then((code) => code === 0),
        controller.signal,
        "The test run stopped.",
      );
      controller.abort();
      await expect(waiting).rejects.toThrow("The test run stopped.");
    } finally {
      await child.stop();
    }
    await releasePort(await reservePort(port));
  });
});
