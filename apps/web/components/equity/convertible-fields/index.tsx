"use client";

import * as React from "react";
import {
  capitalizationRules,
  classIdentity,
  classPrefix,
  maxClauseLength,
  maxPeriods,
  maxRights,
  prefix,
  type ConvertibleClassChoice,
  type ConvertibleKind,
} from "./contract";
import { TermInput, TermSelect, TermTextarea } from "./controls";

const sectionClass = "grid min-w-0 gap-3 rounded border p-3";
const amountPattern = "\\+?[0-9]+(\\.[0-9]{1,10})?";
const fractionPattern = "(0(\\.[0-9]{1,10})?|1(\\.0{1,10})?)";
const discountPattern = "0(\\.[0-9]{1,10})?";

const yesNo = [
  ["yes", "Yes"],
  ["no", "No"],
] as const;
const triggers = [
  ["AUTOMATIC_ON_DATE", "Automatic on a date"],
  ["AUTOMATIC_ON_CONDITION", "Automatic on a condition"],
  ["ELECTIVE_AT_WILL", "Elective at will"],
  ["ELECTIVE_IN_RANGE", "Elective within a date range"],
  ["ELECTIVE_ON_CONDITION", "Elective on a condition"],
] as const;

const rights = Array.from({ length: maxRights }, (_, index) => {
  const count = String(index + 1);
  return [count, count] as const;
});
const periods = [
  ["0", "No rate periods"],
  ...Array.from({ length: maxPeriods }, (_, index) => {
    const count = String(index + 1);
    return [count, count] as const;
  }),
] as const;

function NoteTerms({ base }: { base: string }) {
  const [count, setCount] = React.useState("");
  return (
    <fieldset className={sectionClass}>
      <legend>Note interest</legend>
      <TermSelect
        label="Day count convention"
        name={base + "dayCount"}
        options={[
          ["ACTUAL_365", "Actual/365"],
          ["ACTUAL_360", "Actual/360"],
        ]}
        required
      />
      <TermSelect
        label="Interest payout"
        name={base + "payout"}
        options={[
          ["DEFERRED", "Deferred"],
          ["CASH", "Cash"],
        ]}
        required
      />
      <TermSelect
        label="Interest accrual period"
        name={base + "accrual"}
        options={[
          ["DAILY", "Daily"],
          ["MONTHLY", "Monthly"],
          ["QUARTERLY", "Quarterly"],
          ["SEMI_ANNUAL", "Semiannual"],
          ["ANNUAL", "Annual"],
        ]}
        required
      />
      <TermSelect
        label="Interest compounding"
        name={base + "compounding"}
        options={[
          ["COMPOUNDING", "Compound interest"],
          ["SIMPLE", "Simple interest"],
        ]}
        required
      />
      <TermSelect
        label="Number of interest rate periods"
        name={base + "periods"}
        options={periods}
        value={count}
        onValueChange={setCount}
        required
      />
      {Number(count) > 0 && (
        <p>
          Enter periods in date order. Use a decimal fraction for each rate
          (0.06 for 6%). With no end date, a rate continues until the next
          period starts, if any.
        </p>
      )}
      {Array.from({ length: Number(count) }, (_, index) => {
        const period = base + "rate." + index + ".";
        return (
          <fieldset key={index} className={sectionClass}>
            <legend>Interest rate period {index + 1}</legend>
            <TermInput
              label="Interest rate (decimal fraction)"
              name={period + "rate"}
              inputMode="decimal"
              maxLength={12}
              pattern={fractionPattern}
              required
            />
            <TermInput
              label="Accrual start date"
              name={period + "start"}
              type="date"
              required
            />
            <TermInput
              label="Accrual end date (optional)"
              name={period + "end"}
              type="date"
            />
          </fieldset>
        );
      })}
    </fieldset>
  );
}

function AdditionalTerms({ base }: { base: string }) {
  return (
    <details>
      <summary>Additional conversion terms (optional)</summary>
      <div className="mt-2 grid gap-3">
        <TermInput
          label="Trigger name (optional)"
          name={base + "nickname"}
          maxLength={4096}
        />
        <TermTextarea
          label="Trigger description (optional)"
          name={base + "description"}
          maxLength={maxClauseLength}
        />
        <p>Enter both parts of the exit multiple when it applies.</p>
        <TermInput
          label="Exit multiple numerator"
          name={base + "exitNumerator"}
          inputMode="decimal"
          maxLength={128}
          pattern={amountPattern}
        />
        <TermInput
          label="Exit multiple denominator"
          name={base + "exitDenominator"}
          inputMode="decimal"
          maxLength={128}
          pattern={amountPattern}
        />
        <TermTextarea
          label="Capitalization definition (optional)"
          name={base + "capitalization"}
          maxLength={maxClauseLength}
        />
        <fieldset className={sectionClass}>
          <legend>Capitalization rules (optional)</legend>
          <p>Complete all choices when recording structured rules.</p>
          {capitalizationRules.map(([rule, label]) => (
            <TermSelect
              key={rule}
              label={label}
              name={base + rule}
              emptyLabel="Unspecified"
              options={[
                ["yes", "Include"],
                ["no", "Exclude"],
              ]}
            />
          ))}
        </fieldset>
      </div>
    </details>
  );
}

function ConversionRight({
  kind,
  index,
  classChoices,
}: {
  kind: ConvertibleKind;
  index: number;
  classChoices: readonly ConvertibleClassChoice[];
}) {
  const [trigger, setTrigger] = React.useState("");
  const base = prefix + "right." + index + ".";
  const safe = kind === "safe";

  return (
    <fieldset className={sectionClass}>
      <legend>Conversion right {index + 1}</legend>
      <TermSelect
        label="Conversion trigger"
        name={base + "trigger"}
        options={triggers}
        value={trigger}
        onValueChange={setTrigger}
        required
      />
      {trigger === "AUTOMATIC_ON_DATE" && (
        <TermInput
          label="Trigger date"
          name={base + "date"}
          type="date"
          required
        />
      )}
      {trigger === "ELECTIVE_IN_RANGE" && (
        <>
          <TermInput
            label="First election date"
            name={base + "start"}
            type="date"
            required
          />
          <TermInput
            label="Last election date"
            name={base + "end"}
            type="date"
            required
          />
        </>
      )}
      {(trigger === "AUTOMATIC_ON_CONDITION" ||
        trigger === "ELECTIVE_ON_CONDITION") && (
        <TermTextarea
          label="Trigger condition"
          name={base + "condition"}
          maxLength={maxClauseLength}
          required
        />
      )}
      <TermSelect
        label="Conversion target"
        name={base + "target"}
        options={[
          ["future", "Future-round stock"],
          ...classChoices.map(({ id, label }) => {
            const identity = classIdentity(id);
            return [classPrefix + identity, label + " · " + identity] as const;
          }),
        ]}
        required
      />
      <TermSelect
        label="Most favored nation (MFN)"
        name={base + "mfn"}
        options={yesNo}
        emptyLabel={safe ? "Select" : "Unspecified"}
        required={safe}
      />
      <TermInput
        label="Valuation cap in investment currency (optional)"
        name={base + "cap"}
        inputMode="decimal"
        maxLength={128}
        pattern={amountPattern}
      />
      {safe && (
        <TermSelect
          label="SAFE cap timing (required with a cap)"
          name={base + "timing"}
          options={[
            ["PRE_MONEY", "Pre-money"],
            ["POST_MONEY", "Post-money"],
          ]}
          emptyLabel="Unspecified"
        />
      )}
      <TermInput
        label="Conversion discount as a decimal fraction (optional)"
        name={base + "discount"}
        inputMode="decimal"
        maxLength={12}
        pattern={discountPattern}
      />
      {!safe && <NoteTerms base={base} />}
      <AdditionalTerms base={base} />
    </fieldset>
  );
}

export function ConvertibleFields({
  kind,
  classChoices,
}: {
  kind: ConvertibleKind;
  classChoices: readonly ConvertibleClassChoice[];
}) {
  const [rightCount, setRightCount] = React.useState("1");
  return (
    <fieldset className={sectionClass}>
      <legend>
        {kind === "safe" ? "SAFE terms" : "Convertible note terms"}
      </legend>
      <input type="hidden" name={prefix + "kind"} value={kind} />
      <TermInput
        label={kind === "safe" ? "Investment amount" : "Principal amount"}
        name={prefix + "amount"}
        inputMode="decimal"
        maxLength={128}
        pattern={amountPattern}
        required
      />
      <TermInput
        label="Currency (three uppercase letters)"
        name={prefix + "currency"}
        maxLength={3}
        pattern="[A-Z]{3}"
        required
      />
      <TermInput
        label="Seniority (1 is highest)"
        name={prefix + "seniority"}
        inputMode="numeric"
        maxLength={10}
        pattern="[1-9][0-9]*"
        required
      />
      <TermInput
        label="Pro rata entitlement as a decimal fraction (optional)"
        name={prefix + "proRata"}
        inputMode="decimal"
        maxLength={12}
        pattern={fractionPattern}
      />
      <p>Enter decimal fractions such as 0.15 for 15%.</p>
      <TermSelect
        label="Number of conversion rights"
        name={prefix + "rights"}
        options={rights}
        value={rightCount}
        onValueChange={setRightCount}
        required
      />
      {Array.from({ length: Number(rightCount) }, (_, index) => (
        <ConversionRight
          key={index}
          kind={kind}
          index={index}
          classChoices={classChoices}
        />
      ))}
    </fieldset>
  );
}
