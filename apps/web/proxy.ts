import { randomBytes } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "./lib/auth/config";
import { authCookieOptions, fetchFromSupabase } from "./lib/auth/supabase";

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

  const client = createServerClient(config.url, config.key, {
    global: { fetch: fetchFromSupabase },
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (updates, headers) => {
        for (const { name, value } of updates) request.cookies.set(name, value);
        response = nextResponse();
        for (const { name, value, options } of updates)
          response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers))
          response.headers.set(name, value);
      },
    },
  });
  await client.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/((?!api/|auth/confirm|_next/|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
