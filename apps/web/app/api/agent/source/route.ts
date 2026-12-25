import "server-only";

import { z } from "zod";
import {
  assistantResponseHeaders,
  checkAssistantPost,
  readAssistantPost,
} from "../../../../lib/agent/post.ts";
import {
  openAgentRunSession,
  withAgentRunDeadline,
} from "../../../../lib/agent/run/index.ts";
import { findAssistantRelease } from "../../../../lib/agent/source/handoff.ts";
import { readAssistantSource } from "../../../../lib/agent/source/index.ts";
import {
  assistantResultReference,
  citationLocator,
} from "../../../../lib/agent/source/protocol.ts";

export const runtime = "nodejs";

const limit = 2048;
const submission = z.strictObject({
  reference: assistantResultReference,
  locator: citationLocator,
});
const statuses = {
  forbidden: 403,
  invalid_request: 400,
  too_large: 413,
  unsupported_format: 415,
  unavailable: 503,
} as const;

export async function POST(request: Request) {
  function fail(code: keyof typeof statuses) {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
    return Response.json(
      { code },
      { status: statuses[code], headers: assistantResponseHeaders },
    );
  }

  const boundary = checkAssistantPost(request, limit);
  if (boundary.code) return fail(boundary.code);

  const unavailable = () =>
    Response.json(
      { code: "unavailable" },
      { status: 404, headers: assistantResponseHeaders },
    );

  try {
    return await withAgentRunDeadline(request.signal, async (activity) => {
      const body = await readAssistantPost(
        boundary.body,
        activity.signal,
        boundary.length,
        limit,
      );
      activity.check();
      if (body.code) return fail(body.code);
      const parsed = submission.safeParse(body.input);
      if (!parsed.success) return fail("invalid_request");

      const session = await openAgentRunSession(activity);
      const { reference, locator } = parsed.data;
      const released = findAssistantRelease(reference, session);
      if (!released) return unavailable();

      const source = await readAssistantSource(
        {
          request: released.request,
          result: released.result,
          bearer: session.bearer,
        },
        locator,
        activity.signal,
      );
      activity.check();
      return source && released.isLive() && session.expiry > Date.now()
        ? Response.json(source, { headers: assistantResponseHeaders })
        : unavailable();
    });
  } catch {
    return unavailable();
  }
}
