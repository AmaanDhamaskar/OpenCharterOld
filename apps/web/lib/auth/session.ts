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

async function verifySession(signal?: AbortSignal) {
  const client = await createSessionClient(signal);
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  return error || !data.user ? null : { client, user: data.user };
}

export const getVerifiedSession = cache(() => verifySession());

export async function getSessionUser() {
  return (await getVerifiedSession())?.user ?? null;
}

type Session = NonNullable<Awaited<ReturnType<typeof getVerifiedSession>>>;

async function loadDefaultCompanyId(session: Session, bearer?: string) {
  const query = session.client.rpc("get_default_company_id");
  if (bearer) query.setHeader("Authorization", bearer);
  const { data, error } = await query;
  if (error) throw new Error("Could not load company access");
  return companyIdSchema.nullable().parse(data);
}

async function loadSessionMembership(
  session: Session,
  companyId: string,
  bearer?: string,
) {
  const query = session.client
    .from("memberships")
    .select("company_id, role, workspace_scopes, companies!inner(name)")
    .eq("user_id", session.user.id)
    .eq("company_id", companyId)
    .maybeSingle();
  if (bearer) query.setHeader("Authorization", bearer);
  const { data, error } = await query;
  if (error) throw new Error("Could not load company access");
  if (!data) return null;

  const { companies, ...membership } = membershipSchema.parse(data);
  return { ...membership, company_name: companies.name };
}

export const getDefaultCompanyId = cache(async () => {
  const session = await getVerifiedSession();
  return session ? loadDefaultCompanyId(session) : null;
});

export const getSessionMembership = cache(async (companyId: string) => {
  const session = await getVerifiedSession();
  return session ? loadSessionMembership(session, companyId) : null;
});

const vaultCredentialSchema = z.object({
  access_token: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u),
});
const vaultTokenClaimsSchema = z.object({ exp: z.int().positive() });

export async function getVaultSession(signal: AbortSignal) {
  const verified = await verifySession(signal);
  if (!verified || !z.guid().safeParse(verified.user.id).success) {
    return { status: "unauthenticated" } as const;
  }

  const { data, error } = await verified.client.auth.getSession();
  const credential = vaultCredentialSchema.safeParse(data.session);
  if (error || !credential.success)
    return { status: "unauthenticated" } as const;

  // Cookie session data supplies the candidate token only. Auth verifies that exact token.
  const { access_token: token } = credential.data;
  const tokenUser = await verified.client.auth.getUser(token);
  if (tokenUser.error || tokenUser.data.user?.id !== verified.user.id) {
    return { status: "unauthenticated" } as const;
  }

  let expiry: number;
  try {
    const payload = token.split(".")[1] ?? "";
    const claims: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    expiry = vaultTokenClaimsSchema.parse(claims).exp * 1000;
  } catch {
    return { status: "unauthenticated" } as const;
  }
  if (expiry <= Date.now()) return { status: "unauthenticated" } as const;

  // Use the verified bearer for both fresh database reads, including after cookie rotation.
  const bearer = `Bearer ${token}`;
  const companyId = await loadDefaultCompanyId(verified, bearer);
  if (!companyId) return { status: "forbidden" } as const;
  const membership = await loadSessionMembership(verified, companyId, bearer);
  if (membership?.company_id !== companyId)
    return { status: "forbidden" } as const;
  if (expiry <= Date.now()) return { status: "unauthenticated" } as const;

  return {
    status: "authorized",
    bearer,
    expiry,
    companyId,
    userId: verified.user.id,
  } as const;
}
