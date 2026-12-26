import { vi } from "vitest";
import type { requestVerifiedSupabase as Request } from "./verified-supabase-request.ts";

export const { unavailable } = await vi.importActual<
  typeof import("./verified-supabase-request.ts")
>("./verified-supabase-request.ts");

// Adapt the caller suites' existing fixture handlers to the native boundary.
export const requestVerifiedSupabase: typeof Request = (
  url,
  options,
  signal,
) => {
  if (!vi.isMockFunction(globalThis.fetch))
    throw new Error("Missing verified Supabase request fixture");
  return globalThis.fetch(url, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal,
  });
};
