import {
  getEquityPermissions,
  membershipRoleSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { z } from "zod";
import type { EquityGrant } from "./equity-auth.ts";
import {
  parseEquityRpcOrigin,
  sendScenarioSupabase,
} from "./equity-rpc-transport.ts";
import { verifyEquityUser } from "./equity-session.ts";
import { holderSelection, id } from "./holder-replay/schema.ts";
import { isServiceCredential, jwtPayload } from "./holder-replay/transport.ts";
import {
  scenarioUuid,
  type ScenarioSaveCommand,
} from "./scenario-save-contract.ts";

const authUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const claimsSchema = z.object({
  sub: id,
  is_anonymous: z.literal(false),
  role: z.literal("authenticated"),
});
const anonClaims = z.object({ role: z.literal("anon") });
const liveGrant = z.strictObject({
  company_id: id,
  user_id: id,
  id,
  updated_at: holderSelection.shape.membership_updated_at,
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
});
const databaseError = z.strictObject({
  code: z.string(),
  message: z.string(),
  details: z.string().nullable(),
  hint: z.string().nullable(),
});

function json(bytes: Uint8Array | null): unknown {
  if (!bytes) return;
  const decoded = decodeProposalJsonBytes(bytes);
  if (decoded.ok) return decoded.value;
}

function grantArgs(command: ScenarioSaveCommand) {
  return {
    p_company_id: command.company_id,
    p_membership_id: command.membership_id,
    p_membership_updated_at: command.membership_updated_at,
  };
}

export function createScenarioSaveSupabase(env: NodeJS.ProcessEnv) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin ||
    !key ||
    !service ||
    service.includes(key) ||
    key.includes(service) ||
    origin.origin.toLowerCase().includes(service.toLowerCase()) ||
    origin.origin.toLowerCase().includes(key.toLowerCase()) ||
    (!/^sb_publishable_[\w-]{16,}(?![\s\S])/u.test(key) &&
      !anonClaims.safeParse(jwtPayload(key)?.claims).success) ||
    !isServiceCredential(service)
  )
    return null;

  return {
    async authorize(
      command: ScenarioSaveCommand,
      token: string,
      signal: AbortSignal,
    ) {
      const claims = claimsSchema.safeParse(jwtPayload(token)?.claims);
      if (!claims.success || token.includes(service) || token.includes(key))
        return { status: "unauthenticated" } as const;
      if (claims.data.sub !== command.actor_id)
        return { status: "forbidden" } as const;

      const user = await verifyEquityUser(
        async () => {
          const { status, bytes } = await sendScenarioSupabase(
            origin,
            token,
            key,
            "user",
            undefined,
            signal,
          );
          const data: unknown = bytes
            ? JSON.parse(authUtf8.decode(bytes))
            : undefined;
          return { status, data };
        },
        token,
        command.actor_id,
        signal,
      );
      if (user.status === 401) return { status: "unauthenticated" } as const;
      if (user.status === 403) return { status: "forbidden" } as const;
      if (user.status !== 200) return { status: "unavailable" } as const;

      const { status, bytes } = await sendScenarioSupabase(
        origin,
        token,
        key,
        "grant",
        JSON.stringify({ ...grantArgs(command), p_actor_id: user.id }),
        signal,
      );
      signal.throwIfAborted();
      if (status === 401 || user.expiry <= Date.now())
        return { status: "unauthenticated" } as const;
      if (status === 403) return { status: "forbidden" } as const;
      const result = liveGrant.safeParse(json(bytes));
      if (status !== 200 || !result.success)
        return { status: "unavailable" } as const;
      const grant = result.data;
      const permissions = getEquityPermissions({
        role: grant.role,
        workspace_scopes: grant.workspace_scopes,
      });
      if (
        grant.company_id !== command.company_id ||
        grant.user_id !== user.id ||
        grant.id !== command.membership_id ||
        grant.updated_at !== command.membership_updated_at ||
        !permissions.canManagePrivateScenarios
      )
        return { status: "forbidden" } as const;

      const verified: EquityGrant = {
        company_id: grant.company_id,
        actor_id: user.id,
        membership_id: grant.id,
        membership_updated_at: grant.updated_at,
        role: grant.role,
        workspace_scopes: grant.workspace_scopes,
        accessToken: token,
      };
      const expiry = user.expiry;
      return { status: "authorized", grant: verified, expiry } as const;
    },
    containsCredential(value: string, token: string) {
      return [key, service, token].some((secret) => value.includes(secret));
    },
    async save(
      command: ScenarioSaveCommand,
      grant: EquityGrant,
      signal: AbortSignal,
    ) {
      const { status, bytes } = await sendScenarioSupabase(
        origin,
        service,
        service,
        "save",
        JSON.stringify({
          p_company_id: grant.company_id,
          p_actor_id: grant.actor_id,
          p_membership_id: grant.membership_id,
          p_membership_updated_at: grant.membership_updated_at,
          p_verified_claims: { sub: grant.actor_id, is_anonymous: false },
          p_submission_id: command.submission_id,
          p_name: command.name,
          p_ledger_revision: command.confirmed_revision,
          p_envelope: command.envelope,
        }),
        signal,
      );
      const data = json(bytes);
      if (status === 200) {
        const result = scenarioUuid.safeParse(data);
        if (result.success)
          return { status: "saved", id: result.data } as const;
      } else {
        const error = databaseError.safeParse(data);
        if (error.success) {
          const { code } = error.data;
          if (status === 403 && code === "42501")
            return { status: "forbidden" } as const;
          if (status === 400 && code === "22023")
            return { status: "invalid" } as const;
          if ([400, 404, 500].includes(status) && code === "P0002")
            return { status: "stale_revision" } as const;
          if (status === 409 && code === "23505")
            return { status: "conflict" } as const;
        }
      }
      return { status: "ambiguous" } as const;
    },
    async open(
      command: ScenarioSaveCommand,
      scenarioId: string,
      token: string,
      signal: AbortSignal,
    ) {
      const { bytes } = await sendScenarioSupabase(
        origin,
        token,
        key,
        "open",
        JSON.stringify({ ...grantArgs(command), p_scenario_id: scenarioId }),
        signal,
      );
      return json(bytes);
    },
  };
}
