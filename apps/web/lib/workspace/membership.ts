import "server-only";

import { roleViewSchema } from "@opencharter/core";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import {
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
} from "../auth/session";

export const getWorkspaceMembership = cache(async () => {
  // Keep route decisions request-bound when Supabase is configured at runtime.
  await connection();
  if (!(await getSessionUser())) redirect("/sign-in");

  const companyId = await getDefaultCompanyId();
  if (!companyId) return null;
  const membership = await getSessionMembership(companyId);
  if (!membership) return null;

  const view = roleViewSchema.safeParse({
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  });
  return view.success ? { membership, view: view.data } : null;
});

export async function requireWorkspaceMembership() {
  const context = await getWorkspaceMembership();
  if (!context) redirect("/");
  return context;
}
