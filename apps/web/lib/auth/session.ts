import "server-only";
import { membershipRoleSchema, workspaceScopesSchema } from "@opencharter/core";
import { cache } from "react";
import { z } from "zod";
import { createSessionClient } from "./supabase";

const membershipSchema = z.object({
  company_id: z.guid(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
  companies: z.object({ name: z.string().min(1) }),
});

export const getSessionUser = cache(async () => {
  const client = await createSessionClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  return error ? null : data.user;
});

export const listMyMemberships = cache(async () => {
  const user = await getSessionUser();
  if (!user) return [];
  const client = await createSessionClient();
  if (!client) return [];

  // This list spans the signed-in user's companies. RLS and the user ID both fence the read.
  const { data, error } = await client
    .from("memberships")
    .select("company_id, role, workspace_scopes, companies!inner(name)")
    .eq("user_id", user.id)
    .order("company_id");
  if (error) throw new Error("Could not load company access");

  return z
    .array(membershipSchema)
    .parse(data)
    .map(({ companies, ...membership }) => ({
      ...membership,
      company_name: companies.name,
    }));
});
