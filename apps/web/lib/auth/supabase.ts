import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { secureAuthCookies, supabaseConfig } from "./config";

export function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: secureAuthCookies(),
  } as const;
}

export const fetchFromSupabase: typeof fetch = (input, init) =>
  fetch(input, { ...init, redirect: "error" });

export async function createSessionClient(signal?: AbortSignal) {
  const config = supabaseConfig();
  if (!config) return null;
  const store = await cookies();
  return createServerClient(config.url, config.key, {
    global: {
      // The vault deadline also opts these reads out of fetch memoization.
      fetch: signal
        ? (input, init) =>
            fetchFromSupabase(input, { ...init, cache: "no-store", signal })
        : fetchFromSupabase,
    },
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => store.getAll(),
      setAll: (updates) => {
        try {
          for (const { name, value, options } of updates)
            store.set(name, value, options);
        } catch {
          // Server components have read-only cookies. The proxy refreshes them before rendering.
        }
      },
    },
  });
}
