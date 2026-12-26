import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { authCookieOptions } from "./supabase.ts";

const cookieName = "opencharter-invitation";
export const invitationTokenSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export function createInvitationToken() {
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(token).digest("hex");
  return { token, hash };
}

export async function getPendingInvitation() {
  const value = (await cookies()).get(cookieName)?.value;
  const parsed = invitationTokenSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function setPendingInvitation(token: string) {
  (await cookies()).set(cookieName, token, {
    ...authCookieOptions(),
    path: "/",
    maxAge: 30 * 60,
  });
}

export async function clearPendingInvitation() {
  (await cookies()).delete(cookieName);
}
