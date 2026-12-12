import "server-only";
import { z } from "zod";

const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const webOrigin = z
  .url()
  .transform((value) => new URL(value))
  .refine(
    (url) =>
      (url.protocol === "https:" ||
        (url.protocol === "http:" && loopbackHosts.has(url.hostname))) &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === "",
  );

export function appOrigin(): URL | null {
  const result = webOrigin.safeParse(process.env.APP_URL);
  return result.success ? result.data : null;
}

export function supabaseConfig() {
  const url = webOrigin.safeParse(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = z
    .string()
    .min(1)
    .safeParse(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!url.success || !key.success) return null;
  return { url: url.data.origin, key: key.data };
}

export function secureAuthCookies(): boolean {
  return appOrigin()?.protocol !== "http:";
}
