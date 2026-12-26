import "server-only";

import {
  createAgentSupabaseTransport,
  withAgentRunDeadline,
} from "./run/request-transport.ts";

export const agentWorkspaceHeader = "x-opencharter-agent-workspace-entry";

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function isAgentWorkspaceEntry({
  pathname,
  searchParams,
}: {
  pathname: string;
  searchParams: URLSearchParams;
}) {
  // Next can present a segment prefetch with the final .rsc already stripped.
  const pagePath = pathname
    .replace(/\.segments\/.+\.segment(?:\.rsc)?$/u, "")
    .replace(/\.rsc$/u, "")
    .replace(/\/$/u, "");
  const segments = pagePath.slice(1).split("/");
  const [first, second] = segments.slice(0, 2).map(decodeSegment);
  if (segments.length === 1)
    return first === "agent-history" || first === "inbox";
  if (second === "findings") return segments.length <= 3;
  return (
    segments.length === 3 &&
    first === "compliance" &&
    second === "obligations" &&
    segments[2] !== "new" &&
    searchParams.has("mode", "propose")
  );
}

type PageTransport = ReturnType<typeof createAgentSupabaseTransport> & {
  signal: AbortSignal;
};

export function withAgentPageTransport<T>(
  origin: string,
  cancellation: AbortSignal,
  operation: (transport: PageTransport) => Promise<T>,
) {
  return withAgentRunDeadline(cancellation, async ({ signal, check }) => {
    const transport = createAgentSupabaseTransport(origin);
    function checkBeforeFetch() {
      check();
      transport.checkBeforeFetch();
    }

    const result = await operation({
      signal,
      checkBeforeFetch,
      requestFetch: transport.requestFetch,
    });
    checkBeforeFetch();
    return result;
  });
}
