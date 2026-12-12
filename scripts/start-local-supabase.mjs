import { realpath } from "node:fs/promises";
import { URL } from "node:url";
import console from "node:console";
import {
  publishedPort,
  reportFailure,
  requireEmailConfirmation,
  secureLocalGateway,
  startLocalSupabase,
} from "./local-supabase.mjs";

async function start() {
  const projectId = "opencharter";
  const workdir = await realpath(new URL("../", import.meta.url));
  await startLocalSupabase(workdir, projectId);
  const apiPort = await publishedPort(`supabase_kong_${projectId}`, 8000);
  await secureLocalGateway(projectId, apiPort);
  await requireEmailConfirmation(projectId);
  console.log(
    "Local Supabase started with email confirmation required and gateway request logging disabled.",
  );
}

await start().catch(reportFailure);
