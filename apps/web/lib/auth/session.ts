import "server-only";
import { membershipRoleSchema, workspaceScopesSchema } from "@opencharter/core";
import { cache } from "react";
import { z } from "zod";
import { companyIdSchema } from "./access-inputs";
import { createSessionClient } from "./supabase";

const membershipSchema = z.object({
  company_id: z.guid(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
  companies: z.object({ name: z.string().min(1) }),
});

const getVerifiedSession = cache(async () => {
  const client = await createSessionClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  return error || !data.user ? null : { client, user: data.user };
});

export async function getSessionUser() {
  return (await getVerifiedSession())?.user ?? null;
}

export const getDefaultCompanyId = cache(async () => {
  const session = await getVerifiedSession();
  if (!session) return null;

  const { data, error } = await session.client.rpc("get_default_company_id");
  if (error) throw new Error("Could not load company access");
  return companyIdSchema.nullable().parse(data);
});

export const getSessionMembership = cache(async (companyId: string) => {
  const session = await getVerifiedSession();
  if (!session) return null;

  const { data, error } = await session.client
    .from("memberships")
    .select("company_id, role, workspace_scopes, companies!inner(name)")
    .eq("user_id", session.user.id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error("Could not load company access");
  if (!data) return null;

  const { companies, ...membership } = membershipSchema.parse(data);
  return { ...membership, company_name: companies.name };
});
