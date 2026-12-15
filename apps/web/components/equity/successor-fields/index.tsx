"use client";

import { useId, useState } from "react";
import {
  includeBalanceField,
  maxExemptions,
  stockChoiceKey,
  stockChoiceLabel,
  stockField,
  stockLegendField,
  type StockChoice,
  type StockChoices,
  type StockSlot,
  type SuccessorFieldsContext,
} from "../../../lib/equity/successor-fields/contract";

const textFields = [
  { key: "id", label: "Issuance object ID", maxLength: 256 },
  { key: "security_id", label: "Security ID", maxLength: 256 },
  { key: "custom_id", label: "Certificate ID", maxLength: 256 },
  { key: "quantity", label: "Share quantity", maxLength: 128 },
  { key: "price", label: "Price per share", maxLength: 128 },
  { key: "currency", label: "Currency (three-letter code)", maxLength: 3 },
] as const;

const fieldClass = "oc-field w-full min-w-0";

function ChoiceField({
  name,
  label,
  choices,
  required = false,
}: {
  name: string;
  label: string;
  choices: readonly StockChoice[];
  required?: boolean;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <select
        className={fieldClass}
        name={name}
        defaultValue=""
        required={required}
      >
        <option value="">
          {required ? "Choose an option" : "None selected"}
        </option>
        {choices.map((item) => (
          <option key={item.id} value={stockChoiceKey(item.id)}>
            {stockChoiceLabel(item)}
          </option>
        ))}
      </select>
    </label>
  );
}

function ExemptionFields({ slot }: { slot: StockSlot }) {
  const [count, setCount] = useState(0);
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend>Securities law exemptions</legend>
      {Array.from({ length: count }, (_, index) => (
        <fieldset className="grid min-w-0 gap-2" key={index}>
          <legend>Exemption {index + 1}</legend>
          <label className="grid gap-1">
            Jurisdiction
            <input
              className={fieldClass}
              name={stockField(slot, "exemption." + index + ".jurisdiction")}
              maxLength={4096}
              required
            />
          </label>
          <label className="grid gap-1">
            Description
            <textarea
              className={fieldClass}
              name={stockField(slot, "exemption." + index + ".description")}
              rows={3}
              maxLength={4096}
              required
            />
          </label>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          className="oc-button"
          type="button"
          disabled={count === maxExemptions}
          onClick={() => setCount(count + 1)}
        >
          Add exemption
        </button>
        {count > 0 && (
          <button
            className="oc-button"
            type="button"
            onClick={() => setCount(count - 1)}
          >
            Remove last exemption
          </button>
        )}
      </div>
    </fieldset>
  );
}

function IssuanceFields({
  slot,
  eventDate,
  choices,
}: {
  slot: StockSlot;
  eventDate: string;
  choices: StockChoices;
}) {
  const dateId = useId();
  const name = (key: string) => stockField(slot, key);
  return (
    <fieldset className="grid min-w-0 gap-3" aria-describedby={dateId}>
      <legend>{slot === "result" ? "Resulting stock" : "Balance stock"}</legend>
      <p id={dateId}>
        {eventDate ? "Event date " + eventDate : "Choose the event date."}
      </p>
      {textFields.map(({ key, label, maxLength }) => (
        <label className="grid gap-1" key={key}>
          {label}
          <input
            className={fieldClass}
            name={name(key)}
            inputMode={
              key === "quantity" || key === "price" ? "decimal" : undefined
            }
            maxLength={maxLength}
            required
          />
        </label>
      ))}
      <ChoiceField
        name={name("stakeholder_id")}
        label="Holder"
        choices={choices.holders}
        required
      />
      <ChoiceField
        name={name("stock_class_id")}
        label="Stock class"
        choices={choices.classes}
        required
      />
      <ChoiceField
        name={name("stock_plan_id")}
        label="Stock plan (optional)"
        choices={choices.plans}
      />
      <ChoiceField
        name={name("vesting_terms_id")}
        label="Vesting terms (optional)"
        choices={choices.vestingTerms}
      />
      <label className="grid gap-1">
        Issuance type (optional)
        <select
          className={fieldClass}
          name={name("issuance_type")}
          defaultValue=""
        >
          <option value="">None selected</option>
          <option value="RSA">Restricted stock award</option>
          <option value="FOUNDERS_STOCK">Founders stock</option>
        </select>
      </label>
      {choices.legends.length > 0 && (
        <fieldset className="grid min-w-0 gap-2">
          <legend>Stock legends</legend>
          {choices.legends.map((item) => (
            <label className="flex items-start gap-2" key={item.id}>
              <input
                type="checkbox"
                name={stockLegendField(slot, item.id)}
              />
              <span className="break-all">{stockChoiceLabel(item)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <ExemptionFields slot={slot} />
    </fieldset>
  );
}

export function SuccessorFields({
  eventDate,
  includeResult,
  allowBalance,
  choices,
  initialIncludeBalance = false,
}: SuccessorFieldsContext & { initialIncludeBalance?: boolean }) {
  const [includeBalance, setIncludeBalance] = useState(initialIncludeBalance);
  return (
    <>
      {includeResult && (
        <IssuanceFields slot="result" eventDate={eventDate} choices={choices} />
      )}
      {allowBalance && (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name={includeBalanceField}
              checked={includeBalance}
              onChange={(event) =>
                setIncludeBalance(event.currentTarget.checked)
              }
            />
            Enter a retained stock balance
          </label>
          {includeBalance && (
            <IssuanceFields
              slot="balance"
              eventDate={eventDate}
              choices={choices}
            />
          )}
        </>
      )}
    </>
  );
}
