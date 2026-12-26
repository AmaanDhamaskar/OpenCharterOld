import "server-only";
import { membershipRoleSchema, workspaceScopesSchema } from "@opencharter/core";
import { cache } from "react";
import { z } from "zod";
import { companyIdSchema } from "./access-inputs.ts";
import { createSessionClient } from "./supabase.ts";

const membershipSchema = z.object({
  company_id: z.guid(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
  companies: z.object({ name: z.string().min(1) }),
});

async function verifySession(
  signal?: AbortSignal,
  checkBeforeFetch?: () => void,
  requestFetch?: typeof fetch,
) {
  const client = await createSessionClient(
    signal,
    checkBeforeFetch,
    requestFetch,
  );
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

/** Read the page's company membership using one verified, request-local client. */
export async function readVerifiedWorkspaceSession(
  signal: AbortSignal,
  checkBeforeFetch: () => void,
  requestFetch: typeof fetch,
) {
  const session = await verifySession(signal, checkBeforeFetch, requestFetch);
  if (!session) return null;

  const companyId = await loadDefaultCompanyId(session);
  const membership = companyId
    ? await loadSessionMembership(session, companyId)
    : null;
  const { id, is_anonymous } = session.user;
  return {
    user: { id, is_anonymous },
    membership: membership?.company_id === companyId ? membership : null,
  };
}

const workerCredentialSchema = z.object({
  access_token: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u),
});
const workerTokenClaimsSchema = z.object({ exp: z.int().positive() });
const equityTokenClaimsSchema = workerTokenClaimsSchema.extend({
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false).optional(),
});

async function getWorkerSession(
  signal: AbortSignal,
  checkBeforeFetch: (() => void) | undefined,
  requireEquityIdentity: boolean,
  requestFetch?: typeof fetch,
) {
  const verified = await verifySession(signal, checkBeforeFetch, requestFetch);
  signal.throwIfAborted();
  if (
    !verified ||
    !z.guid().safeParse(verified.user.id).success ||
    (requireEquityIdentity && verified.user.is_anonymous !== false)
  ) {
    return { status: "unauthenticated" } as const;
  }

  const { data, error } = await verified.client.auth.getSession();
  signal.throwIfAborted();
  const credential = workerCredentialSchema.safeParse(data.session);
  if (error || !credential.success)
    return { status: "unauthenticated" } as const;

  // Cookie session data supplies the candidate token only. Auth verifies that exact token.
  const { access_token: token } = credential.data;
  const tokenUser = await verified.client.auth.getUser(token);
  signal.throwIfAborted();
  if (
    tokenUser.error ||
    tokenUser.data.user?.id !== verified.user.id ||
    (requireEquityIdentity && tokenUser.data.user.is_anonymous !== false)
  ) {
    return { status: "unauthenticated" } as const;
  }

  let expiry: number;
  try {
    const payload = token.split(".")[1] ?? "";
    const claims: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const schema = requireEquityIdentity
      ? equityTokenClaimsSchema
      : workerTokenClaimsSchema;
    expiry = schema.parse(claims).exp * 1000;
  } catch {
    return { status: "unauthenticated" } as const;
  }
  if (
    expiry <= Date.now() ||
    (requireEquityIdentity && !Number.isSafeInteger(expiry))
  )
    return { status: "unauthenticated" } as const;

  // Use the verified bearer for both fresh database reads, including after cookie rotation.
  const bearer = `Bearer ${token}`;
  const companyId = await loadDefaultCompanyId(verified, bearer);
  signal.throwIfAborted();
  if (!companyId) return { status: "forbidden" } as const;
  return { status: "authorized", verified, bearer, expiry, companyId } as const;
}

export function getPrivateWorkerSession(
  signal: AbortSignal,
  checkBeforeFetch?: () => void,
  requestFetch?: typeof fetch,
) {
  return getWorkerSession(signal, checkBeforeFetch, false, requestFetch);
}

export function getEquityWorkerSession(
  signal: AbortSignal,
  checkBeforeFetch: () => void,
  requestFetch?: typeof fetch,
) {
  return getWorkerSession(signal, checkBeforeFetch, true, requestFetch);
}

async function loadScopedWorkerSession(
  session: Awaited<ReturnType<typeof getWorkerSession>>,
) {
  if (session.status !== "authorized") return session;
  const membership = await loadSessionMembership(
    session.verified,
    session.companyId,
    session.bearer,
  );
  if (membership?.company_id !== session.companyId)
    return { status: "forbidden" } as const;
  if (session.expiry <= Date.now())
    return { status: "unauthenticated" } as const;

  return {
    status: "authorized",
    bearer: session.bearer,
    expiry: session.expiry,
    companyId: session.companyId,
    userId: session.verified.user.id,
  } as const;
}

export async function getVaultSession(
  signal: AbortSignal,
  checkBeforeFetch?: () => void,
  requestFetch?: typeof fetch,
) {
  return loadScopedWorkerSession(
    await getPrivateWorkerSession(signal, checkBeforeFetch, requestFetch),
  );
}

export async function getEquityLedgerSession(
  signal: AbortSignal,
  checkBeforeFetch: () => void,
  requestFetch?: typeof fetch,
) {
  return loadScopedWorkerSession(
    await getEquityWorkerSession(signal, checkBeforeFetch, requestFetch),
  );
}
