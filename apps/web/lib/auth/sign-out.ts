import "server-only";

import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import {
  AgentRunError,
  createAgentSupabaseTransport,
  withAgentRunDeadline,
} from "../agent/run/request-transport.ts";
import {
  financingQuestionMode,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
} from "../agent/workspace-entry.ts";
import { supabaseConfig } from "./config.ts";
import { authCookieOptions, fetchFromSupabase } from "./supabase.ts";

const authStorageKey = /^sb-(?:[a-z0-9_-]+|\[[0-9a-f:]+\])-auth-token/u;
const authCookieSuffix =
  /^(?:-user|-code-verifier|-flows-code-verifier|-flow-[A-Za-z0-9_-]{8,64}-code-verifier)?(?:\.\d+)?$/u;

function isAuthCookie(name: string, configuredKey?: string) {
  const storageKey = configuredKey ?? authStorageKey.exec(name)?.[0];
  return (
    storageKey !== undefined &&
    name.startsWith(storageKey) &&
    authCookieSuffix.test(name.slice(storageKey.length))
  );
}

function signOutTransport(origin: string, entry: string | null) {
  if (entry === sharedWorkspaceEntry)
    return { requestFetch: fetchFromSupabase, checkBeforeFetch() {} };

  if (entry === offlineQuestionEntry && financingQuestionMode() === "offline") {
    return {
      requestFetch: createStandaloneSupabaseFetch(origin),
      checkBeforeFetch() {
        if (
          financingQuestionMode() !== "offline" ||
          process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0"
        ) {
          throw new AgentRunError("unavailable");
        }
      },
    };
  }

  return createAgentSupabaseTransport(origin);
}

export async function signOutSession(entry: string | null) {
  const config = supabaseConfig();
  const cancellation = new AbortController();
  let cookieStore: ReturnType<typeof cookies> | undefined;
  try {
    if (config) {
      await withAgentRunDeadline(
        cancellation.signal,
        async ({ signal, check }) => {
          const { requestFetch, checkBeforeFetch } = signOutTransport(
            config.url,
            entry,
          );
          function checkTransport() {
            try {
              check();
              checkBeforeFetch();
            } catch (error) {
              // End the action even if Auth schedules a refresh retry.
              cancellation.abort();
              throw error;
            }
          }

          checkTransport();
          cookieStore = cookies();
          const store = await cookieStore;
          checkTransport();
          const requestCookies = store.getAll();
          const localLogout = config.url + "/auth/v1/logout?scope=local";
          const client = createServerClient(config.url, config.key, {
            cookieOptions: authCookieOptions(),
            cookies: {
              getAll: () => requestCookies,
              // Refresh tokens stay inside this client, including after a timeout.
              setAll() {},
            },
            global: {
              async fetch(input, init) {
                checkTransport();
                const logout = input === localLogout && init?.method === "POST";
                const response = await requestFetch(input, {
                  ...init,
                  // The pinned Auth SDK sends a bodyless JSON POST to this endpoint.
                  ...(entry !== sharedWorkspaceEntry &&
                    logout &&
                    init?.body === undefined && { body: "{}" }),
                  cache: "no-store",
                  redirect: "error",
                  signal,
                }).catch((error: unknown) => {
                  cancellation.abort();
                  throw error;
                });
                try {
                  checkTransport();
                } catch (error) {
                  void response.body?.cancel().catch(() => {});
                  throw error;
                }
                // Auth ignores successful logout bodies.
                if (logout && response.ok)
                  void response.body?.cancel().catch(() => {});
                return response;
              },
            },
          });
          await client.auth.signOut({ scope: "local" });
          checkTransport();
        },
      );
    }
  } catch {
    // Remote revocation is best effort. Local cookie removal still applies.
  }

  // Match the pinned SDK's default storage key and its SSR cookie variants.
  const storageKey = config
    ? `sb-${new URL(config.url).hostname.split(".")[0]}-auth-token`
    : undefined;
  const store = await (cookieStore ?? cookies());
  for (const { name } of store.getAll()) {
    if (isAuthCookie(name, storageKey)) {
      store.set(name, "", {
        ...authCookieOptions(),
        path: "/",
        maxAge: 0,
      });
    }
  }
}
