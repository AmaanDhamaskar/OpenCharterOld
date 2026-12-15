import "server-only";

import { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getEquityWorkerSession } from "../auth/session";
import { adminSnapshot, mapping } from "./holder-mapping-input";
import { HolderMappingError, postHolderRpc } from "./holder-mapping-transport";
import { reviewSelection, reviewTimestamp } from "./review-input";

const uuid = reviewSelection.shape.company_id.length(36);
const selfSnapshot = z.union([adminSnapshot, mapping.nullable()]);

export const holderSelectionInput = z.strictObject({
  company_id: uuid,
  actor_id: uuid,
  membership_id: uuid,
  membership_updated_at: reviewTimestamp,
});

export type HolderSelection = z.infer<typeof holderSelectionInput>;
export type HolderActivity = { signal: AbortSignal; check: () => void };

export async function verifyHolderSession(
  selection: HolderSelection,
  { signal, check }: HolderActivity,
) {
  const config = supabaseConfig();
  if (!config) throw new HolderMappingError("unavailable");

  const session = await getEquityWorkerSession(signal, check);
  check();
  if (session.status !== "authorized")
    throw new HolderMappingError(session.status);
  if (
    session.verified.user.is_anonymous !== false ||
    session.expiry <= Date.now()
  ) {
    throw new HolderMappingError("unauthenticated");
  }
  if (
    session.companyId !== selection.company_id ||
    session.verified.user.id !== selection.actor_id
  ) {
    throw new HolderMappingError("forbidden");
  }

  return { ...config, bearer: session.bearer, expiry: session.expiry };
}

type Connection = Awaited<ReturnType<typeof verifyHolderSession>>;

export function requireOriginalHolderSession(
  original: Connection,
  current: Connection,
) {
  if (
    current.bearer !== original.bearer ||
    current.expiry !== original.expiry ||
    current.key !== original.key ||
    current.url !== original.url
  ) {
    throw new HolderMappingError("unauthenticated");
  }
}

export async function readHolderBinding(
  selection: HolderSelection,
  connection: Connection,
  { signal, check }: HolderActivity,
) {
  const checkSession = () => {
    check();
    if (connection.expiry <= Date.now())
      throw new HolderMappingError("unauthenticated");
  };

  // T81 proves the current exact grant for this verified caller on every lookup.
  const payload = await postHolderRpc(
    connection,
    "read",
    {
      p_company_id: selection.company_id,
      p_actor_id: selection.actor_id,
      p_actor_membership_id: selection.membership_id,
      p_actor_membership_updated_at: selection.membership_updated_at,
      p_recipient_id: selection.actor_id,
    },
    signal,
    checkSession,
  );
  const parsed = selfSnapshot.safeParse(payload);
  if (!parsed.success) throw new HolderMappingError("unavailable");

  const { data } = parsed;
  const binding = data && "mapping" in data ? data.mapping : data;
  if (
    !binding?.recipient_verified ||
    binding.company_id !== selection.company_id ||
    binding.recipient_id !== selection.actor_id ||
    binding.recipient_membership_id !== selection.membership_id ||
    binding.recipient_membership_updated_at !== selection.membership_updated_at
  ) {
    throw new HolderMappingError("forbidden");
  }
  checkSession();
  return binding;
}
