import type { SimulationInputs } from "@opencharter/equity/server";
import { useRef, useState } from "react";
import { Field, StructuredField } from "./fields";
import type { OpeningChoices } from "./opening-fields";
import { noteTerms, safeTerms } from "./term-templates";

type Financing = SimulationInputs["financing"];
type FinancingKind = Financing["kind"];
type Round = Extract<Financing, { kind: "safes" }>["round"];

function InvestorFields({
  round,
  onEdit,
}: {
  round: Round | undefined;
  onEdit: () => void;
}) {
  const [rows, setRows] = useState(() =>
    (round?.checks ?? []).map((check, id) => ({ ...check, id })),
  );
  const nextId = useRef(rows.length);

  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="font-semibold">Investor allocations</legend>
      {rows.map(({ id, holderId, cash }, index) => (
        <div className="grid min-w-0 gap-2" key={id}>
          <Field
            name="investor"
            label={`Investor ${index + 1} holder ID`}
            list="simulator-holders"
            defaultValue={holderId}
            required
          />
          <Field
            name="investment"
            label={`Investor ${index + 1} cash amount`}
            inputMode="decimal"
            defaultValue={cash}
            required
          />
          <button
            type="button"
            className="oc-button justify-self-start"
            onClick={() => {
              setRows(rows.filter((row) => row.id !== id));
              onEdit();
            }}
          >
            Remove investor {index + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="oc-button justify-self-start"
        disabled={rows.length >= 1000}
        onClick={() => {
          setRows([...rows, { id: nextId.current++, holderId: "", cash: "" }]);
          onEdit();
        }}
      >
        Add investor
      </button>
      <Field
        name="remainder"
        label="Remainder buyer holder ID (optional)"
        list="simulator-holders"
        defaultValue={round?.remainderHolderId}
      />
    </fieldset>
  );
}

export function FinancingFields({
  financing,
  initialCurrency,
  initialKind,
  instruments,
  onEdit,
  compact,
}: {
  financing: Financing | undefined;
  initialCurrency: string;
  initialKind: FinancingKind;
  instruments: OpeningChoices["instruments"];
  onEdit: () => void;
  compact: boolean;
}) {
  const [kind, setKind] = useState<FinancingKind>(initialKind);
  const [target, setTarget] = useState(financing?.pool.kind === "target");
  const initialPool = financing?.pool;
  const [poolTiming, setPoolTiming] = useState<Financing["pool"]["timing"]>(
    initialPool?.timing ?? "pre-money",
  );
  const round: Round | undefined = financing?.round;
  const safe = financing?.kind === "safes" ? financing : null;
  const notes = financing?.kind === "notes" ? financing : null;
  const fixedIncrease =
    initialPool?.kind === "fixed" ? initialPool.increaseShares : "0";
  const initialTarget =
    initialPool?.kind === "target" ? initialPool.targetAvailableFraction : "";
  const conversionTerms =
    kind === "safes"
      ? (safe?.instruments ?? safeTerms(instruments, initialCurrency))
      : (notes?.notes ?? noteTerms(instruments, initialCurrency));
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="font-semibold">Round and pool</legend>
      <label className="grid gap-1">
        Financing route
        <select
          name="financing"
          value={kind}
          className="oc-input"
          onChange={(event) => {
            const next = event.target.value;
            if (next === "priced" || next === "safes" || next === "notes") {
              setKind(next);
              setTarget(false);
            }
          }}
        >
          <option value="priced">Priced round</option>
          <option value="safes">Priced round with SAFE conversions</option>
          <option value="notes">Priced round with note conversions</option>
        </select>
      </label>
      <Field
        name="currency"
        label="Currency"
        defaultValue={initialCurrency}
        pattern="[A-Z]{3}"
        required
      />
      <Field
        name="cash"
        label="Round size"
        inputMode="decimal"
        defaultValue={round?.baseCash}
        required
      />
      <label className="grid gap-1">
        Valuation basis
        <select
          name="valuationBasis"
          defaultValue={round?.valuation.basis}
          className="oc-input"
        >
          <option value="pre-money">Pre-money</option>
          <option value="post-money">Post-money</option>
        </select>
      </label>
      <Field
        name="valuation"
        label="Valuation"
        inputMode="decimal"
        defaultValue={round?.valuation.amount}
        required
      />
      <Field
        name="roundClass"
        label="Cash issuance class ID"
        list="simulator-classes"
        defaultValue={round?.classId ?? "scenario-round"}
        required
      />
      <label className="grid gap-1">
        Pool method
        <select
          name="poolKind"
          value={target ? "target" : "fixed"}
          onChange={(event) => setTarget(event.target.value === "target")}
          className="oc-input"
        >
          <option value="fixed">Fixed share increase</option>
          {kind === "priced" && (
            <option value="target">Minimum available pool target</option>
          )}
        </select>
      </label>
      <label className="grid gap-1">
        Pool timing
        <select
          name="poolTiming"
          value={kind === "safes" ? "pre-money" : poolTiming}
          className="oc-input"
          onChange={(event) =>
            setPoolTiming(
              event.target.value === "post-money" ? "post-money" : "pre-money",
            )
          }
        >
          <option value="pre-money">Pre-money</option>
          {kind !== "safes" && <option value="post-money">Post-money</option>}
        </select>
      </label>
      <Field
        key={String(target)}
        name="poolAmount"
        label={
          target
            ? "Pool target (fraction, e.g. 0.10 for 10%)"
            : "Fixed pool increase (shares)"
        }
        inputMode={target ? "decimal" : "numeric"}
        defaultValue={target ? initialTarget : fixedIncrease}
        required
      />
      <InvestorFields round={round} onEdit={onEdit} />
      {kind !== "notes" && (
        <details open={Boolean(round?.participation)}>
          <summary className="cursor-pointer">Pro rata participation</summary>
          <label className="grid gap-1">
            Participation mode
            <select
              name="participation"
              defaultValue={round?.participation?.mode ?? ""}
              className="oc-input"
            >
              <option value="">None</option>
              <option value="included">Within the base round</option>
              <option value="extra">Above the base round</option>
            </select>
          </label>
          <StructuredField
            label="Participating holder IDs (JSON)"
            description='Use an array of identifiers, for example ["buyer"].'
            name="participants"
            value={round?.participation?.holderIds ?? []}
            compact={compact}
          />
        </details>
      )}
      {kind === "safes" && (
        <>
          <label className="flex items-baseline gap-2">
            <input
              type="checkbox"
              name="includeSafes"
              defaultChecked={safe?.includeSafeConversions}
            />
            Include converted SAFE shares in round pricing
          </label>
          <label className="grid gap-1">
            SAFE share rounding
            <select
              name="rounding"
              defaultValue={safe?.rounding}
              className="oc-input"
            >
              <option value="floor">Floor to whole shares</option>
              <option value="exact">Require whole shares</option>
            </select>
          </label>
          <label className="grid gap-1">
            SAFE conversion price tie-break
            <select
              name="tieBreak"
              defaultValue={safe?.tieBreak}
              className="oc-input"
            >
              <option value="cap">Use cap price</option>
              <option value="financing">Use financing price</option>
            </select>
          </label>
        </>
      )}
      {kind === "notes" && (
        <Field
          name="conversionDate"
          label="Note conversion date"
          type="date"
          defaultValue={notes?.conversionDate}
          required
        />
      )}
      {kind !== "priced" && (
        <StructuredField
          key={kind}
          name="instruments"
          label={
            kind === "safes"
              ? "SAFE conversion terms (JSON)"
              : "Note conversion terms (JSON)"
          }
          description="Complete each instrument's terms. For SAFEs, use null for an absent cap or discount."
          value={conversionTerms}
          compact={compact}
        />
      )}
    </fieldset>
  );
}
