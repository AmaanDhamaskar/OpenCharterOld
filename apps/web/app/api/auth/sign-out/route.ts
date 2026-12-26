import {
  financingQuestionMode,
  isFinancingQuestionEntry,
  offlineQuestionEntry,
} from "../../../../lib/agent/workspace-entry.ts";
import { appOrigin } from "../../../../lib/auth/config.ts";
import { clearPendingInvitation } from "../../../../lib/auth/invitation-token.ts";
import { signOutSession } from "../../../../lib/auth/sign-out.ts";

const noStore = { "Cache-Control": "private, no-store" };

function workspaceEntry(headers: Headers, origin: URL) {
  // The server must select offline mode before document provenance can
  // authorize the isolated callback. All other submissions use the Agent guard.
  if (
    financingQuestionMode() !== "offline" ||
    headers.get("Sec-Fetch-Site") !== "same-origin" ||
    headers.get("Sec-Fetch-Mode") !== "navigate" ||
    headers.get("Sec-Fetch-Dest") !== "document"
  ) {
    return null;
  }
  const page = URL.parse(headers.get("Referer") ?? "");
  if (page?.origin !== origin.origin) return null;
  return isFinancingQuestionEntry(page.pathname) ? offlineQuestionEntry : null;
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
