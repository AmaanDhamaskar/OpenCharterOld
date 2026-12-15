import { isDeepStrictEqual } from "node:util";
import { EquityLedgerReadError } from "@opencharter/core/server/equity-ledger";
import { simulateScenario } from "@opencharter/equity/server";
import { createSupabaseEquityLedgerReader } from "./equity-ledger.ts";
import {
  boundedSimulationEnvelope,
  parseScenarioSave,
  scenarioOpenReceipt,
} from "./scenario-save-contract.ts";
import { createScenarioSaveSupabase } from "./scenario-save-supabase.ts";

const maxDeadlineMs = 10_000;

type Failure = {
  status:
    | "invalid"
    | "unauthenticated"
    | "forbidden"
    | "stale_revision"
    | "conflict"
    | "unavailable"
    | "ambiguous";
};

export type ScenarioSaveResult = { status: "saved"; id: string } | Failure;

export function createScenarioSaveHandler(
  env: NodeJS.ProcessEnv,
  deadlineMs = maxDeadlineMs,
) {
  const supabase = createScenarioSaveSupabase(env);
  const readLedger = createSupabaseEquityLedgerReader(env);
  if (
    !supabase ||
    !readLedger ||
    !Number.isInteger(deadlineMs) ||
    deadlineMs < 1 ||
    deadlineMs > maxDeadlineMs
  )
    return null;

  return async (
    bytes: Uint8Array,
    originalBearer: string,
    parentSignal?: AbortSignal,
  ): Promise<ScenarioSaveResult> => {
    const deadline = performance.now() + deadlineMs;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = parentSignal
      ? AbortSignal.any([timeout, parentSignal])
      : timeout;
    const checkActive = () => {
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw new Error();
    };
    let dispatched = false;
    try {
      checkActive();
      const command = parseScenarioSave(bytes);
      if (!command) return { status: "invalid" };
      checkActive();

      const authorize = () =>
        supabase.authorize(command, originalBearer, signal);
      const initial = await authorize();
      checkActive();
      if (initial.status !== "authorized") return { status: initial.status };
      if (supabase.containsCredential(JSON.stringify(command), originalBearer))
        return { status: "invalid" };

      const snapshot = await readLedger(initial.grant, signal);
      checkActive();
      if (snapshot.companyId !== initial.grant.company_id)
        return { status: "forbidden" };
      if (snapshot.revision !== command.confirmed_revision)
        return { status: "stale_revision" };

      const { envelope } = command;
      const replay =
        envelope.inputs.baseline.kind === "ledger"
          ? simulateScenario(envelope, {
              revision: snapshot.revision,
              records: snapshot.objects.map(({ payload }) => payload),
            })
          : simulateScenario(envelope);
      checkActive();
      if (!replay.ok) return { status: "invalid" };

      const before = await authorize();
      checkActive();
      if (before.status !== "authorized") return { status: before.status };
      if (!isDeepStrictEqual(initial.grant, before.grant))
        return { status: "forbidden" };
      if (before.expiry <= Date.now()) return { status: "unauthenticated" };
      dispatched = true;
      const saved = await supabase.save(command, before.grant, signal);
      checkActive();
      if (saved.status !== "saved") return { status: saved.status };

      // Open independently under the same caller. A successful write callback
      // alone cannot prove that a committed copy is visible to the exact grant.
      const reopened = await supabase.open(
        command,
        saved.id,
        originalBearer,
        signal,
      );
      checkActive();
      const receipt = scenarioOpenReceipt.safeParse(reopened);
      if (
        !receipt.success ||
        receipt.data.id !== saved.id ||
        receipt.data.name !== command.name ||
        receipt.data.ledger_revision !== command.confirmed_revision ||
        !isDeepStrictEqual(
          boundedSimulationEnvelope(receipt.data.envelope),
          envelope,
        ) ||
        supabase.containsCredential(
          JSON.stringify(receipt.data),
          originalBearer,
        )
      )
        return { status: "ambiguous" };

      const after = await authorize();
      checkActive();
      if (
        after.status !== "authorized" ||
        !isDeepStrictEqual(initial.grant, after.grant) ||
        after.expiry <= Date.now()
      )
        return { status: "ambiguous" };

      return { status: "saved", id: saved.id };
    } catch (error) {
      if (dispatched) return { status: "ambiguous" };
      if (error instanceof EquityLedgerReadError) {
        if (error.code === "forbidden" || error.code === "unauthenticated")
          return { status: error.code };
      }
      return { status: "unavailable" };
    }
  };
}
