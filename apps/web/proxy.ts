import { randomBytes } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { AgentRunError } from "./lib/agent/run/request-transport.ts";
import {
  agentWorkspaceHeader,
  financingQuestionMode,
  isAgentWorkspaceEntry,
  isFinancingQuestionEntry,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
  withAgentPageTransport,
} from "./lib/agent/workspace-entry.ts";
import { supabaseConfig } from "./lib/auth/config.ts";
import { authCookieOptions, fetchFromSupabase } from "./lib/auth/supabase.ts";

export async function proxy(request: NextRequest) {
  const nonce = randomBytes(16).toString("base64");
  const isDevelopment = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${isDevelopment ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const question = isFinancingQuestionEntry(request.nextUrl.pathname);
  const questionMode = question ? financingQuestionMode() : undefined;
  const guarded = question || isAgentWorkspaceEntry(request.nextUrl);
  // Overwrite any incoming marker before handing the request to the layout.
  const entry = guarded ? "1" : sharedWorkspaceEntry;
  request.headers.set(
    agentWorkspaceHeader,
    questionMode === "offline" ? offlineQuestionEntry : entry,
  );

  // Next.js reads the request policy to nonce its scripts in the rendered document.
  request.headers.set("Content-Security-Policy", policy);
  function nextResponse() {
    const response = NextResponse.next({
      request: { headers: request.headers },
    });
    response.headers.set("Content-Security-Policy", policy);
    return response;
  }

  const config = supabaseConfig();
  let response = nextResponse();
  if (!config) return response;
  const { url, key } = config;

  function sessionClient(
    fetch: typeof globalThis.fetch,
    mayUpdateCookies?: () => boolean,
  ) {
    return createServerClient(url, key, {
      global: { fetch },
      cookieOptions: authCookieOptions(),
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (updates, headers) => {
          if (mayUpdateCookies && !mayUpdateCookies()) return;
          for (const { name, value } of updates)
            request.cookies.set(name, value);
          response = nextResponse();
          for (const { name, value, options } of updates)
            response.cookies.set(name, value, options);
          for (const [name, value] of Object.entries(headers))
            response.headers.set(name, value);
        },
      },
    });
  }

  if (!guarded) {
    await sessionClient(fetchFromSupabase).auth.getClaims();
    return response;
  }

  try {
    return await withAgentPageTransport(
      url,
      request.signal,
      async ({ signal, checkBeforeFetch, requestFetch }) => {
        let refusedCookieUpdate = false;
        function checkSession() {
          checkBeforeFetch();
          if (refusedCookieUpdate) throw new AgentRunError("unavailable");
        }

        function mayUpdateCookies() {
          try {
            checkSession();
            return true;
          } catch {
            // Auth handles cookie changes in an asynchronous subscriber.
            refusedCookieUpdate = true;
            return false;
          }
        }

        const scopedFetch: typeof fetch = (input, init) => {
          checkSession();
          return requestFetch(input, {
            ...init,
            signal,
            redirect: "error",
            cache: "no-store",
          });
        };
        // Verify with Auth directly so verification and refresh use the same transport.
        await sessionClient(scopedFetch, mayUpdateCookies).auth.getUser();
        checkSession();
        return response;
      },
      questionMode,
    );
  } catch {
    const message =
      questionMode === "offline"
        ? "Financing question unavailable."
        : "Agent page unavailable.";
    return new NextResponse(message, {
      status: 503,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": policy,
      },
    });
  }
}

export const config = {
  matcher: [
    "/((?!api/|auth/confirm|_next/|favicon.ico|.*\\.(?!rsc$|segment$)[a-zA-Z0-9]+$).*)",
    "/agent-history",
    "/inbox",
    "/equity/simulator/question",
    "/:workspace/findings/:rowId?",
    "/compliance/obligations/:obligationId",
  ],
};
