import {
  membershipRoleSchema,
  workspaceScopesSchema,
  type EquityCommandContext,
} from "@opencharter/core";
import { z } from "zod";
import { verifyEquityUser } from "./equity-session.ts";
import {
  createVaultSessionRequest,
  type VaultSessionMode,
} from "./vault-auth.ts";

const guid = z.guid().refine((value) => value === value.toLowerCase());
const memberships = z
  .array(
    z.strictObject({
      company_id: guid,
      user_id: guid,
      id: guid,
      updated_at: z
        .string()
        .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u)
        .pipe(z.iso.datetime({ offset: true }))
        .refine((value) => !value.startsWith("0000-")),
      role: membershipRoleSchema,
      workspace_scopes: workspaceScopesSchema,
    }),
  )
  .max(1);

type EquityActor = Pick<EquityCommandContext, "company_id" | "actor_id">;
export type EquityGrant = Readonly<
  EquityActor &
    Pick<EquityCommandContext, "membership_id" | "membership_updated_at"> &
    Pick<z.infer<typeof memberships>[number], "role" | "workspace_scopes"> & {
      accessToken: string;
    }
>;

export type EquityAuthorizer = (
  actor: Readonly<EquityActor>,
  accessToken: string,
  signal: AbortSignal,
) => Promise<{ status: 200; grant: EquityGrant } | { status: 401 | 403 | 503 }>;

export function createSupabaseEquityAuthorizer(
  env: NodeJS.ProcessEnv,
  mode?: VaultSessionMode,
): EquityAuthorizer | null {
  const request = createVaultSessionRequest(env, mode);
  if (!request) return null;

  return async ({ company_id, actor_id }, accessToken, signal) => {
    const user = await verifyEquityUser(request, accessToken, actor_id, signal);
    if (user.status !== 200) return user;

    const params = new URLSearchParams({
      select: "company_id,user_id,id,updated_at,role,workspace_scopes",
      company_id: `eq.${company_id}`,
      user_id: `eq.${user.id}`,
      limit: "2",
    });
    const response = await request(
      "/rest/v1/memberships",
      accessToken,
      signal,
      params,
    );
    signal.throwIfAborted();
    if (user.expiry <= Date.now()) return { status: 401 };
    if (response.status === 401 || response.status === 403)
      return { status: response.status };
    const parsed = memberships.safeParse(response.data);
    if (response.status !== 200 || !parsed.success) return { status: 503 };
    const [membership] = parsed.data;
    if (membership?.company_id !== company_id || membership.user_id !== user.id)
      return { status: 403 };

    return {
      status: 200,
      grant: {
        company_id: membership.company_id,
        actor_id: user.id,
        membership_id: membership.id,
        membership_updated_at: membership.updated_at,
        role: membership.role,
        workspace_scopes: membership.workspace_scopes,
        accessToken,
      },
    };
  };
}
