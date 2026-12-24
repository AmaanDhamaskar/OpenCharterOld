import type { AgentRunGrant } from "@opencharter/core";
import type { ReadLedger } from "../../skills/ledger/answer.ts";
import type { VaultAnswerReaders } from "../../skills/vault/answer.ts";
import { canRunAssistantSkill, type AssistantSkillPlan } from "./plan.ts";

export type ObligationRead =
  | {
      kind: "verified";
      coverage: "complete" | "partial";
      facts: readonly {
        obligationId: string;
        revision: number;
        status: "open" | "completed";
        dueOn: string;
        source: { title: string };
        citation: {
          kind: "manual_obligation";
          companyId: string;
          obligationId: string;
          revision: number;
        };
      }[];
    }
  | {
      kind: "gap";
      reason:
        | "denied"
        | "missing_or_changed"
        | "unavailable"
        | "cancelled"
        | "timeout";
    };

export type AssistantSkillReaders = Readonly<{
  readLedger?: ReadLedger | null;
  vaultReaders?: VaultAnswerReaders | null;
  readObligations?: (
    call: unknown,
    signal: AbortSignal,
  ) => Promise<ObligationRead>;
}>;

type ReaderContext = Readonly<{
  binding: AssistantSkillPlan["request"]["binding"];
  grant: AgentRunGrant;
  ledgerRevision?: string;
  complianceSelection?: AssistantSkillPlan["complianceSelection"];
}>;

const issuedReaders = new WeakMap<AssistantSkillReaders, AssistantSkillPlan>();

/** Provision T36 readers from the accepted plan and verified server context. */
export function bindAssistantSkillReaders(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  create: (context: ReaderContext) => AssistantSkillReaders | null,
): AssistantSkillReaders | undefined {
  if (
    !canRunAssistantSkill(plan, grant) ||
    plan.call.tool === "draft_simulation"
  ) {
    return undefined;
  }

  const { binding, command } = plan.request;
  const readers = create(
    Object.freeze({
      binding,
      grant,
      ledgerRevision:
        command.task === "equity_cap_table" ? command.revision : undefined,
      complianceSelection: plan.complianceSelection,
    }),
  );
  if (!readers) return undefined;

  const { readLedger, vaultReaders, readObligations } = readers;
  const bound = Object.freeze({
    readLedger,
    vaultReaders: vaultReaders && Object.freeze({ ...vaultReaders }),
    readObligations,
  });
  issuedReaders.set(bound, plan);
  return bound;
}

export function matchesAssistantSkillReaders(
  plan: AssistantSkillPlan,
  readers: AssistantSkillReaders,
): boolean {
  return issuedReaders.get(readers) === plan;
}
