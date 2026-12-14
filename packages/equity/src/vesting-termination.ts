import terminationWindow from "../ocf-schema/schema/enums/TerminationWindowType.schema.json" with { type: "json" };
import type { OcfIssuance } from "./ocf/relationship-types.ts";
import { isDate } from "./ocf/schema-formats.ts";

const reasons = new Set(terminationWindow.enum);

export interface VestingTermination {
  readonly securityId: string;
  readonly date: string;
  readonly evidenceId: string;
  readonly reason?: string;
}

/** Apply authorized termination evidence for this specific issuance. */
export function resolveVestingTermination(
  issued: OcfIssuance,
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

  return {
    ok: true,
    value: evidence && evidence.date <= asOf ? evidence : undefined,
  };
}
