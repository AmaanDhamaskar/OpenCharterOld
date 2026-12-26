import {
  financingQuestionMode,
  isAgentWorkspaceEntry,
  isFinancingQuestionEntry,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
} from "../../../../lib/agent/workspace-entry.ts";
import { appOrigin } from "../../../../lib/auth/config.ts";
import { clearPendingInvitation } from "../../../../lib/auth/invitation-token.ts";
import { signOutSession } from "../../../../lib/auth/sign-out.ts";

const noStore = { "Cache-Control": "private, no-store" };

function workspaceEntry(headers: Headers, origin: URL) {
  // Only use the document referrer on a browser-controlled, same-origin form
  // navigation. A script request or missing page context uses the Agent guard.
  if (
    headers.get("Sec-Fetch-Site") !== "same-origin" ||
    headers.get("Sec-Fetch-Mode") !== "navigate" ||
    headers.get("Sec-Fetch-Dest") !== "document"
  ) {
    return null;
  }
  const page = URL.parse(headers.get("Referer") ?? "");
  if (page?.origin !== origin.origin || page.pathname === "/") return null;
  if (isFinancingQuestionEntry(page.pathname)) {
    return financingQuestionMode() === "offline" ? offlineQuestionEntry : null;
  }
  return isAgentWorkspaceEntry(page) ? null : sharedWorkspaceEntry;
}

export async function POST(request: Request) {
  const origin = appOrigin();
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  void request.body?.cancel().catch(() => {});
  if (!origin) return new Response(null, { status: 503, headers: noStore });
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return new Response(null, { status: 403, headers: noStore });
  }

  await signOutSession(workspaceEntry(request.headers, origin));
  await clearPendingInvitation();
  return new Response(null, {
    status: 303,
    headers: { ...noStore, Location: new URL("/sign-in", origin).href },
  });
}
