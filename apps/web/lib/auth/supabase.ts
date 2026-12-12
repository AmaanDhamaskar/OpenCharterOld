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

export async function createSessionClient() {
  const config = supabaseConfig();
  if (!config) return null;
  const store = await cookies();
  return createServerClient(config.url, config.key, {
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
