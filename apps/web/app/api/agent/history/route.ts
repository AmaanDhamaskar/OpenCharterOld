import "server-only";

import {
  assistantResponseHeaders,
  checkAssistantPost,
  readAssistantPost,
} from "../../../../lib/agent/post.ts";
import { readAgentHistoryDetail } from "../../../../lib/agent/history/detail/index.ts";
import {
  detailInput,
  pageInput,
} from "../../../../lib/agent/history/discovery/contracts.ts";
import { listAgentHistoryRuns } from "../../../../lib/agent/history/discovery/index.ts";
import { AgentRunError } from "../../../../lib/agent/run/index.ts";
import { z } from "zod";

export const runtime = "nodejs";

const selection = z.discriminatedUnion("kind", [
  pageInput.extend({ kind: z.literal("list") }),
  detailInput.extend({ kind: z.literal("detail") }),
]);
const limit = 1024;

function denied(status: number) {
  return new Response(null, { status, headers: assistantResponseHeaders });
}

export async function POST(request: Request) {
  if (process.env.WEB_AGENT_HISTORY_ENABLED !== "1") return denied(404);
  const transport = checkAssistantPost(request, limit);
  if ("code" in transport) return denied(403);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(95_000)]);
  try {
    const body = await readAssistantPost(
      transport.body,
      signal,
      transport.length,
      limit,
    );
    if (!("input" in body)) return denied(403);
    const parsed = selection.safeParse(body.input);
    if (!parsed.success) return denied(403);
    const { kind, ...input } = parsed.data;
    const result =
      kind === "list"
        ? await listAgentHistoryRuns(input, signal)
        : await readAgentHistoryDetail(input, signal);
    signal.throwIfAborted();
    return Response.json(
      { kind, result },
      { headers: assistantResponseHeaders },
    );
  } catch (error) {
    if (error instanceof AgentRunError) {
      if (error.code === "unauthenticated") return denied(401);
      if (error.code === "invalid_request" || error.code === "forbidden")
        return denied(403);
    }
    return denied(503);
  }
}
