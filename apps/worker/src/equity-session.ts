import { z } from "zod";
import { verifySupabaseUser } from "./vault-auth.ts";

const jwt = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/u;
const claimsSchema = z.object({
  role: z.literal("authenticated"),
  exp: z.int().positive(),
  is_anonymous: z.literal(false).optional(),
});

function bearerExpiry(accessToken: string) {
  // Local claims can deny an Auth-verified bearer or limit its lifetime.
  const payload = jwt.exec(accessToken)?.[1];
  if (payload) {
    try {
      const claims: unknown = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      );
      const expiry = claimsSchema.parse(claims).exp * 1000;
      if (Number.isSafeInteger(expiry)) return expiry;
    } catch {
      // Fail closed on malformed claims.
    }
  }
  return 0;
}

export async function verifyEquityUser(
  request: Parameters<typeof verifySupabaseUser>[0],
  accessToken: string,
  userId: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const expiry = bearerExpiry(accessToken);
  if (expiry <= Date.now()) return { status: 401 } as const;

  const user = await verifySupabaseUser(
    request,
    accessToken,
    userId,
    signal,
    true,
  );
  if (user.status !== 200) return user;
  if (expiry <= Date.now()) return { status: 401 } as const;
  return { ...user, expiry };
}
