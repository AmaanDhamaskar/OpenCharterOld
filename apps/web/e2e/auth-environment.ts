import { spawnSync } from "node:child_process";

function readLocal(
  command: string,
  args: string[],
  input?: string,
): string | null {
  const result = spawnSync(command, args, {
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: 20_000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function publishedPort(container: string, internal: number): number | null {
  const bindings = readLocal("docker", ["port", container, `${internal}/tcp`]);
  const match = bindings?.match(/^(?:0\.0\.0\.0|127\.0\.0\.1):([0-9]+)$/mu);
  return match ? Number(match[1]) : null;
}

export function localAuthEnvironment() {
  const explicit = process.env.OPENCHARTER_LOCAL_PROJECT_ID;
  const project = explicit ?? "opencharter";
  if (!/^[a-zA-Z0-9_-]+$/u.test(project))
    throw new Error("Invalid local Supabase project ID");
  const socket =
    (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST) ||
    readLocal("docker", [
      "context",
      "inspect",
      "--format",
      "{{.Endpoints.docker.Host}}",
    ]);
  if (!socket?.startsWith("unix://")) {
    if (explicit)
      throw new Error("Auth fixtures require a local Docker socket");
    return null;
  }
  const dbContainer = `supabase_db_${project}`;
  if (!publishedPort(dbContainer, 5432)) {
    if (explicit)
      throw new Error(
        "Start the selected local Supabase project for auth tests",
      );
    return null;
  }

  const apiPort = publishedPort(`supabase_kong_${project}`, 8000);
  const mailPort = publishedPort(`supabase_inbucket_${project}`, 8025);
  const smtpPort = publishedPort(`supabase_inbucket_${project}`, 1025);
  if (!apiPort || !mailPort || !smtpPort)
    throw new Error("Auth tests require local Supabase Auth and Mailpit SMTP");
  const api = `http://127.0.0.1:${apiPort}`;
  const status = readLocal("pnpm", [
    "exec",
    "supabase",
    "status",
    "--workdir",
    process.env.OPENCHARTER_LOCAL_PROJECT_DIR ?? ".",
    "--output",
    "json",
    "--agent=no",
  ]);
  let anonKey: unknown;
  try {
    const parsed = JSON.parse(status ?? "null");
    if (parsed?.API_URL === api) anonKey = parsed.ANON_KEY;
  } catch {
    // Suppress the CLI output because it also contains privileged local credentials.
  }
  if (typeof anonKey !== "string" || !anonKey)
    throw new Error(
      "Could not read the selected local Supabase public API key",
    );

  return {
    api,
    anonKey,
    smtpPort,
    mail: `http://127.0.0.1:${mailPort}`,
    query(sql: string) {
      const data = readLocal(
        "docker",
        [
          "exec",
          "-i",
          dbContainer,
          "psql",
          "-XqAt",
          "-v",
          "ON_ERROR_STOP=1",
          "-h",
          "/var/run/postgresql",
          "-U",
          "postgres",
          "-d",
          "postgres",
        ],
        sql,
      );
      if (data === null)
        throw new Error("Could not create a local auth fixture");
      return data;
    },
  };
}
