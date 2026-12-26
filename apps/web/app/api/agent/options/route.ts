import "server-only";

import { assistantOptionsResponseSchema } from "../../../../lib/agent/options-response.ts";
import { readAssistantOptions } from "../../../../lib/agent/options.ts";
import { assistantResponseHeaders } from "../../../../lib/agent/post.ts";
import { AgentRunError } from "../../../../lib/agent/run/index.ts";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const headers = assistantResponseHeaders;
  try {
    const workspaces = await readAssistantOptions(request.signal);
    return Response.json(assistantOptionsResponseSchema.parse({ workspaces }), {
      headers,
    });
  } catch (error) {
    const code = error instanceof AgentRunError ? error.code : "unavailable";
    const status =
      code === "unauthenticated" ? 401 : code === "forbidden" ? 403 : 503;
    return Response.json({ code }, { status, headers });
  }
}
