import { spawnSync } from "node:child_process";
import console from "node:console";
import { existsSync } from "node:fs";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";

const operation = process.argv[2];

if (!["migrate", "seed", "test"].includes(operation)) {
  console.error("Expected a database operation: migrate, seed or test.");
  process.exit(1);
}

const script = new URL(`./db/${operation}.sh`, import.meta.url);

if (!existsSync(script)) {
  console.error(
    `Database ${operation} is unavailable until scripts/db/${operation}.sh is added.`,
  );
  process.exit(1);
}

const result = spawnSync(
  "bash",
  [fileURLToPath(script), ...process.argv.slice(3)],
  {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...process.env,
      DO_NOT_TRACK: "1",
      SUPABASE_TELEMETRY_DISABLED: "1",
    },
    stdio: "inherit",
  },
);

if (result.error) {
  console.error(`Could not start the database ${operation} runner.`);
}
process.exitCode = result.status ?? 1;
