import { Button, ConfirmationDialog } from "@opencharter/ui";
import { groupDigits } from "./presentation";
import styles from "./results.module.css";
import type { FinancingProposal } from "./result-types";

const missing = "To be supplied";
const poolLabels = {
  fixed: "Fixed share addition",
  minimum: "Minimum available pool at close",
};

function money(value: string | null): string {
  return value === null ? missing : `USD ${groupDigits(value)}`;
}

export function FinancingDraft({
  proposal,
  onConfirmSimulatorHandoff,
}: {
  proposal: FinancingProposal;
  onConfirmSimulatorHandoff?: (
    proposal: Readonly<FinancingProposal>,
  ) => void | Promise<void>;
}) {
  const {
    cash,
    valuation,
    valuationBasis,
    poolKind,
    poolValue,
    poolTiming,
    leadCash,
  } = proposal;
  const poolUnit = { fixed: " shares", minimum: "%" };
  const facts = [
    ["Round amount", money(cash)],
    ["Valuation", money(valuation)],
    ["Valuation basis", valuationBasis ?? missing],
    ["Option pool method", poolKind === null ? missing : poolLabels[poolKind]],
    [
      "Option pool amount",
      poolValue === null
        ? missing
        : groupDigits(poolValue) +
          (poolKind === null ? "" : poolUnit[poolKind]),
    ],
    ["Option pool timing", poolTiming ?? missing],
    ["Lead investor amount", money(leadCash)],
  ];

  return (
    <>
      <p>Confirm these assumptions before continuing to the simulator.</p>
      <dl className={styles.facts}>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {onConfirmSimulatorHandoff && (
        <ConfirmationDialog
          key={JSON.stringify(proposal)}
          trigger={<Button>Review simulator handoff</Button>}
          title="Confirm simulator handoff"
          effect="Continue with these draft assumptions in the simulator. Review and complete the inputs there before running a calculation."
          action="Confirm and continue"
          onConfirm={() => onConfirmSimulatorHandoff({ ...proposal })}
        />
      )}
    </>
  );
}
