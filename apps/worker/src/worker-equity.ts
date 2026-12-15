import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { createSupabaseEquityAuthorizer } from "./equity-auth.ts";
import { createSupabaseEquityLedgerReaderWithEvidence } from "./equity-ledger.ts";
import { createSupabaseEquityRpc } from "./equity-rpc.ts";
import { createEquityPostingHandlers } from "./equity-service.ts";
import type { EquityRouteOptions } from "./equity.ts";

export function createWorkerEquityOptions(
  env: NodeJS.ProcessEnv,
): EquityRouteOptions {
  const authorize = createSupabaseEquityAuthorizer(env);
  if (!authorize || env.WORKER_EQUITY_POSTING_ENABLED !== "1")
    return { authorize };

  const rpc = createSupabaseEquityRpc(env);
  const readLedger = createSupabaseEquityLedgerReaderWithEvidence(
    env,
    decodeProposalJsonBytes,
  );
  if (!rpc || !readLedger) return { authorize };

  return {
    authorize,
    handlers: createEquityPostingHandlers({ rpc, readLedger }),
  };
}
