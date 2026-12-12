import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const runner = fileURLToPath(new URL("seed.sh", import.meta.url));
const seedFile = "seed-lumen-labs.sql";
const checkFile = "seed-lumen-labs-check.sql";

describe("local demo seed runner", () => {
  let directory: string;
  let runnerCopy: string;
  let trace: string;
  let sql: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "opencharter-demo-test-"));
    runnerCopy = join(directory, "scripts", "db", "seed.sh");
    trace = join(directory, "docker-trace");
    sql = join(directory, "seed-sql");
    mkdirSync(join(directory, "scripts", "db"), { recursive: true });
    mkdirSync(join(directory, "supabase"));
    copyFileSync(runner, runnerCopy);
    for (const file of [seedFile, checkFile]) {
      copyFileSync(
        new URL(`../../supabase/${file}`, import.meta.url),
        inputPath(file),
      );
    }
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
        String.raw`        sed -n 's/^\\echo //p' "$DEMO_TEST_SQL"`,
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

  function inputPath(file: string) {
    return join(directory, "supabase", file);
  }

  function run(args: string[], env: NodeJS.ProcessEnv = {}) {
    return spawnSync("bash", [runnerCopy, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        DOCKER_HOST: "",
        DOCKER_CONTEXT: "",
        OPENCHARTER_LOCAL_PROJECT_ID: "",
        DEMO_TEST_ORIGINAL_PATH: process.env.PATH,
        DEMO_TEST_TRACE: trace,
        DEMO_TEST_SQL: sql,
        DEMO_TEST_SOCKET: "unix:///test/docker.sock",
        DEMO_TEST_CONTAINER: `${"a".repeat(64)} true opencharter`,
        DEMO_TEST_FAIL_EXEC: "0",
        ...env,
      },
    });
  }

  describe.each([
    { file: seedFile, mode: "seed", args: [] },
    { file: seedFile, mode: "check", args: ["--check"] },
    { file: checkFile, mode: "check", args: ["--check"] },
  ])("required $file in $mode mode", ({ file, args }) => {
    function expectInputFailure() {
      const result = run(args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`supabase/${file}`);
      expect(result.stdout).toBe("");
      expect(readFileSync(trace, "utf8")).toBe("");
      expect(existsSync(sql)).toBe(false);
    }

    it("fails before opening a database connection when missing", () => {
      rmSync(inputPath(file));
      expectInputFailure();
    });

    it.each(["", " \t\n"])(
      "fails before connecting for empty SQL %j",
      (contents) => {
        writeFileSync(inputPath(file), contents);
        expectInputFailure();
      },
    );

    it.skipIf(process.getuid?.() === 0)(
      "fails before connecting when unreadable",
      () => {
        chmodSync(inputPath(file), 0o000);
        expectInputFailure();
      },
    );

    it("fails before connecting when the read returns partial SQL and an error", () => {
      writeFileSync(
        join(directory, "cat"),
        [
          "#!/usr/bin/env bash",
          `if [[ "\${!#}" == supabase/${file} ]]; then`,
          '  printf "%s\\n" "select 1;"',
          "  exit 1",
          "fi",
          'PATH="$DEMO_TEST_ORIGINAL_PATH" exec cat "$@"',
        ].join("\n"),
        { mode: 0o755 },
      );
      expectInputFailure();
    });
  });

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
    rmSync(inputPath(checkFile));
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
    const check = run(["--check"]);
    expect(check.status).toBe(0);
    expect(check.stdout).toBe(
      "Lumen Labs demo checks passed. Changes were rolled back.\n",
    );
    const transaction = readFileSync(sql, "utf8");
    expect(transaction).toContain("create function pg_temp.seed_lumen_labs()");
    expect(transaction).toContain("create function pg_temp.require_demo(");
    expect(transaction).toMatch(
      /\\echo opencharter_demo_checks_completed\nrollback;\s*$/,
    );

    const result = run(["--check"], { DEMO_TEST_FAIL_EXEC: "1" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Demo seed failed");
    expect(result.stderr).not.toContain("unredacted database diagnostic");
  });

  function expectIncompleteChecks(contents: string) {
    writeFileSync(inputPath(checkFile), contents);
    const result = run(["--check"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Demo checks did not complete");
    expect(readFileSync(sql, "utf8")).toMatch(/rollback;\s*$/);
  }

  it("fails when check SQL contains only a comment", () => {
    expectIncompleteChecks("-- Demo checks missing.\n");
  });

  it("fails when check SQL ends after the helper definition", () => {
    const contents = readFileSync(inputPath(checkFile), "utf8");
    const [helperDefinition] = contents.split("\n\n", 1);
    expect(helperDefinition).toMatch(/\n\$\$;$/);
    expectIncompleteChecks(`${helperDefinition}\n`);
  });
});
