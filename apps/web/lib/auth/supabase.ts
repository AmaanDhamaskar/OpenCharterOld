import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { secureAuthCookies, supabaseConfig } from "./config.ts";

export function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: secureAuthCookies(),
  } as const;
}

export const fetchFromSupabase: typeof fetch = (input, init) =>
  fetch(input, { ...init, redirect: "error" });

export async function createSessionClient(
  signal?: AbortSignal,
  checkBeforeFetch?: () => void,
  requestFetch?: typeof fetch,
) {
  const config = supabaseConfig();
  if (!config) return null;
  const store = await cookies();
  const scopedFetch: typeof fetch = (input, init) => {
    const options: RequestInit = {
      ...init,
      cache: "no-store",
      redirect: "error",
      ...(signal && { signal }),
    };
    checkBeforeFetch?.();
    return (requestFetch ?? fetch)(input, options);
  };
  return createServerClient(config.url, config.key, {
    global: {
      // Deadline-bound and dedicated transports bypass fetch memoization.
      fetch:
        signal || checkBeforeFetch || requestFetch
          ? scopedFetch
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
