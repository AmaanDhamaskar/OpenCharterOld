import {
  deriveAgentRunGrant,
  parseAgentToolCall,
  type AgentRunGrant,
} from "@opencharter/core";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import {
  EquityLedgerReadError,
  readBoundEquityLedgerSnapshot,
} from "@opencharter/core/server/equity-ledger";
import { createSupabaseEquityAuthorizer } from "../../equity-auth.ts";
import { getVaultSessionTransport } from "../../vault-auth.ts";
import { AccessDenied } from "./compliance/transport.ts";
import type { BoundAgentReadSession } from "./run-session.ts";

type LedgerScope = Readonly<
  Pick<
    AgentRunGrant,
    "companyId" | "userId" | "membershipId" | "membershipUpdatedAt"
  > & { revision: string; asOf: string }
>;

export function createAgentLedgerReader(
  env: NodeJS.ProcessEnv,
  grant: AgentRunGrant,
  active: BoundAgentReadSession,
  revision: string,
) {
  const authorize = createSupabaseEquityAuthorizer(env, "agent");
  const transport = getVaultSessionTransport(env, "agent");
  if (!authorize || !transport) return null;
  const requestFetch = createAgentSupabaseFetch(transport.url);
  const { companyId, userId, membershipId, membershipUpdatedAt } = grant;

  async function checkRun(signal: AbortSignal) {
    try {
      await active.checkRun(signal);
    } catch (error) {
      if (error instanceof AccessDenied)
        throw new EquityLedgerReadError("forbidden");
      throw error;
    }
  }

  return async (scope: LedgerScope, parentSignal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(10_000);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeout])
      : timeout;
    try {
      if (
        scope.companyId !== companyId ||
        scope.userId !== userId ||
        scope.membershipId !== membershipId ||
        scope.membershipUpdatedAt !== membershipUpdatedAt
      ) {
        throw new EquityLedgerReadError("forbidden");
      }
      if (scope.revision !== revision)
        throw new EquityLedgerReadError("changed");
      const asOf = scope.asOf;
      await checkRun(signal);
      const result = await authorize(
        { company_id: companyId, actor_id: userId },
        active.accessToken,
        signal,
      );
      if (result.status !== 200) {
        throw new EquityLedgerReadError(
          result.status === 401 || result.status === 403
            ? "forbidden"
            : "unavailable",
        );
      }
      const { grant: equity } = result;
      const [seconds, fraction = ""] = equity.membership_updated_at
        .slice(0, -6)
        .split(".");
      const current = deriveAgentRunGrant(
        {
          companyId,
          userId,
          access: "membership",
          membership: {
            companyId: equity.company_id,
            userId: equity.actor_id,
            id: equity.membership_id,
            updatedAt: `${seconds}.${fraction.padEnd(6, "0")}Z`,
            role: equity.role,
            workspace_scopes: equity.workspace_scopes,
          },
        },
        active.run,
      );
      if (
        !current ||
        !parseAgentToolCall(current, { tool: "read_cap_table", input: {} })
      ) {
        throw new EquityLedgerReadError("forbidden");
      }

      return await readBoundEquityLedgerSnapshot(
        {
          mode: "continuation",
          selection: {
            companyId,
            userId,
            membershipId,
            membershipUpdatedAt: equity.membership_updated_at,
            role: equity.role,
            workspaceScopes: equity.workspace_scopes,
            revision,
          },
        },
        async (_identity, readSignal) => {
          await checkRun(readSignal);
          return {
            url: transport.url,
            key: transport.key,
            bearer: `Bearer ${active.accessToken}`,
            expiry: active.expiry,
            requestFetch,
            verifyBearer: () => checkRun(readSignal),
          };
        },
        async ({ snapshot, selection }, { signal: readSignal }) => {
          await checkRun(readSignal);
          return {
            snapshot,
            selection,
            complete: true,
            asOf,
          };
        },
        signal,
      );
    } catch (error) {
      if (error instanceof EquityLedgerReadError) throw error;
      throw new EquityLedgerReadError(
        timeout.aborted ? "timeout" : "unavailable",
      );
    }
  };
}
