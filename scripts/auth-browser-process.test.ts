import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertCallbackTraceClean,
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
const credentials = {
  API_URL: api,
  ANON_KEY: "fictional-anon",
  SERVICE_ROLE_KEY: "fixture.service.value",
};

describe("authenticated browser process isolation", () => {
  it("shares only the disposable public settings between the web server and worker", () => {
    const env = isolatedAuthEnvironment({
      PATH: "/usr/bin",
      NEXT_PUBLIC_SUPABASE_URL: "https://deployment.example.test",
      SUPABASE_SERVICE_ROLE_KEY: "fictional deployment service credential",
      APP_ENCRYPTION_KEY: "fictional deployment master key",
      WORKER_EXTRACTION_COMPANY_ID: "a1000000-0000-4000-8000-000000000001",
      VAULT_WORKER_ORIGIN: "https://worker.example.test",
      OPENAI_API_KEY: "fictional model key",
      OPENCHARTER_CONVERTER_LIBREOFFICE: "/opt/deployment",
      SMTP_PASSWORD: "fictional SMTP password",
      NODE_OPTIONS: "--require=deployment-module",
      HTTP_PROXY: "https://proxy.example.test",
      PWDEBUG: "1",
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      DO_NOT_TRACK: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      SUPABASE_TELEMETRY_DISABLED: "1",
      TURBO_TELEMETRY_DISABLED: "1",
    });
    const project = readBrowserCredentials(
      JSON.stringify(credentials),
      api,
      true,
    );
    const { web, worker } = serverEnvironments(env, {
      ...project,
      api,
      smtpPort: 38125,
    });
    expect(web.VAULT_WORKER_ORIGIN).toBe("http://127.0.0.1:3401");
    expect(web).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
    expect(web).not.toHaveProperty("APP_ENCRYPTION_KEY");
    expect(
      worker?.NEXT_PUBLIC_SUPABASE_URL === web.NEXT_PUBLIC_SUPABASE_URL,
    ).toBe(true);
    expect(
      worker?.NEXT_PUBLIC_SUPABASE_ANON_KEY ===
        web.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ).toBe(true);
    expect(
      worker?.SUPABASE_SERVICE_ROLE_KEY === credentials.SERVICE_ROLE_KEY,
    ).toBe(true);
    expect(worker?.WORKER_HEALTH_PORT).toBe("3401");
    expect(worker).not.toHaveProperty("WORKER_EXTRACTION_COMPANY_ID");
    expect(Object.hasOwn(worker ?? {}, "SMTP_PASSWORD")).toBe(false);
    expect(worker?.OPENCHARTER_CONVERTER_LIBREOFFICE).toBeUndefined();
    const other = serverEnvironments(env, {
      ...project,
      api,
      smtpPort: 38125,
      officeRoot: "/opt/fictional",
    });
    expect(other.worker?.OPENCHARTER_CONVERTER_LIBREOFFICE).toBe(
      "/opt/fictional",
    );
    expect(Buffer.from(worker?.APP_ENCRYPTION_KEY ?? "", "base64").length).toBe(
      32,
    );
    expect(
      worker?.APP_ENCRYPTION_KEY === other.worker?.APP_ENCRYPTION_KEY,
    ).toBe(false);
  });

  it("keeps default mode usable without service credentials", () => {
    const project = readBrowserCredentials(
      JSON.stringify({ ...credentials, SERVICE_ROLE_KEY: undefined }),
      api,
      false,
    );
    const { web, worker } = serverEnvironments(
      {},
      { ...project, api, smtpPort: 38125 },
    );
    expect(web).not.toHaveProperty("VAULT_WORKER_ORIGIN");
    expect(worker).toBeUndefined();
  });

  it.each([
    { API_URL: "https://deployment.example.test" },
    { API_URL: "http://127.0.0.1:34444" },
    { ANON_KEY: null },
    { SERVICE_ROLE_KEY: undefined },
    { SERVICE_ROLE_KEY: "fixture-malformed" },
    {
      SERVICE_ROLE_KEY: "fixture.service.value",
      ANON_KEY: "fixture.service.value",
    },
  ])("fails closed on invalid project status (case %#)", (overrides) => {
    const status = JSON.stringify({ ...credentials, ...overrides });
    expect(() => readBrowserCredentials(status, api, true)).toThrow(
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
