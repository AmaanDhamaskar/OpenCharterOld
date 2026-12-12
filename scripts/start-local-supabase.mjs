import { realpath } from "node:fs/promises";
import { URL } from "node:url";
import console from "node:console";
import { startDevelopmentSupabase } from "./development-supabase.mjs";
import {
  reportFailure,
  requireEmailConfirmation,
  secureLocalGateway,
} from "./local-supabase.mjs";

async function start() {
  const projectId = "opencharter";
  const workdir = await realpath(new URL("../", import.meta.url));
  const apiPort = await startDevelopmentSupabase(workdir, projectId);
  await secureLocalGateway(projectId, apiPort);
  await requireEmailConfirmation(projectId);
  console.log(
    "Local Supabase started on loopback with email confirmation required and gateway request logging disabled.",
  );
}

await start().catch(reportFailure);
