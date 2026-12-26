import { spawnSync } from "node:child_process";
import { z } from "zod";
import {
  browserDatabaseCommand,
  inspectBrowserDatabase,
} from "../../../scripts/auth-browser-database.mjs";

const portSchema = z.number().int().min(1).max(65535);
const environmentSchema = z
  .strictObject({
    projectId: z.string().regex(/^opencharter-auth-[a-f0-9]{20}$/u),
    workdir: z.string().min(1),
    apiPort: portSchema,
    mailPort: portSchema,
    anonKey: z.string().min(1),
    production: z.literal(true),
    workerPort: z.literal(3401),
    withVault: z.boolean(),
    holderFixture: z.strictObject({
      companyId: z.uuidv4(),
      documentId: z.uuidv4(),
      versionId: z.uuidv4(),
      laterVersionId: z.uuidv4(),
    }),
    agentFixture: z.strictObject({
      companyId: z.uuidv4(),
      documentId: z.uuidv4(),
      versionId: z.uuidv4(),
      closure: z.strictObject({
        documentId: z.uuidv4(),
        versionId: z.uuidv4(),
        otherDocumentId: z.uuidv4(),
      }),
    }),
    extractionCompanyId: z.uuidv4().optional(),
  })
  .refine(
    ({ extractionCompanyId, withVault }) => !extractionCompanyId || withVault,
  );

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
    withVault,
    holderFixture,
    agentFixture,
    extractionCompanyId,
  } = settings.data;
  return {
    projectId,
    workdir,
    api: `http://127.0.0.1:${apiPort}`,
    mail: `http://127.0.0.1:${mailPort}`,
    anonKey,
    production,
    withVault,
    holderFixture,
    agentFixture,
    extractionCompanyId,
    worker: `http://127.0.0.1:${workerPort}`,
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
  const command = browserDatabaseCommand(
    readDocker(inspectBrowserDatabase(projectId)),
    projectId,
    workdir,
  );

  return {
    api,
    mail,
    query(sql: string) {
      const data = readDocker(command, sql);
      if (data === null)
        throw new Error("Could not create a disposable auth fixture");
      return data;
    },
  };
}
