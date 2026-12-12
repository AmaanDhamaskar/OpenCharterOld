"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { appOrigin } from "../../lib/auth/config";
import {
  clearPendingInvitation,
  getPendingInvitation,
} from "../../lib/auth/invitation-token";
import { createSessionClient } from "../../lib/auth/supabase";

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
const passwordSchema = z.string().min(1).max(1024);

export async function signInWithPassword(form: FormData) {
  const email = emailSchema.safeParse(form.get("email"));
  const password = passwordSchema.safeParse(form.get("password"));
  const client = await createSessionClient();
  if (!email.success || !password.success || !client)
    redirect("/sign-in?notice=password");
  const { error } = await client.auth.signInWithPassword({
    email: email.data,
    password: password.data,
  });
  if (error) redirect("/sign-in?notice=password");
  redirect((await getPendingInvitation()) ? "/auth/invitation" : "/");
}

export async function sendMagicLink(form: FormData) {
  const email = emailSchema.safeParse(form.get("email"));
  const origin = appOrigin();
  const client = await createSessionClient();
  if (!email.success || !origin || !client) redirect("/sign-in?notice=email");
  const pendingToken = await getPendingInvitation();
  let shouldCreateUser = false;
  if (pendingToken) {
    const { data } = await client.rpc("can_request_invitation_sign_in", {
      p_token: pendingToken,
      p_email: email.data,
    });
    shouldCreateUser = data === true;
  }

  await client.auth.signInWithOtp({
    email: email.data,
    options: {
      shouldCreateUser,
      emailRedirectTo: new URL("/auth/confirm", origin).href,
    },
  });
  // The same response for unknown addresses and delivery failures avoids account enumeration.
  redirect("/sign-in?notice=sent");
}

export async function signOut() {
  const client = await createSessionClient();
  await client?.auth.signOut({ scope: "local" });
  await clearPendingInvitation();
  redirect("/sign-in");
}
