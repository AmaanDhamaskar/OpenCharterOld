import type { SimulationInputs } from "@opencharter/equity/server";
import type { openSimulatorSession } from "../../../../lib/equity/simulator-session";
import { Field, StructuredField } from "./fields";

export type OpeningChoices = NonNullable<
  Extract<
    Awaited<ReturnType<typeof openSimulatorSession>>,
    { ok: true }
  >["choices"]
>;

export function OpeningFields({
  choices,
  baseline,
  openingDate,
  revision,
}: {
  choices: OpeningChoices | null;
  baseline: SimulationInputs["baseline"] | undefined;
  openingDate: string | null;
  revision: string;
}) {
  if (baseline?.kind === "hypothetical") {
    return (
      <details>
        <summary className="cursor-pointer font-semibold">
          Fictional opening capitalization
        </summary>
        <StructuredField
          name="opening"
          label="Fictional opening balances (JSON)"
          value={baseline}
          description="Edit the share counts as strings. Stakeholder and class totals must each reconcile to fully diluted shares."
        />
      </details>
    );
  }
  if (!choices) return null;

  const singlePlan = choices.pools.length === 1 ? choices.pools[0] : null;
  const common = choices.classes.filter(
    ({ classType }) => classType === "COMMON",
  );
  const poolClass = singlePlan?.classIds[0] ?? common[0]?.id;
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="font-semibold">Approved opening</legend>
      <p className="text-text-secondary">
        As of <time dateTime={openingDate ?? undefined}>{openingDate}</time>
        {" · "}Ledger revision {revision}
      </p>
      <label className="grid gap-1">
        Pool destination
        <select
          name="destinationKind"
          defaultValue={singlePlan ? "plan" : "existing-class"}
          className="oc-input"
        >
          <option value="plan">Existing plan</option>
          <option value="existing-class">Existing common class</option>
          <option value="new-class">New scenario class</option>
        </select>
      </label>
      <Field
        label="Plan ID (for existing plan only)"
        name="poolPlan"
        list="simulator-plans"
        defaultValue={singlePlan?.planId}
      />
      <Field
        label="Pool class ID"
        name="poolClass"
        list="simulator-classes"
        defaultValue={poolClass}
        required
      />
      <Field
        label="Scenario pool holder ID"
        name="poolHolder"
        defaultValue="scenario-option-pool"
        required
      />
      <datalist id="simulator-plans">
        {choices.pools.map(({ planId, availableShares }) => (
          <option key={planId} value={planId}>
            {availableShares} shares available
          </option>
        ))}
      </datalist>
      <datalist id="simulator-classes">
        {choices.classes.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </datalist>
      <datalist id="simulator-holders">
        {choices.holders.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </datalist>
      {choices.instruments.length > 0 && (
        <details>
          <summary className="cursor-pointer">Outstanding instruments</summary>
          <ul className="break-all">
            {choices.instruments.map(
              ({ securityId, holderId, instrumentType, principal }) => (
                <li key={securityId}>
                  <bdi>{securityId}</bdi> · {instrumentType} ·{" "}
                  <bdi>{holderId}</bdi> · {principal.amount}{" "}
                  {principal.currency}
                </li>
              ),
            )}
          </ul>
        </details>
      )}
    </fieldset>
  );
}
