import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./test_connection.py", import.meta.url));
const baseUrl = "postgresql://tester:fixture@database.invalid/test";
const sql = "begin;\nselect 1;\nrollback;\n";
const configError = "Could not configure the remote test connection.\n";
let temporary: string;
let marker: string;

beforeEach(() => {
  temporary = mkdtempSync(join(tmpdir(), "opencharter-test-connection-"));
  marker = join(temporary, "called");
  fakePsql();
});

afterEach(() => rmSync(temporary, { recursive: true, force: true }));

function fakePsql(checks = "") {
  writeFileSync(
    join(temporary, "psql"),
    `#!/usr/bin/env node
const { deepStrictEqual, strictEqual } = require("node:assert");
const { readFileSync, writeFileSync } = require("node:fs");
const { env } = process;
writeFileSync(${JSON.stringify(marker)}, "");
deepStrictEqual(process.argv.slice(2), ["-Xqw", "-v", "ON_ERROR_STOP=1"]);
strictEqual(readFileSync(0, "utf8"), ${JSON.stringify(sql)});
${checks}
`,
    { mode: 0o700 },
  );
}

function run(url?: string, env: Record<string, string> = {}) {
  return spawnSync("python3", [script], {
    encoding: "utf8",
    input: sql,
    env: {
      PATH: `${temporary}${delimiter}${process.env.PATH}`,
      HOME: temporary,
      ...env,
      ...(url === undefined ? {} : { OPENCHARTER_TEST_DB_URL: url }),
    },
  });
}

function expectRejected(url?: string, env?: Record<string, string>) {
  const result = run(url, env);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe(configError);
  expect(existsSync(marker)).toBe(false);
}

describe("database test connection", () => {
  it("requires an explicit nonempty password even when a password file or service is available", () => {
    const passfile = join(temporary, ".pgpass");
    const servicefile = join(temporary, ".pg_service.conf");
    writeFileSync(
      passfile,
      "database.invalid:5432:test:tester:file-fixture\n",
      {
        mode: 0o600,
      },
    );
    writeFileSync(
      servicefile,
      "[ambient]\nhost=other.invalid\npassfile=.pgpass\n",
    );
    const ambient = {
      PGPASSFILE: passfile,
      PGPASSWORD: "ambient-fixture",
      PGSERVICE: "ambient",
      PGSERVICEFILE: servicefile,
    };

    for (const url of [
      undefined,
      "",
      "postgresql://tester@database.invalid/test",
      "postgresql://tester:@database.invalid/test",
      "postgresql://tester:%00@database.invalid/test",
    ]) {
      expectRejected(url, ambient);
    }

    fakePsql(`
strictEqual(env.PGPASSWORD, "fixture");
strictEqual(env.PGPASSFILE, ${JSON.stringify(devNull)});
strictEqual(env.PGSERVICE, undefined);
strictEqual(env.PGSERVICEFILE, undefined);
strictEqual(env.PGSYSCONFDIR, undefined);
strictEqual(env.PGHOSTADDR, undefined);
strictEqual(env.PGHOST, "database.invalid");
strictEqual(env.PGPORT, "5432");
strictEqual(env.PGUSER, "tester");
strictEqual(env.PGDATABASE, "test");
strictEqual(env.PGSSLCERT, ${JSON.stringify(join(devNull, "postgresql.crt"))});
strictEqual(env.OPENCHARTER_TEST_DB_URL, undefined);
`);
    const result = run(baseUrl, {
      ...ambient,
      PGHOST: "other.invalid",
      PGHOSTADDR: "192.0.2.1",
      PGPORT: "6543",
      PGUSER: "other",
      PGDATABASE: "other",
      PGSYSCONFDIR: temporary,
      PGSSLCERT: join(temporary, "unwanted.crt"),
    });
    expect(result.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
  });

  it.each([
    ["", "require"],
    ["?sslmode=require", "require"],
    ["?sslmode=verify-ca", "verify-ca"],
    ["?%73slmode=verify%2Dfull", "verify-full"],
  ])("preserves TLS mode for query %j", (query, mode) => {
    const root = join(temporary, "ca.pem");
    fakePsql(`
strictEqual(env.PGSSLMODE, ${JSON.stringify(mode)});
strictEqual(env.PGSSLROOTCERT, ${JSON.stringify(root)});
strictEqual(env.PGGSSENCMODE, "disable");
strictEqual(env.PGSSLNEGOTIATION, undefined);
strictEqual(env.PGCONNECT_TIMEOUT, "10");
`);
    const result = run(baseUrl + query, {
      PGSSLROOTCERT: root,
      PGSSLMODE: "disable",
      PGGSSENCMODE: "require",
      PGSSLNEGOTIATION: "direct",
    });
    expect(result.status).toBe(0);
  });

  it("decodes credentials and database names and preserves a single IPv6 TCP target", () => {
    const user = "fixture@δοκιμή";
    const password = "fixture:/@?# +%";
    const database = "test/db=encoded";
    fakePsql(`
strictEqual(env.PGUSER, ${JSON.stringify(user)});
strictEqual(env.PGPASSWORD, ${JSON.stringify(password)});
strictEqual(env.PGDATABASE, ${JSON.stringify(database)});
strictEqual(env.PGHOST, "2001:db8::1");
strictEqual(env.PGPORT, "6543");
`);
    const target = `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@[2001:db8::1]:6543/${encodeURIComponent(database)}`;
    expect(run(target).status).toBe(0);
  });

  it.each([
    "?",
    "?sslmode",
    "?sslmode=",
    "?sslmode=allow",
    "?sslmode=prefer",
    "?sslmode=disable",
    "?sslmode=require&sslmode=require",
    "?sslmode=verify-full&%73slmode=",
    "?sslmode=require&",
    "?sslmode=require;gssencmode=require",
    "?ssl=true",
    "?password=",
    "?user=other",
    "?service=other",
    "?passfile=other",
    "?hostaddr=192.0.2.1",
    "?gssencmode=prefer",
    "?sslrootcert=other",
    "#",
    "#sslmode=disable",
  ])(
    "rejects ambiguous or unsupported URL suffix %j before launching psql",
    (suffix) => {
      expectRejected(baseUrl + suffix);
    },
  );

  it.each([
    "https://tester:fixture@database.invalid/test",
    "postgresql://:fixture@database.invalid/test",
    "postgresql://tester:fixture@database.invalid/",
    "postgresql://tester:fixture@database.invalid/%00",
    "postgresql://tester:fixture@database.invalid:/test",
    "postgresql://tester:fixture@database.invalid:0/test",
    "postgresql://tester:fixture@database.invalid:65536/test",
    "postgresql://tester:fixture@one.invalid,two.invalid/test",
    "postgresql://tester:fixture@,database.invalid/test",
    "postgresql://tester:fixture@%2Ftmp/test",
    "postgresql://tester:fixture@[::1]other.invalid/test",
    "postgresql://tester:fixture@other@database.invalid/test",
    "postgresql://tester:fixture%ZZ@database.invalid/test",
    "postgresql://tester:fixture@database.invalid/%FF",
    "postgresql://tester:fix\nture@database.invalid/test",
  ])("rejects malformed target %j before launching psql", (url) => {
    expectRejected(url);
  });

  it("preserves SQL stdin and suppresses client diagnostics", () => {
    fakePsql(`
process.stdout.write(env.PGPASSWORD);
process.stderr.write(env.PGPASSWORD);
process.exitCode = 1;
`);
    const result = run(baseUrl);
    expect(existsSync(marker)).toBe(true);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Remote database tests failed\.[^\n]*\n$/);
    expect(result.stderr).not.toContain("fixture");
  });
});
