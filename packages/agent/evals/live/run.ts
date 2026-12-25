import { readModelSettings } from "../../src/models/settings/index.ts";
import {
  assessModelUsage,
  reserveModelUsage,
} from "../../src/models/usage/index.ts";
import { liveCaseIds, prepareLiveCases, type LiveCaseId } from "./cases.ts";
import { attemptId, milestoneLimit, withEvalJournal } from "./journal.ts";

type Environment = Readonly<Record<string, string | undefined>>;
type Result = {
  caseId: LiveCaseId;
  passed: boolean;
  costUsdMicros: number;
};

const ciMarkers = [
  "CI",
  "CONTINUOUS_INTEGRATION",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "BUILDKITE",
  "CIRCLECI",
  "JENKINS_URL",
  "TEAMCITY_VERSION",
  "TF_BUILD",
];

function requestedBudget(value: string | undefined) {
  if (!value || !/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,6})?$/.test(value)) {
    return 0;
  }
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
}

export async function runLiveEvals(
  env: Environment,
  directory: string,
  emit: (result: Result) => void,
): Promise<boolean> {
  if (
    env.OPENCHARTER_LIVE_EVALS !== "1" ||
    ciMarkers.some((name) => env[name] !== undefined)
  ) {
    return false;
  }

  const id = attemptId.safeParse(env.OPENCHARTER_EVAL_ATTEMPT);
  const budget = requestedBudget(env.OPENCHARTER_EVAL_BUDGET_USD);
  if (!id.success || budget === 0) return false;

  try {
    const settings = readModelSettings({
      LLM_ENABLED: env.LLM_ENABLED,
      LLM_PROVIDER: env.LLM_PROVIDER,
      LLM_MODEL: env.LLM_MODEL,
      LLM_API_KEY: env.LLM_API_KEY,
      LLM_BASE_URL: env.LLM_BASE_URL,
      LLM_INPUT_USD_PER_MILLION_TOKENS: env.LLM_INPUT_USD_PER_MILLION_TOKENS,
      LLM_OUTPUT_USD_PER_MILLION_TOKENS: env.LLM_OUTPUT_USD_PER_MILLION_TOKENS,
      LLM_MAX_BILLABLE_INPUT_TOKENS: env.LLM_MAX_BILLABLE_INPUT_TOKENS,
      LLM_MAX_BILLABLE_OUTPUT_TOKENS: env.LLM_MAX_BILLABLE_OUTPUT_TOKENS,
      LLM_MAX_INPUT_TOKENS: env.LLM_MAX_BILLABLE_INPUT_TOKENS,
      LLM_MAX_OUTPUT_TOKENS: env.LLM_MAX_BILLABLE_OUTPUT_TOKENS,
      LLM_RUN_BUDGET_USD: "10",
      LLM_MONTHLY_BUDGET_USD: "10",
    });
    if (!settings.enabled) return false;

    const cases = prepareLiveCases(settings).flatMap(
      ({ attempt, ...fixture }) =>
        attempt.kind === "prepared" ? [{ attempt, ...fixture }] : [],
    );
    if (cases.length !== liveCaseIds.length) return false;

    return await withEvalJournal(directory, async (journal) => {
      if (journal.halted || journal.attempts.has(id.data)) return false;

      const allowance = Math.min(budget, milestoneLimit - journal.spent);
      let remaining = allowance;
      for (const [index, { attempt, caseId, answer }] of cases.entries()) {
        const check = reserveModelUsage(settings, "default", attempt.evidence, {
          runInputTokens: settings.maxInputTokens,
          runOutputTokens: settings.maxOutputTokens,
          runUsdMicros: remaining,
          monthlyUsdMicros: remaining,
        });
        if (check.kind !== "reserved") return false;

        if (index === 0) {
          await journal.append({
            kind: "attempt",
            id: id.data,
            budgetUsdMicros: allowance,
          });
        }
        await journal.append({
          kind: "reserve",
          caseId,
          costUsdMicros: check.reservation.maximum.costUsdMicros,
        });

        const outcome = await attempt
          .invoke()
          .catch(() => ({ kind: "ambiguous" as const }));
        const { settlement } = assessModelUsage(
          check.reservation,
          outcome.kind === "invalid-usage"
            ? { kind: "complete", usage: false }
            : outcome,
        );
        const status =
          settlement.kind === "settled"
            ? "verified"
            : settlement.kind === "halt"
              ? "halted"
              : "retained";
        const passed =
          status === "verified" &&
          outcome.kind === "complete" &&
          outcome.output.ok &&
          outcome.output.value.answer === answer;
        const costUsdMicros = settlement.charge.costUsdMicros;
        await journal.append({
          kind: "result",
          caseId,
          status,
          passed,
          costUsdMicros,
        });
        emit({ caseId, passed, costUsdMicros });
        if (!passed) return false;
        remaining -= costUsdMicros;
      }
      return true;
    });
  } catch {
    // Model or filesystem errors can contain credentials, payloads or paths.
    return false;
  }
}
