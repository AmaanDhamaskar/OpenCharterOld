import {
  assessModelUsage,
  readModelBillingEvidence,
  reserveModelUsage,
  type ModelSettings,
  type ModelTask,
} from "@opencharter/agent";
import {
  id,
  matches,
  matchesReservation,
  reservationRows,
  scopeSchema,
  settlementRows,
  type BudgetActivity,
  type BudgetDatabase,
  type ModelReservation,
  type ModelSettlement,
  type ReservationReceipt,
} from "./rpc.ts";

const maxTimeoutMs = 10_000;
const maxDatabaseInteger = 9_223_372_036_854_775_807n;
type Evidence = NonNullable<ReturnType<typeof readModelBillingEvidence>>;
type ProviderOutcome<T> =
  | {
      kind: "complete";
      usage: unknown;
      output: { ok: true; value: T } | { ok: false };
    }
  | { kind: "invalid-usage" | "missing-usage" | "ambiguous" | "timeout" };
type PreparedAttempt<T> = {
  kind: "prepared";
  evidence: Evidence;
  invoke: (signal: AbortSignal) => Promise<ProviderOutcome<T>>;
};

type RunHalt = {
  isHalted(): boolean;
  halt(): void;
};

// Share failed-settlement halts across the worker's bindings for a run.
const haltedRuns = new Set<string>();

export function sharedModelRunHalt(companyId: string, runId: string): RunHalt {
  const key = companyId + "/" + runId;
  return {
    isHalted: () => haltedRuns.has(key),
    halt: () => {
      haltedRuns.add(key);
    },
  };
}

function localRunHalt(): RunHalt {
  let halted = false;
  return {
    isHalted: () => halted,
    halt: () => {
      halted = true;
    },
  };
}

async function bounded<T>(
  deadline: number,
  work: (activity: BudgetActivity) => Promise<T>,
  cancellation?: AbortSignal,
): Promise<T | undefined> {
  const remaining = deadline - performance.now();
  if (remaining <= 0 || cancellation?.aborted) return undefined;
  const controller = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, controller.signal])
    : controller.signal;
  const timer = setTimeout(() => controller.abort(), Math.ceil(remaining));
  const check = () => {
    if (performance.now() >= deadline) controller.abort();
    signal.throwIfAborted();
  };
  let onAbort: (() => void) | undefined;
  try {
    const interrupted = new Promise<undefined>((resolve) => {
      onAbort = () => resolve(undefined);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    check();
    const result = await Promise.race([interrupted, work({ signal, check })]);
    check();
    return result;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export function createGuardedModelCall({
  database,
  scope,
  settings,
  task,
  timeoutMs = maxTimeoutMs,
  runHalt = localRunHalt(),
}: {
  database: BudgetDatabase;
  scope: unknown;
  settings: ModelSettings;
  task: ModelTask;
  timeoutMs?: number;
  runHalt?: RunHalt;
}) {
  const parsed = scopeSchema.safeParse(scope);
  if (
    !parsed.success ||
    parsed.data.run.kind !== "interactive" ||
    parsed.data.claims.sub !== parsed.data.run.userId
  ) {
    return undefined;
  }

  const { run, runId, claims } = parsed.data;
  const authority = {
    p_actor_id: run.userId,
    p_membership_id: run.membershipId,
    p_membership_updated_at: run.membershipUpdatedAt,
    p_workspace_scope: run.workspace,
    p_task: run.task,
    p_verified_claims: Object.freeze(claims),
  };
  return createMeteredModelCall({
    companyId: run.companyId,
    runId,
    settings,
    task,
    timeoutMs,
    runHalt,
    database: {
      reserve: (args, activity) =>
        database.rpc(
          "reserve_agent_model_call",
          Object.freeze({ ...args, ...authority }),
          activity,
        ),
      settle: (args, activity) =>
        database.rpc(
          "settle_agent_model_call",
          Object.freeze({ ...args, ...authority }),
          activity,
        ),
      confirm: (args, receipt, state, activity) =>
        database.confirm(
          Object.freeze({ ...args, ...authority }),
          receipt,
          state,
          activity,
        ),
      check: () => database.checkSession(),
    },
  });
}

type MeterDatabase = {
  reserve(args: ModelReservation, activity: BudgetActivity): Promise<unknown>;
  settle(args: ModelSettlement, activity: BudgetActivity): Promise<unknown>;
  confirm(
    args: ModelReservation,
    receipt: ReservationReceipt,
    state: "reserved" | "settled",
    activity: BudgetActivity,
  ): Promise<void>;
  check(): void;
};

/** Shared metering for the private interactive and owned sweep adapters. */
export function createMeteredModelCall({
  companyId,
  runId,
  database,
  settings,
  task,
  timeoutMs = maxTimeoutMs,
  runHalt,
}: {
  companyId: string;
  runId: string;
  database: MeterDatabase;
  settings: ModelSettings;
  task: ModelTask;
  timeoutMs?: number;
  runHalt: RunHalt;
}) {
  const evidence = readModelBillingEvidence(settings, task);
  if (
    !settings.enabled ||
    !evidence ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > maxTimeoutMs
  ) {
    return undefined;
  }

  const available = {
    runInputTokens: settings.maxInputTokens,
    runOutputTokens: settings.maxOutputTokens,
    runUsdMicros: settings.perRunUsdMicros,
    monthlyUsdMicros: settings.monthlyUsdMicros,
  };
  // These are configured ceilings. The locked T10 RPC checks durable balances.
  const planned = reserveModelUsage(settings, task, evidence, available);
  if (planned.kind !== "reserved") return undefined;

  const { reservation } = planned;
  const { maximum } = reservation;
  const denied = Object.freeze({ ok: false as const });
  return async function call<T>(
    callId: string,
    attempt: PreparedAttempt<T> | { kind: "denied" },
    cancellation?: AbortSignal,
  ): Promise<{ ok: true; value: T } | typeof denied> {
    const deadline = performance.now() + timeoutMs;
    if (runHalt.isHalted() || attempt.kind !== "prepared") return denied;
    const { evidence: selected, invoke } = attempt;
    if (
      !id.safeParse(callId).success ||
      selected.task !== task ||
      selected.route !== evidence.route ||
      selected.bounds !== evidence.bounds
    ) {
      return denied;
    }

    const identity = {
      p_company_id: companyId,
      p_run_id: runId,
      p_call_id: callId,
    };
    const reserve = Object.freeze({
      ...identity,
      p_input_tokens: maximum.inputTokens,
      p_output_tokens: maximum.outputTokens,
      p_cost_usd_micros: maximum.costUsdMicros,
      p_input_token_limit: available.runInputTokens,
      p_output_token_limit: available.runOutputTokens,
      p_run_cost_limit_usd_micros: available.runUsdMicros,
      p_monthly_ceiling_usd_micros: available.monthlyUsdMicros,
    });
    const rows = await bounded(
      deadline,
      (activity) => database.reserve(reserve, activity),
      cancellation,
    );
    const received = reservationRows.safeParse(rows);
    if (!received.success) return denied;
    const [receipt] = received.data;
    if (
      !receipt.created ||
      receipt.state !== "reserved" ||
      !matchesReservation(receipt, reserve)
    ) {
      return denied;
    }

    const result = await bounded(
      deadline,
      async (activity) => {
        if (runHalt.isHalted()) return undefined;
        await database.confirm(reserve, receipt, "reserved", activity);
        database.check();
        activity.check();
        if (runHalt.isHalted()) return undefined;
        return invoke(activity.signal);
      },
      cancellation,
    );
    let complete: Extract<ProviderOutcome<T>, { kind: "complete" }> | undefined;
    let assessment: ReturnType<typeof assessModelUsage> = {
      settlement: { kind: "halt", charge: maximum, reason: "invalid-usage" },
    };
    try {
      switch (result?.kind) {
        case "complete":
          complete = result;
          assessment = assessModelUsage(reservation, {
            kind: "complete",
            usage: result.usage,
          });
          break;
        case "invalid-usage":
          break;
        default:
          assessment = assessModelUsage(reservation, { kind: "ambiguous" });
      }
    } catch {
      // An unreadable report keeps the full charge and halts further calls.
    }
    const { settlement, reported } = assessment;
    const report =
      reported && reported.costUsdMicros <= maxDatabaseInteger
        ? reported
        : undefined;
    const outcome = report
      ? "reported"
      : settlement.kind === "halt"
        ? "invalid"
        : "uncertain";
    if (settlement.kind === "halt") runHalt.halt();
    const settle: ModelSettlement = Object.freeze({
      ...identity,
      p_outcome: outcome,
      p_reported_input_tokens: report?.inputTokens ?? null,
      p_reported_output_tokens: report?.outputTokens ?? null,
      p_reported_cost_usd_micros: report
        ? report.costUsdMicros <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(report.costUsdMicros)
          : report.costUsdMicros.toString()
        : null,
    });

    // Keep accounting possible while authority remains live after cancellation.
    // Exact retries are idempotent if the first settlement reply was lost.
    const settleOnce = () =>
      bounded(performance.now() + timeoutMs, (activity) =>
        database.settle(settle, activity),
      );
    const settledRows = (await settleOnce()) ?? (await settleOnce());
    const confirmed = settlementRows.safeParse(settledRows);
    if (!confirmed.success) return denied;
    const [saved] = confirmed.data;
    const state = settlement.kind === "halt" ? "halted" : settlement.kind;
    if (
      !matches(saved, identity) ||
      saved.month_start !== receipt.month_start ||
      saved.settled_at.micros < receipt.reserved_at.micros ||
      saved.state !== state ||
      saved.charged_input_tokens !== settlement.charge.inputTokens ||
      saved.charged_output_tokens !== settlement.charge.outputTokens ||
      saved.charged_cost_usd_micros !== settlement.charge.costUsdMicros ||
      state !== "settled"
    ) {
      return denied;
    }
    try {
      const output = complete?.output;
      if (output?.ok !== true) return denied;
      const value = output.value;
      const verified = await bounded(
        deadline,
        async (activity) => {
          await database.confirm(reserve, receipt, "settled", activity);
          return true;
        },
        cancellation,
      );
      database.check();
      if (!verified || cancellation?.aborted || performance.now() >= deadline)
        return denied;
      return { ok: true, value };
    } catch {
      return denied;
    }
  };
}
