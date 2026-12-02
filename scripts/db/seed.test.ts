import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const runner = fileURLToPath(new URL("seed.sh", import.meta.url));

describe("local demo seed runner", () => {
  let directory: string;
  let trace: string;
  let sql: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "opencharter-demo-test-"));
    trace = join(directory, "docker-trace");
    sql = join(directory, "seed-sql");
    writeFileSync(trace, "");
    writeFileSync(
      join(directory, "docker"),
      [
        "#!/usr/bin/env bash",
        "set -eu",
        'printf "%s\\n" "$*" >> "$DEMO_TEST_TRACE"',
        'case "$1" in',
        '  context) printf "%s\\n" "$DEMO_TEST_SOCKET" ;;',
        "  --host)",
        '    [[ "$2" = unix:///test/docker.sock ]]',
        '    case "$3" in',
        '      inspect) printf "%s\\n" "$DEMO_TEST_CONTAINER" ;;',
        "      exec)",
        '        cat > "$DEMO_TEST_SQL"',
        '        if [[ "$DEMO_TEST_FAIL_EXEC" = 1 ]]; then',
        '          echo "unredacted database diagnostic" >&2',
        "          exit 1",
        "        fi",
        "        ;;",
        "      *) exit 1 ;;",
        "    esac",
        "    ;;",
        "  *) exit 1 ;;",
        "esac",
      ].join("\n"),
      { mode: 0o755 },
    );
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  function run(args: string[], env: NodeJS.ProcessEnv = {}) {
    return spawnSync("bash", [runner, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        DOCKER_HOST: "",
        DOCKER_CONTEXT: "",
        OPENCHARTER_LOCAL_PROJECT_ID: "",
        DEMO_TEST_TRACE: trace,
        DEMO_TEST_SQL: sql,
        DEMO_TEST_SOCKET: "unix:///test/docker.sock",
        DEMO_TEST_CONTAINER: `${"a".repeat(64)} true opencharter`,
        DEMO_TEST_FAIL_EXEC: "0",
        ...env,
      },
    });
  }

  it("rejects remote arguments and socket endpoints before container access", () => {
    expect(run(["--remote"]).status).toBe(2);
    expect(readFileSync(trace, "utf8")).toBe("");
    expect(run([], { DOCKER_HOST: "ssh://demo.invalid" }).status).toBe(1);
    expect(readFileSync(trace, "utf8")).toBe("");
    expect(
      run([], { DEMO_TEST_SOCKET: "tcp://demo.invalid:2376" }).status,
    ).toBe(1);
    expect(readFileSync(trace, "utf8")).not.toMatch(/--host/);
  });

  it("rejects a stopped container or a mismatched Supabase project label", () => {
    expect(
      run([], { DEMO_TEST_CONTAINER: `${"a".repeat(64)} false opencharter` })
        .status,
    ).toBe(1);
    expect(
      run([], { DEMO_TEST_CONTAINER: `${"a".repeat(64)} true another-project` })
        .status,
    ).toBe(1);
    expect(readFileSync(trace, "utf8")).not.toMatch(/exec -i/);
  });

  it("commits the seed through the selected container's Unix socket", () => {
    const result = run([], {
      OPENCHARTER_LOCAL_PROJECT_ID: "another-project",
      DEMO_TEST_CONTAINER: `${"a".repeat(64)} true another-project`,
      SUPABASE_DB_URL: "postgresql://demo.invalid/postgres",
      OPENCHARTER_TEST_DB_URL: "postgresql://demo.invalid/postgres",
    });

    expect(result.status).toBe(0);
    expect(readFileSync(trace, "utf8")).toContain(
      "supabase_db_another-project",
    );
    expect(readFileSync(trace, "utf8")).toContain(
      `exec -i ${"a".repeat(64)} psql -Xq -v ON_ERROR_STOP=1 -h /var/run/postgresql -U postgres -d postgres`,
    );
    expect(readFileSync(trace, "utf8")).not.toMatch(/demo\.invalid/);
    expect(readFileSync(sql, "utf8")).toMatch(/commit;\s*$/);
  });

  it("rolls back in check mode and suppresses database diagnostics on failure", () => {
    expect(run(["--check"]).status).toBe(0);
    expect(readFileSync(sql, "utf8")).toMatch(/rollback;\s*$/);

    const result = run(["--check"], { DEMO_TEST_FAIL_EXEC: "1" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Demo seed failed");
    expect(result.stderr).not.toContain("unredacted database diagnostic");
  });
});
