import "server-only";

import { readAssistantOptions } from "../../../../lib/agent/options";
import { assistantResponseHeaders } from "../../../../lib/agent/post";
import { AgentRunError } from "../../../../lib/agent/run";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const headers = assistantResponseHeaders;
  try {
    const workspaces = await readAssistantOptions(request.signal);
    return Response.json({ workspaces }, { headers });
  } catch (error) {
    const code = error instanceof AgentRunError ? error.code : "unavailable";
    const status =
      code === "unauthenticated" ? 401 : code === "forbidden" ? 403 : 503;
    return Response.json({ code }, { status, headers });
  }
}
