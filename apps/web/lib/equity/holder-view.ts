import "server-only";

import { getEquityWorkerSession } from "../auth/session";
import {
  holderSelectionInput,
  readHolderBinding,
  requireOriginalHolderSession,
  verifyHolderSession,
} from "./holder-authority";
import { listHolderInstrumentChoices } from "./holder-instruments";
import { HolderMappingError } from "./holder-mapping-transport";
import { readHolderProjection } from "./holder-projection";
import { rememberHolderChoices } from "./holder-view-choices";

export async function openHolderWorkspace(signal: AbortSignal) {
  const check = () => signal.throwIfAborted();
  const session = await getEquityWorkerSession(signal, check);
  if (session.status !== "authorized")
    throw new HolderMappingError(session.status);

  const { companyId, bearer, expiry, verified } = session;
  const userId = verified.user.id;
  const { data, error } = await verified.client
    .from("memberships")
    .select("id,updated_at")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .setHeader("Authorization", bearer)
    .setHeader("Prefer", "timezone=UTC")
    .maybeSingle();
  check();
  if (expiry <= Date.now() || !verified.user.email_confirmed_at)
    throw new HolderMappingError("unauthenticated");
  if (error) throw new HolderMappingError("unavailable");
  if (!data) throw new HolderMappingError("forbidden");

  const selection = holderSelectionInput.safeParse({
    company_id: companyId,
    actor_id: userId,
    membership_id: data.id,
    membership_updated_at: data.updated_at,
  });
  if (!selection.success) throw new HolderMappingError("unavailable");

  return { selection: selection.data, bearer, expiry };
}

export async function readHolderView() {
  const signal = AbortSignal.timeout(45_000);
  const activity = { signal, check: () => signal.throwIfAborted() };
  const workspace = await openHolderWorkspace(signal);
  const { selection } = workspace;
  const original = await verifyHolderSession(selection, activity);
  if (
    original.bearer !== workspace.bearer ||
    original.expiry !== workspace.expiry
  ) {
    throw new HolderMappingError("unauthenticated");
  }
  const before = await readHolderBinding(selection, original, activity);

  const [positions, instruments] = await Promise.all([
    readHolderProjection(
      { ...selection, as_of: new Date().toISOString().slice(0, 10) },
      signal,
    ),
    listHolderInstrumentChoices(selection, signal).catch(() => null),
  ]);

  const after = await readHolderBinding(selection, original, activity);
  if (
    before.mapping_id !== after.mapping_id ||
    before.stakeholder_id !== after.stakeholder_id
  ) {
    throw new HolderMappingError("forbidden");
  }
  requireOriginalHolderSession(
    original,
    await verifyHolderSession(selection, activity),
  );
  activity.check();

  return {
    positions,
    choices: instruments
      ? rememberHolderChoices(workspace, instruments)
      : null,
  };
}
