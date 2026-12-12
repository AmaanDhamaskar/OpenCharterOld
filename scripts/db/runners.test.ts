import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const dbScripts = fileURLToPath(new URL(".", import.meta.url));
let temporary: string;
let log: string;

beforeEach(() => {
  temporary = mkdtempSync(join(tmpdir(), "opencharter-db-runners-"));
  log = join(temporary, "calls.jsonl");
  writeFileSync(log, "");
  writeFileSync(
    join(temporary, "supabase"),
    `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { env } = process;
appendFileSync(env.CALL_LOG, JSON.stringify({
  args: process.argv.slice(2),
  host: env.PGHOST,
  port: env.PGPORT,
  user: env.PGUSER,
  password: env.PGPASSWORD,
  passfile: env.PGPASSFILE,
  database: env.PGDATABASE,
  sslMode: env.PGSSLMODE,
  tlsPassword: env.PGSSLPASSWORD,
  service: env.PGSERVICE,
  originalUrlPresent: Boolean(env.SUPABASE_DB_URL),
}) + "\\n");
if (env.FAIL_PUSH) {
  process.stdout.write(env.PGPASSWORD);
  process.stderr.write(env.PGSSLPASSWORD);
  process.exitCode = 1;
}
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(temporary, "docker"),
    `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.CALL_LOG, JSON.stringify({ docker: args }) + "\\n");
if (args[0] === "inspect" && args.at(-1) === "supabase_db_second") {
  process.stdout.write("second-container-id\\n");
} else if (args[0] === "port" && args[1] === "second-container-id" && args[2] === "5432/tcp") {
  process.stdout.write("0.0.0.0:55432\\n[::]:55432\\n");
} else if (args.join(" ") === "exec second-container-id printenv POSTGRES_PASSWORD") {
  process.stdout.write("fixture-local\\n");
} else if (args.slice(0, 4).join(" ") === "exec -i second-container-id psql") {
  const sql = readFileSync(0, "utf8");
  if (!sql.startsWith("begin;\\n") || !sql.endsWith("rollback;\\n")) process.exitCode = 1;
} else {
  process.exitCode = 1;
}
`,
    { mode: 0o755 },
  );
});

afterEach(() => rmSync(temporary, { recursive: true, force: true }));

function run(script: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync("bash", [join(dbScripts, script), ...args], {
    encoding: "utf8",
    env: {
      PATH: `${temporary}${delimiter}${process.env.PATH}`,
      CALL_LOG: log,
      ...env,
    },
  });
}

function calls() {
  return readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("database runners", () => {
  it("keeps deployment connection fields out of process arguments and CLI output", () => {
    const result = run("migrate.sh", ["--remote"], {
      SUPABASE_DB_URL:
        "postgresql://fixture%40user:fixture%3Acredential@database.invalid:6543/test%2Ddb?sslmode=verify-full&sslpassword=fixture%2Ftls",
      PGSERVICE: "other-database",
      PGSSLMODE: "disable",
      FAIL_PUSH: "1",
    });
    expect(calls()).toEqual([
      {
        args: [
          "db",
          "push",
          "--remote=postgresql:///",
          "--yes",
          "--skip-vault",
          "--agent=no",
        ],
        host: "database.invalid",
        port: "6543",
        user: "fixture@user",
        password: "fixture:credential",
        passfile: devNull,
        database: "test-db",
        sslMode: "verify-full",
        tlsPassword: "fixture/tls",
        service: "",
        originalUrlPresent: false,
      },
    ]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Deployment migrations failed\.[^\n]*\n$/);
  });

  it.each([
    "sslmode=require&sslmode=disable",
    "sslmode=verify-full&%73slmode=require",
    "application_name=first&application_name=second",
    "passfile=fixture.pgpass",
    "sslmode=prefer",
  ])(
    "rejects the deployment URL option %s before invoking the CLI",
    (query) => {
      const result = run("migrate.sh", ["--remote"], {
        SUPABASE_DB_URL: `postgresql://fixture:fixture@database.invalid/test?${query}`,
      });
      expect(result.status).toBe(1);
      expect(calls()).toEqual([]);
    },
  );

  it("requires the deployment password from the URL environment variable", () => {
    const passfile = join(temporary, ".pgpass");
    writeFileSync(
      passfile,
      "database.invalid:5432:test:fixture:file-fixture\n",
      {
        mode: 0o600,
      },
    );
    const env = {
      HOME: temporary,
      PGPASSFILE: passfile,
      PGPASSWORD: "ambient-fixture",
    };
    const missingPassword = run("migrate.sh", ["--remote"], {
      ...env,
      SUPABASE_DB_URL: "postgresql://fixture@database.invalid/test",
    });
    expect(missingPassword.status).toBe(1);
    expect(calls()).toEqual([]);

    const explicitPassword = run("migrate.sh", ["--remote"], {
      ...env,
      SUPABASE_DB_URL: "postgresql://fixture:url-fixture@database.invalid/test",
    });
    expect(explicitPassword.status).toBe(0);
    expect(calls()).toEqual([
      expect.objectContaining({
        password: "url-fixture",
        passfile: devNull,
        sslMode: "require",
      }),
    ]);
  });

  it("rejects an inherited TLS mode that allows a plaintext connection", () => {
    const result = run("migrate.sh", ["--remote"], {
      SUPABASE_DB_URL: "postgresql://fixture:fixture@database.invalid/test",
      PGSSLMODE: "disable",
    });
    expect(result.status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it("migrates and tests the selected container on its non-default port", () => {
    const result = run("test.sh", [], {
      OPENCHARTER_LOCAL_PROJECT_ID: "second",
      SUPABASE_DB_PORT: "54322",
      PGPORT: "54322",
    });
    expect(result.status).toBe(0);
    expect(calls()).toEqual([
      {
        docker: [
          "inspect",
          "--type",
          "container",
          "--format",
          "{{if .State.Running}}{{.Id}}{{end}}",
          "supabase_db_second",
        ],
      },
      { docker: ["port", "second-container-id", "5432/tcp"] },
      {
        docker: [
          "exec",
          "second-container-id",
          "printenv",
          "POSTGRES_PASSWORD",
        ],
      },
      {
        args: [
          "db",
          "push",
          "--remote=postgresql:///",
          "--yes",
          "--skip-vault",
          "--agent=no",
        ],
        host: "127.0.0.1",
        port: "55432",
        user: "postgres",
        password: "fixture-local",
        database: "postgres",
        sslMode: "disable",
        service: "",
        originalUrlPresent: false,
      },
      {
        docker: [
          "exec",
          "-i",
          "second-container-id",
          "psql",
          "-Xq",
          "-v",
          "ON_ERROR_STOP=1",
          "-h",
          "/var/run/postgresql",
          "-U",
          "postgres",
          "-d",
          "postgres",
        ],
      },
    ]);
  });
});
