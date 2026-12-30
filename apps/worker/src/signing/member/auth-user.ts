import { addAbortListener } from "node:events";
import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";
import { z } from "zod";
import { parseUniqueJson, unavailable } from "./unique-json.ts";

const maxUserBytes = 64 * 1024;
const jsonType =
  /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:"utf-8"|utf-8))?$/iu;

export const authId = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u)
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000");

const authUser = z.object({
  id: authId,
  aud: z.literal("authenticated"),
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false),
  deleted_at: z.null().optional(),
  user: z.never().optional(),
});
const userFields = new Set(Object.keys(authUser.shape));

// Only this private adapter sees the origin, public key or HTTP response.
export type GetVerifiedUser = (
  bearer: string,
  signal: AbortSignal,
) => Promise<string>;

export function createVerifiedUserLookup(
  origin: string,
  publicApiKey: string,
  createFetch = createStandaloneSupabaseFetch,
): GetVerifiedUser {
  const endpoint = origin + "/auth/v1/user";
  const verifiedFetch = createFetch(origin);
  return async (bearer, signal) => {
    if (signal.aborted) throw unavailable();
    const reply = await verifiedFetch(endpoint, {
      method: "GET",
      headers: {
        accept: "application/json",
        apikey: publicApiKey,
        authorization: "Bearer " + bearer,
      },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (
      reply.status !== 200 ||
      reply.redirected ||
      (reply.url !== "" && reply.url !== endpoint) ||
      !jsonType.test(reply.headers.get("content-type") ?? "") ||
      signal.aborted ||
      !reply.body
    ) {
      void reply.body?.cancel().catch(() => {});
      throw unavailable();
    }

    const reader = reply.body.getReader();
    const abort = addAbortListener(signal, () => {
      void reader.cancel().catch(() => {});
    });
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let size = 0;
    let text = "";
    let complete = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (signal.aborted) throw unavailable();
        if (done) break;
        size += value.byteLength;
        if (size > maxUserBytes) throw unavailable();
        text += decoder.decode(value, { stream: true });
      }
      complete = true;
      const parsed = parseUniqueJson(text + decoder.decode(), userFields);
      return authUser.parse(parsed).id;
    } finally {
      abort[Symbol.dispose]();
      if (!complete) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };
}
