"use client";

import { useId, useState, type ComponentProps } from "react";
import { ConvertibleFields } from "../../../../components/equity/convertible-fields";
import {
  availableClasses,
  maxExemptions,
  terminationReasons,
  type Choice,
  type IssuanceChoices,
  type IssuanceKind,
} from "./contract";

const fieldClass = "oc-field w-full min-w-0";
const moneyPattern = "\\+?[0-9]+(\\.[0-9]{1,10})?";
const wholeSharesPattern = "\\+?[0-9]+(\\.0{1,10})?";

function Field({
  label,
  ...props
}: ComponentProps<"input"> & { label: string }) {
  return (
    <label className="grid gap-1">
      {label}
      <input className={fieldClass} {...props} />
    </label>
  );
}

function ChoiceField({
  label,
  choices,
  ...props
}: ComponentProps<"select"> & {
  label: string;
  choices: readonly Pick<Choice, "value" | "label">[];
}) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{label}</label>
      <select className={fieldClass} {...props} id={id}>
        {!props.multiple && <option value="">Select</option>}
        {choices.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}

function options(values: Record<string, string>) {
  return Object.entries(values).map(([value, label]) => ({ value, label }));
}

function MoneyFields({
  name,
  label,
  required = true,
}: {
  name: string;
  label: string;
  required?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        label={required ? label : label + " (optional)"}
        name={name + "Amount"}
        inputMode="decimal"
        maxLength={128}
        pattern={moneyPattern}
        required={required}
      />
      <Field
        label={label + " currency" + (required ? "" : " (optional)")}
        name={name + "Currency"}
        maxLength={3}
        pattern="[A-Z]{3}"
        required={required}
      />
    </div>
  );
}

function OptionFields({ choices }: { choices: IssuanceChoices }) {
  const [vesting, setVesting] = useState("");
  const vestingChoices = [
    ...(choices.conditions.length
      ? [{ value: "v1", label: "Posted conditions (OCF v1)" }]
      : []),
    ...(choices.templates.length
      ? [{ value: "v2", label: "Posted template (OCF v2)" }]
      : []),
  ];
  return (
    <>
      <ChoiceField
        label="Option grant type"
        name="grantType"
        choices={options({ ISO: "ISO", NSO: "NSO", INTL: "International" })}
        required
      />
      <MoneyFields label="Exercise price" name="exercise" />
      <ChoiceField
        label="Early exercise allowed"
        name="earlyExercise"
        choices={options({ yes: "Yes", no: "No" })}
        required
      />
      <Field label="Expiration date (optional)" name="expiration" type="date" />
      {vestingChoices.length > 0 && (
        <ChoiceField
          label="Option vesting (optional)"
          name="vesting"
          choices={vestingChoices}
          value={vesting}
          onChange={(event) => setVesting(event.currentTarget.value)}
        />
      )}
      {vesting === "v1" && (
        <ChoiceField
          label="Vesting conditions"
          name="conditions"
          choices={choices.conditions}
          required
        />
      )}
      {vesting === "v2" && (
        <>
          <ChoiceField
            label="Vesting template"
            name="template"
            choices={choices.templates}
            required
          />
          <Field
            label="Vesting start date"
            name="vestingStart"
            type="date"
            required
          />
        </>
      )}
      <details>
        <summary>Termination exercise windows (optional)</summary>
        <div className="mt-3 grid gap-3">
          {Object.entries(terminationReasons).map(([reason, label]) => (
            <fieldset key={reason} className="grid gap-2 sm:grid-cols-2">
              <legend>{label}</legend>
              <Field
                label="Period"
                name={reason + "Period"}
                inputMode="numeric"
                pattern="[0-9]{1,5}"
                maxLength={5}
              />
              <ChoiceField
                label="Unit"
                name={reason + "Unit"}
                choices={options({
                  DAYS: "Days",
                  MONTHS: "Months",
                  YEARS: "Years",
                })}
              />
            </fieldset>
          ))}
        </div>
      </details>
    </>
  );
}

function WarrantFields() {
  const [trigger, setTrigger] = useState("");
  return (
    <>
      <MoneyFields label="Purchase price" name="purchase" />
      <MoneyFields label="Exercise price" name="exercise" />
      <Field label="Expiration date (optional)" name="expiration" type="date" />
      <ChoiceField
        label="Exercise trigger"
        name="warrantTrigger"
        choices={options({
          ELECTIVE_AT_WILL: "Elective at will",
          ELECTIVE_IN_RANGE: "Elective within a date range",
        })}
        required
        value={trigger}
        onChange={(event) => setTrigger(event.currentTarget.value)}
      />
      {trigger === "ELECTIVE_IN_RANGE" && (
        <>
          <Field
            label="First exercise date"
            name="exerciseStart"
            type="date"
            required
          />
          <Field
            label="Last exercise date"
            name="exerciseEnd"
            type="date"
            required
          />
        </>
      )}
    </>
  );
}

function StockFields({
  kind,
  choices,
}: {
  kind: "common" | "preferred" | "rsa";
  choices: IssuanceChoices;
}) {
  return (
    <>
      <MoneyFields label="Share price" name="share" />
      <MoneyFields label="Cost basis" name="costBasis" required={false} />
      {kind !== "rsa" && (
        <label className="flex gap-2">
          <input type="checkbox" name="foundersStock" value="yes" />
          Founder stock
        </label>
      )}
      {(kind === "rsa" || choices.conditions.length > 0) && (
        <ChoiceField
          label={
            kind === "rsa"
              ? "Restricted stock vesting conditions (OCF v1)"
              : "Stock vesting conditions (OCF v1, optional)"
          }
          name="conditions"
          choices={choices.conditions}
          required={kind === "rsa"}
        />
      )}
      {choices.legends.length > 0 && (
        <ChoiceField
          label="Stock legends (optional)"
          name="legend"
          choices={choices.legends}
          multiple
        />
      )}
    </>
  );
}

function ExemptionFields() {
  const [count, setCount] = useState(0);
  return (
    <details>
      <summary>Securities law exemptions (optional)</summary>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1">
          Number of exemptions
          <select
            name="exemptionCount"
            className={fieldClass}
            value={count}
            onChange={(event) => setCount(Number(event.currentTarget.value))}
          >
            <option value="0">None recorded</option>
            {Array.from({ length: maxExemptions }, (_, index) => (
              <option key={index} value={index + 1}>
                {index + 1}
              </option>
            ))}
          </select>
        </label>
        {Array.from({ length: count }, (_, index) => (
          <fieldset key={index} className="grid gap-3">
            <legend>Exemption {index + 1}</legend>
            <Field
              label="Jurisdiction"
              name={`exemption.${index}.jurisdiction`}
              maxLength={4096}
              required
            />
            <label className="grid gap-1">
              Recorded exemption
              <textarea
                className={fieldClass}
                name={`exemption.${index}.description`}
                maxLength={4096}
                required
              />
            </label>
          </fieldset>
        ))}
      </div>
    </details>
  );
}

export function IssuanceFields({
  kind,
  choices,
}: {
  kind: Exclude<IssuanceKind, "financing">;
  choices: IssuanceChoices;
}) {
  const [stockClass, setStockClass] = useState("");
  const classId = choices.classes.find(({ value }) => value === stockClass)?.id;
  const plans = choices.plans.filter(({ classIds }) =>
    classIds.includes(classId),
  );
  return (
    <>
      <ChoiceField
        label="Stakeholder"
        name="holder"
        choices={choices.holders}
        required
      />
      <Field label="Issuance date" name="date" type="date" required />
      <Field
        label="Instrument reference"
        name="customId"
        maxLength={256}
        required
      />
      {kind === "safe" || kind === "note" ? (
        <ConvertibleFields kind={kind} classChoices={choices.classes} />
      ) : (
        <>
          <ChoiceField
            label="Stock class"
            name="stockClass"
            choices={availableClasses(kind, choices)}
            value={stockClass}
            onChange={(event) => setStockClass(event.currentTarget.value)}
            required
          />
          <Field
            label="Whole shares"
            name="quantity"
            inputMode="numeric"
            maxLength={128}
            pattern={wholeSharesPattern}
            required
          />
          {kind !== "warrant" && plans.length > 0 && (
            <ChoiceField
              key={stockClass}
              label="Stock plan (optional)"
              name="plan"
              choices={plans}
            />
          )}
          {kind === "option" ? (
            <OptionFields choices={choices} />
          ) : kind === "warrant" ? (
            <WarrantFields />
          ) : (
            <StockFields kind={kind} choices={choices} />
          )}
        </>
      )}
      <ExemptionFields />
      <details>
        <summary>Consideration and approval dates (optional)</summary>
        <div className="mt-3 grid gap-3">
          <label className="grid gap-1">
            Consideration
            <textarea
              className={fieldClass}
              name="consideration"
              maxLength={4096}
            />
          </label>
          <Field label="Board approval date" name="boardApproval" type="date" />
          <Field
            label="Stockholder approval date"
            name="stockholderApproval"
            type="date"
          />
        </div>
      </details>
    </>
  );
}

export function FinancingFields({
  kind,
  choices,
}: {
  kind: IssuanceKind;
  choices: IssuanceChoices;
}) {
  const [include, setInclude] = useState(false);
  if (kind === "rsa" || kind === "option") return null;
  const standalone = kind === "financing";
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend>Completed financing</legend>
      {!standalone && (
        <label className="flex gap-2">
          <input
            type="checkbox"
            name="recordFinancing"
            value="yes"
            checked={include}
            onChange={(event) => setInclude(event.currentTarget.checked)}
          />
          Record this instrument in a completed financing
        </label>
      )}
      {(standalone || include) && (
        <>
          <Field
            label="Financing name"
            name="financingName"
            maxLength={4096}
            required
          />
          <Field
            label="Financing date"
            name="financingDate"
            type="date"
            required
          />
          {!!choices.priorIssuances.length && (
            <ChoiceField
              label={
                standalone
                  ? "Posted instruments"
                  : "Additional posted instruments"
              }
              name="priorIssuance"
              choices={choices.priorIssuances}
              multiple
              required={standalone}
            />
          )}
          <p>
            The financing uses each linked instrument’s recorded investor, date
            and amounts.
          </p>
        </>
      )}
    </fieldset>
  );
}
