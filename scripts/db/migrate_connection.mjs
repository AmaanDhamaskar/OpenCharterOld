import { spawnSync } from "node:child_process";
import process from "node:process";
import { URL } from "node:url";

const parameterEnv = new Map([
  ["application_name", "PGAPPNAME"],
  ["connect_timeout", "PGCONNECT_TIMEOUT"],
  ["sslmode", "PGSSLMODE"],
  ["sslcert", "PGSSLCERT"],
  ["sslkey", "PGSSLKEY"],
  ["sslpassword", "PGSSLPASSWORD"],
  ["sslrootcert", "PGSSLROOTCERT"],
  ["passfile", "PGPASSFILE"],
]);

function connectionEnv(rawUrl) {
  const url = new URL(rawUrl);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.pathname.slice(1) ||
    url.hash
  ) {
    throw new Error("Invalid deployment database URL");
  }

  const env = {
    ...process.env,
    // An ambient service can override PGHOST, PGUSER and the other URL fields.
    PGSERVICE: "",
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  delete env.SUPABASE_DB_URL;

  for (const [key, value] of url.searchParams) {
    const variable = parameterEnv.get(key);
    if (!variable)
      throw new Error("Unsupported deployment database URL option");
    env[variable] = value;
  }
  return env;
}

try {
  const [cli, ...args] = process.argv.slice(2);
  const result = spawnSync(
    cli,
    [
      ...args,
      "db",
      "push",
      "--remote=postgresql:///",
      "--yes",
      "--skip-vault",
      "--agent=no",
    ],
    {
      env: connectionEnv(process.env.SUPABASE_DB_URL),
      stdio: "ignore",
    },
  );
  if (result.status === 0)
    process.stdout.write("Database migrations are up to date.\n");
  process.exitCode = result.status ?? 1;
} catch {
  // The shell runner reports a generic error. URL parsing errors can contain the input.
  process.exitCode = 1;
}
