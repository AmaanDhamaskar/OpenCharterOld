import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { expect, test } from "vitest";
import config from "../playwright.config";

test("health web launcher passes only allowed settings to its subprocess", async () => {
  const web = Array.isArray(config.webServer) && config.webServer[0];
  if (!web) throw new Error("Missing health web launch configuration.");

  const blocked = {
    APP_ENCRYPTION_KEY: "synthetic-master-key",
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
  const fixed = {
    APP_URL: "http://127.0.0.1:3400",
    PORT: "3400",
    DO_NOT_TRACK: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    SUPABASE_TELEMETRY_DISABLED: "1",
    TURBO_TELEMETRY_DISABLED: "1",
  };

  const cwd = await mkdtemp(join(tmpdir(), "opencharter-health-test-"));
  try {
    const runtime = {
      PATH: [cwd, dirname(process.execPath), "/usr/bin", "/bin"].join(
        delimiter,
      ),
      HOME: cwd,
      TMPDIR: cwd,
      LANG: "C",
      LC_ALL: "C",
    };
    await writeFile(
      join(cwd, "pnpm"),
      '#!/bin/sh\nexec node probe.cjs "$@"\n',
      {
        mode: 0o700,
      },
    );
    await writeFile(
      join(cwd, "probe.cjs"),
      `
        const inherited = ${JSON.stringify(Object.keys(blocked))}.filter(
          (name) => Object.hasOwn(process.env, name),
        );
        const expected = ${JSON.stringify([
          ...Object.keys(runtime),
          ...emptied,
          ...Object.keys(fixed),
        ])};
        const settings = Object.fromEntries(
          expected.map((name) => [name, process.env[name]]),
        );
        process.stdout.write(JSON.stringify({
          inherited,
          settings,
          args: process.argv.slice(2),
        }));
      `,
    );

    const result = spawnSync(web.command, {
      cwd,
      shell: true,
      env: {
        ...runtime,
        ...blocked,
        ...Object.fromEntries(
          [...emptied, ...Object.keys(fixed)].map((name) => [
            name,
            "synthetic-caller-value",
          ]),
        ),
        ...web.env,
      },
      encoding: "utf8",
      timeout: 5_000,
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      inherited: [],
      settings: {
        ...runtime,
        ...Object.fromEntries(emptied.map((name) => [name, ""])),
        ...fixed,
      },
      args: ["--filter", "@opencharter/web", "dev"],
    });
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});
