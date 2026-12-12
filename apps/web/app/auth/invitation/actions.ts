"use server";

import { redirect } from "next/navigation";
import {
  clearPendingInvitation,
  getPendingInvitation,
  invitationTokenSchema,
  setPendingInvitation,
} from "../../../lib/auth/invitation-token";
import { getSessionUser } from "../../../lib/auth/session";
import { createSessionClient } from "../../../lib/auth/supabase";

export async function openInvitation(form: FormData) {
  const token = invitationTokenSchema.safeParse(form.get("token"));
  if (!token.success) redirect("/auth/invitation?notice=invalid");
  await setPendingInvitation(token.data);
  redirect("/auth/invitation");
}

export async function acceptInvitation() {
  if (!(await getSessionUser())) redirect("/sign-in");
  const token = await getPendingInvitation();
  const client = await createSessionClient();
  if (!token || !client) redirect("/auth/invitation?notice=invalid");
  const { error } = await client.rpc("accept_membership_invitation", {
    p_token: token,
  });
  if (error) redirect("/auth/invitation?notice=invalid");
  await clearPendingInvitation();
  redirect("/");
}

export async function switchInvitationAccount() {
  const client = await createSessionClient();
  await client?.auth.signOut({ scope: "local" });
  redirect("/sign-in");
}
