import type {
  CompanyKeyWrapper,
  WrappedCompanyKey,
} from "@opencharter/signing";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import {
  readJournalKeyReceipt,
  wrapJournalKeyCandidate,
} from "./key-receipt.ts";
import type { claimsSchema } from "./schema.ts";
import type { createJournalTransport } from "./transport.ts";

export type InteractiveKeyScope = {
  p_company_id: string;
  p_actor_id: string;
  p_membership_id: string;
  p_membership_updated_at: string;
  p_workspace_scope: string;
  p_task: string;
  p_run_id: string;
  p_verified_claims: Omit<z.output<typeof claimsSchema>, "exp">;
};

export type InteractiveKeyInitializer = (
  scope: InteractiveKeyScope,
  wrapped: WrappedCompanyKey,
  signal: AbortSignal,
) => Promise<{ rows: unknown[] }>;

const initializers = new WeakMap<
  RunInvocationOwnership,
  InteractiveKeyInitializer
>();

export function bindInteractiveKeyInitializer(
  owner: RunInvocationOwnership,
  initialize: InteractiveKeyInitializer,
) {
  initializers.set(owner, initialize);
  return () => initializers.delete(owner);
}

export async function resolveInteractiveJournalKey(
  transport: NonNullable<ReturnType<typeof createJournalTransport>>,
  scope: InteractiveKeyScope,
  companyKeys: CompanyKeyWrapper,
  signal: AbortSignal,
  check: () => void,
  owner?: RunInvocationOwnership,
) {
  function key(rows: unknown[]) {
    return readJournalKeyReceipt(rows, scope.p_company_id, scope.p_run_id);
  }

  let proposed: ReturnType<typeof key> | undefined;
  if (owner) {
    const initialize = initializers.get(owner);
    if (!initialize) throw new Error();
    check();
    const wrapped = wrapJournalKeyCandidate(companyKeys, scope.p_company_id);
    proposed = key((await initialize(scope, wrapped, signal)).rows);
  }
  // A committed read must agree before the encryption key can be used.
  const reply = await transport.rpc("key", scope, 1, signal, check);
  const stored = key(reply.rows);
  if (proposed && !isDeepStrictEqual(stored, proposed)) throw new Error();
  return stored;
}
