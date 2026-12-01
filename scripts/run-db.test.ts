import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

describe("database command dispatcher", () => {
  let directory: string;
  let runner: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "opencharter-db-test-"));
    runner = join(directory, "scripts", "run-db.mjs");
    mkdirSync(join(directory, "scripts", "db"), { recursive: true });
    copyFileSync(
      fileURLToPath(new URL("./run-db.mjs", import.meta.url)),
      runner,
    );
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("fails explicitly when the requested suite is unavailable", () => {
    const result = spawnSync(process.execPath, [runner, "test"], {
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("scripts/db/test.sh");
  });

  it("runs the supplied script from the workspace root and propagates its exit status", () => {
    writeFileSync(
      join(directory, "scripts", "db", "migrate.sh"),
      [
        "set -eu",
        '[[ "$PWD" = "$(cd "$(dirname "$0")/../.." && pwd)" ]]',
        '[[ "$1" = "--example flag" ]]',
        '[[ "$DO_NOT_TRACK" = 1 && "$SUPABASE_TELEMETRY_DISABLED" = 1 ]]',
        "exit 19",
      ].join("\n"),
    );

    const result = spawnSync(
      process.execPath,
      [runner, "migrate", "--example flag"],
      {
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(19);
  });
});
