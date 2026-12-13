import { spawnSync } from "node:child_process";
import { z } from "zod";

const portSchema = z.number().int().min(1).max(65535);
const environmentSchema = z.strictObject({
  projectId: z.string().regex(/^opencharter-auth-[a-f0-9]{20}$/u),
  workdir: z.string().min(1),
  apiPort: portSchema,
  mailPort: portSchema,
  anonKey: z.string().min(1),
  production: z.literal(true),
  workerPort: z.literal(3401).optional(),
});

function readSettings(): unknown {
  try {
    return JSON.parse(process.env.OPENCHARTER_AUTH_BROWSER ?? "null");
  } catch {
    return null;
  }
}

export function authBrowserSettings() {
  const settings = environmentSchema.safeParse(readSettings());
  if (!settings.success)
    throw new Error("Run pnpm test:e2e:auth to provision browser fixtures");

  const {
    projectId,
    workdir,
    apiPort,
    mailPort,
    anonKey,
    production,
    workerPort,
  } = settings.data;
  return {
    projectId,
    workdir,
    api: `http://127.0.0.1:${apiPort}`,
    mail: `http://127.0.0.1:${mailPort}`,
    anonKey,
    production,
    worker:
      workerPort === undefined ? undefined : `http://127.0.0.1:${workerPort}`,
  };
}

function readDocker(args: string[], input?: string): string | null {
  const result = spawnSync("docker", args, {
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: 20_000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

export function localAuthEnvironment() {
  const { api, mail, projectId, workdir } = authBrowserSettings();
  const dbContainer = readDocker([
    "inspect",
    "--type=container",
    "--format",
    '{{if .State.Running}}{{.Id}} {{index .Config.Labels "com.supabase.cli.project"}} {{index .Config.Labels "com.supabase.cli.workdir"}}{{end}}',
    `supabase_db_${projectId}`,
  ]);
  const containerId = dbContainer?.slice(0, 64);
  if (
    !containerId ||
    !/^[a-f0-9]{64}$/u.test(containerId) ||
    dbContainer !== `${containerId} ${projectId} ${workdir}`
  ) {
    throw new Error("The disposable browser database is unavailable");
  }

  return {
    api,
    mail,
    query(sql: string) {
      const data = readDocker(
        [
          "exec",
          "-i",
          containerId,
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
        throw new Error("Could not create a disposable auth fixture");
      return data;
    },
  };
}
