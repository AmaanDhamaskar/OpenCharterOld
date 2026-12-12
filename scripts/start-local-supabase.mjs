import { realpath } from "node:fs/promises";
import { URL } from "node:url";
import console from "node:console";
import process from "node:process";
import {
  startDevelopmentSupabase,
  withDevelopmentStartupLock,
} from "./development-supabase.mjs";
import {
  reportFailure,
  requireEmailConfirmation,
  secureLocalGateway,
} from "./local-supabase.mjs";

async function start() {
  const args = process.argv.slice(2);
  const adoptRetainedVolume =
    args.length === 1 && args[0] === "--adopt-retained-volume";
  if (args.length && !adoptRetainedVolume)
    throw new Error("Usage: pnpm db:start [--adopt-retained-volume].");
  const projectId = "opencharter";
  const workdir = await realpath(new URL("../", import.meta.url));
  await withDevelopmentStartupLock(workdir, async () => {
    const apiPort = await startDevelopmentSupabase(workdir, projectId, {
      adoptRetainedVolume,
    });
    await secureLocalGateway(projectId, apiPort);
    await requireEmailConfirmation(projectId);
  });
  console.log(
    "Local Supabase started on loopback with email confirmation required and gateway request logging disabled.",
  );
}

await start().catch(reportFailure);
