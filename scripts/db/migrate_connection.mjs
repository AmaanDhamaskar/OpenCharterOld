import { spawnSync } from "node:child_process";
import { devNull } from "node:os";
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
]);

const requiredTlsModes = new Set(["require", "verify-ca", "verify-full"]);

function connectionEnv(rawUrl) {
  const url = new URL(rawUrl);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    !url.pathname.slice(1) ||
    url.hash
  ) {
    throw new Error("Invalid deployment database URL");
  }

  const env = {
    ...process.env,
    // An ambient service can override PGHOST, PGUSER and the other URL fields.
    PGSERVICE: "",
    // Disable both the ambient password file and the client's default file.
    PGPASSFILE: devNull,
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  delete env.SUPABASE_DB_URL;

  const options = new Set();
  for (const [key, value] of url.searchParams) {
    const variable = parameterEnv.get(key);
    if (!variable)
      throw new Error("Unsupported deployment database URL option");
    if (options.has(key))
      throw new Error("Duplicate deployment database URL option");
    options.add(key);
    env[variable] = value;
  }
  env.PGSSLMODE ??= "require";
  if (!requiredTlsModes.has(env.PGSSLMODE))
    throw new Error("Deployment database connections require TLS");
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
