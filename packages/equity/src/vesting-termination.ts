import terminationWindow from "../ocf-schema/schema/enums/TerminationWindowType.schema.json" with { type: "json" };
import { textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { isDate } from "./ocf/schema-formats.ts";

const prefix = "TERMINATION_";
const reasons = new Set(terminationWindow.enum);

export interface VestingTermination {
  readonly securityId: string;
  readonly date: string;
  readonly evidenceId: string;
  readonly reason?: string;
}

/** Resolve the first explicit termination of an issued security's holder. */
export function resolveVestingTermination(
  issued: OcfIssuance,
  transactions: readonly OcfTransaction[],
  asOf: string,
  evidence: VestingTermination | undefined,
): { ok: true; value: VestingTermination | undefined } | { ok: false } {
  if (
    evidence !== undefined &&
    (!evidence ||
      evidence.securityId !== issued.security_id ||
      typeof evidence.evidenceId !== "string" ||
      evidence.evidenceId.trim() === "" ||
      typeof evidence.date !== "string" ||
      evidence.date.length !== 10 ||
      !isDate(evidence.date) ||
      evidence.date < issued.date ||
      (evidence.reason !== undefined && !reasons.has(evidence.reason)))
  )
    return { ok: false };

  let recorded: VestingTermination | undefined;
  for (const transaction of transactions) {
    if (recorded && transaction.date > recorded.date) break;
    if (
      transaction.object_type !== "CE_STAKEHOLDER_STATUS" ||
      transaction.stakeholder_id !== issued.stakeholder_id ||
      transaction.date < issued.date
    )
      continue;
    const status = textField(transaction, "new_status")!;
    if (!status.startsWith(prefix)) continue;

    const reason = status.slice(prefix.length);
    if (!reasons.has(reason) || (recorded && recorded.reason !== reason))
      return { ok: false };

    recorded ??= {
      securityId: issued.security_id,
      date: transaction.date,
      evidenceId: transaction.id,
      reason,
    };
  }

  if (evidence && evidence.date <= asOf) {
    if (!recorded) return { ok: true, value: evidence };
    if (
      recorded.date !== evidence.date ||
      (evidence.reason !== undefined && recorded.reason !== evidence.reason)
    )
      return { ok: false };
  }
  return { ok: true, value: recorded };
}
