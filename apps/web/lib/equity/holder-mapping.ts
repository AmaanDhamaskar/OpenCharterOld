import "server-only";

import type { z } from "zod";
import { supabaseConfig } from "../auth/config";
import { getEquityWorkerSession } from "../auth/session";
import {
  adminSnapshot,
  decisionInput,
  decisionReceipt,
  holderAuditActions,
  holderDecisionAudit,
  lookupInput,
  mapping,
  type DecisionInput,
  type LookupInput,
  type Mapping,
} from "./holder-mapping-input";
import {
  getHolderAudit,
  HolderMappingError,
  postHolderRpc,
} from "./holder-mapping-transport";

export { HolderMappingError };

const deadlineMs = 10_000;
type Activity = {
  signal: AbortSignal;
  check: () => void;
  markDispatched: () => void;
};

async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  cancellation: AbortSignal | undefined,
  operation: (selection: z.output<S>, activity: Activity) => Promise<T>,
) {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout.signal])
    : timeout.signal;
  let dispatched = false;
  let onAbort: (() => void) | undefined;
  const check = () => {
    if (performance.now() >= deadline) timeout.abort();
    signal.throwIfAborted();
  };

  try {
    check();
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new HolderMappingError("invalid_request");
    check();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new HolderMappingError("cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation(parsed.data, {
        signal,
        check,
        markDispatched: () => {
          check();
          dispatched = true;
        },
      }),
    ]);
    check();
    return result;
  } catch (error) {
    if (dispatched) throw new HolderMappingError("uncertain");
    if (timeout.signal.aborted) throw new HolderMappingError("timeout");
    if (cancellation?.aborted) throw new HolderMappingError("cancelled");
    if (error instanceof HolderMappingError) throw error;
    throw new HolderMappingError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

async function openConnection(
  selection: LookupInput,
  { signal, check }: Activity,
) {
  const config = supabaseConfig();
  if (!config) throw new HolderMappingError("unavailable");
  const session = await getEquityWorkerSession(signal, check);
  check();
  if (session.status !== "authorized")
    throw new HolderMappingError(session.status);
  if (session.verified.user.is_anonymous !== false)
    throw new HolderMappingError("unauthenticated");
  if (
    session.companyId !== selection.company_id ||
    session.verified.user.id !== selection.actor_id
  ) {
    throw new HolderMappingError("forbidden");
  }
  return { ...config, bearer: session.bearer, expiry: session.expiry };
}

type Connection = Awaited<ReturnType<typeof openConnection>>;

function checkSession(connection: Connection, { check }: Activity) {
  check();
  if (connection.expiry <= Date.now())
    throw new HolderMappingError("unauthenticated");
}

async function recheck(
  original: Connection,
  selection: LookupInput,
  activity: Activity,
) {
  const current = await openConnection(selection, activity);
  if (
    current.bearer !== original.bearer ||
    current.expiry !== original.expiry ||
    current.url !== original.url ||
    current.key !== original.key
  ) {
    throw new HolderMappingError("unauthenticated");
  }
  checkSession(current, activity);
}

function rpcIdentity(selection: LookupInput) {
  return {
    p_company_id: selection.company_id,
    p_actor_id: selection.actor_id,
    p_actor_membership_id: selection.actor_membership_id,
    p_actor_membership_updated_at: selection.actor_membership_updated_at,
    p_recipient_id: selection.recipient_id ?? selection.actor_id,
  };
}

async function readCurrent(
  connection: Connection,
  selection: LookupInput,
  activity: Activity,
) {
  const identity = rpcIdentity(selection);
  const check = () => checkSession(connection, activity);
  const data = await postHolderRpc(
    connection,
    "read",
    identity,
    activity.signal,
    check,
  );
  const admin = adminSnapshot.safeParse(data);
  const self = identity.p_recipient_id === selection.actor_id;
  let current: Mapping | null;
  if (admin.success) {
    current = admin.data.mapping;
  } else {
    const scalar = mapping.nullable().safeParse(data);
    if (!self || !scalar.success) throw new HolderMappingError("unavailable");
    current = scalar.data;
  }

  if (
    current &&
    (current.company_id !== selection.company_id ||
      current.recipient_id !== identity.p_recipient_id ||
      (self &&
        (!current.recipient_verified ||
          current.recipient_membership_id !== selection.actor_membership_id ||
          current.recipient_membership_updated_at !==
            selection.actor_membership_updated_at)))
  ) {
    throw new HolderMappingError("unavailable");
  }
  check();
  return admin.success
    ? { kind: "admin" as const, ...admin.data }
    : { kind: "holder" as const, mapping: current };
}

function matchesTarget(current: Mapping | null, selection: DecisionInput) {
  return (
    current !== null &&
    current.stakeholder_id === selection.stakeholder_id &&
    current.recipient_membership_id === selection.recipient_membership_id &&
    current.recipient_membership_updated_at ===
      selection.recipient_membership_updated_at
  );
}

/** Read one assignment with the selected grant proven by T81. */
export function readHolderMapping(input: unknown, cancellation?: AbortSignal) {
  return run(lookupInput, input, cancellation, async (selection, activity) => {
    const connection = await openConnection(selection, activity);
    const result = await readCurrent(connection, selection, activity);
    await recheck(connection, selection, activity);
    return result;
  });
}

/** Submit the exact values the administrator explicitly confirmed. */
export function decideHolderMapping(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return run(decisionInput, input, cancellation, async (target, activity) => {
    const connection = await openConnection(target, activity);
    const before = await readCurrent(connection, target, activity);
    if (before.kind !== "admin") throw new HolderMappingError("forbidden");
    if (
      before.revision !== target.expected_revision ||
      (target.action === "assign"
        ? before.mapping !== null
        : before.mapping?.mapping_id !== target.mapping_id ||
          !matchesTarget(before.mapping, target))
    ) {
      throw new HolderMappingError("changed");
    }

    const check = () => checkSession(connection, activity);
    check();
    activity.markDispatched();
    const parsed = decisionReceipt.safeParse(
      await postHolderRpc(
        connection,
        "decide",
        {
          ...rpcIdentity(target),
          p_recipient_membership_id: target.recipient_membership_id,
          p_recipient_membership_updated_at:
            target.recipient_membership_updated_at,
          p_stakeholder_id: target.stakeholder_id,
          p_expected_revision: target.expected_revision,
          p_action: target.action,
          p_mapping_id: target.mapping_id,
          p_approved: target.approved,
        },
        activity.signal,
        check,
      ),
    );
    if (!parsed.success) throw new HolderMappingError("uncertain");
    const receipt = parsed.data;
    const nextRevision = (BigInt(target.expected_revision) + 1n).toString();
    if (
      receipt.company_id !== target.company_id ||
      receipt.action !== target.action ||
      receipt.revision !== nextRevision ||
      (target.action === "assign"
        ? receipt.mapping_id !== receipt.decision_id
        : receipt.mapping_id !== target.mapping_id ||
          receipt.decision_id === receipt.mapping_id)
    ) {
      throw new HolderMappingError("uncertain");
    }

    await recheck(connection, target, activity);
    const audits = holderDecisionAudit.safeParse(
      await getHolderAudit(
        connection,
        target.company_id,
        receipt.audit_id,
        activity.signal,
        check,
      ),
    );
    if (!audits.success) throw new HolderMappingError("uncertain");
    const [audit] = audits.data;
    if (
      audit.id !== receipt.audit_id ||
      audit.company_id !== target.company_id ||
      audit.created_by !== target.actor_id ||
      audit.action !== holderAuditActions[target.action] ||
      audit.created_at !== receipt.decided_at
    ) {
      throw new HolderMappingError("uncertain");
    }

    const after = await readCurrent(connection, target, activity);
    if (
      after.kind !== "admin" ||
      after.revision !== receipt.revision ||
      (target.action === "assign"
        ? after.mapping?.mapping_id !== receipt.mapping_id ||
          !after.mapping?.recipient_verified ||
          !matchesTarget(after.mapping, target)
        : after.mapping !== null)
    ) {
      throw new HolderMappingError("uncertain");
    }
    return receipt;
  });
}
