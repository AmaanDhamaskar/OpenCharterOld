"use client";

import { useId, useState } from "react";
import { SuccessorFields } from "../../../../components/equity/successor-fields";
import {
  stockChoiceKey,
  stockChoiceLabel,
  type StockChoice,
  type StockChoices,
} from "../../../../lib/equity/successor-fields/contract";
import { eventFields, type ChangeKind, type Source } from "./contract";

const fieldClass = "oc-field w-full min-w-0";

function TextField({
  name,
  label,
  type = "text",
  maxLength = 128,
  required = true,
}: {
  name: string;
  label: string;
  type?: "text" | "date";
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <input className={fieldClass} {...{ name, type, maxLength, required }} />
    </label>
  );
}

export function ChangeReference({
  label,
  name,
  choices,
  selected,
  onChange,
}: {
  label: string;
  name: string;
  choices: readonly (StockChoice & { objectId?: string })[];
  selected?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <select
        className={fieldClass}
        name={name}
        defaultValue={selected === undefined ? "" : undefined}
        value={selected}
        onChange={(event) => onChange?.(event.currentTarget.value)}
        required
      >
        <option value="">Choose an option</option>
        {choices.map((item) => {
          const key = stockChoiceKey(item.objectId ?? item.id);
          return (
            <option key={key} value={key}>
              {stockChoiceLabel(item)}
            </option>
          );
        })}
      </select>
    </label>
  );
}

export function EventFields({
  kind,
  source,
  stock,
}: {
  kind: ChangeKind;
  source: Source;
  stock: StockChoices;
}) {
  const [eventDate, setEventDate] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const fields = eventFields(kind, source);
  const advancedMode = advanced || fields.requiresAdvanced;
  const help = useId();
  const hasSuccessors = fields.results || fields.balance;

  return (
    <>
      <label className="grid gap-1">
        Effective date
        <input
          name="date"
          type="date"
          className={fieldClass}
          min={source.date || undefined}
          value={eventDate}
          onChange={(event) => setEventDate(event.currentTarget.value)}
          required
        />
      </label>
      {fields.quantity && <TextField name="quantity" label="Quantity" />}
      {(fields.principal || kind === "repurchase") && (
        <>
          <TextField
            name="amount"
            label={
              fields.principal
                ? "Principal amount"
                : "Repurchase price per share"
            }
          />
          <TextField name="currency" label="Currency" maxLength={3} />
        </>
      )}
      {(fields.trigger || kind === "start") && (
        <ChangeReference
          label={fields.trigger ? "Recorded trigger" : "Vesting condition"}
          name="reference"
          choices={fields.trigger ? source.triggers : source.conditions}
        />
      )}
      {fields.reason && (
        <label className="grid gap-1">
          Recorded reason
          <textarea
            name="reason"
            className={fieldClass}
            maxLength={4096}
            required
          />
        </label>
      )}
      {fields.consideration && (
        <label className="grid gap-1">
          Recorded consideration (optional)
          <textarea
            name="consideration"
            className={fieldClass}
            maxLength={4096}
          />
        </label>
      )}
      {kind === "reserve" && (
        <>
          <TextField name="shares_reserved" label="New authorized reserve" />
          <TextField
            name="board_approval_date"
            label="Board approval date (optional)"
            type="date"
            required={false}
          />
          <TextField
            name="stockholder_approval_date"
            label="Stockholder approval date (optional)"
            type="date"
            required={false}
          />
        </>
      )}
      {hasSuccessors && !fields.requiresAdvanced && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={advanced}
            onChange={(event) => setAdvanced(event.currentTarget.checked)}
          />
          Enter advanced OCF issuance records
        </label>
      )}
      {advancedMode ? (
        <>
          <input type="hidden" name="mode" value="advanced" />
          <label className="grid gap-1">
            Advanced OCF issuance records
            <textarea
              name="advanced"
              className={fieldClass}
              rows={8}
              maxLength={250_000}
              aria-describedby={help}
              required
            />
          </label>
          <div id={help} className="grid gap-2">
            <p>
              Enter complete OCF issuances in one JSON object. Use the event
              date, new IDs and exact decimal strings.
            </p>
            <ul className="list-disc pl-5">
              {fields.results && (
                <li>
                  <code>results</code> for the resulting issuances
                </li>
              )}
              {fields.balance && (
                <li>
                  <code>balance</code> for a retained issuance, when applicable
                </li>
              )}
              {fields.capitalization && (
                <li>
                  <code>capitalization_definition</code> for the recorded
                  closing definition, when applicable
                </li>
              )}
            </ul>
            {!fields.results && (
              <p>Use an empty object for a full retirement.</p>
            )}
          </div>
        </>
      ) : (
        <SuccessorFields
          eventDate={eventDate}
          includeResult={fields.results}
          allowBalance={fields.stockBalance}
          choices={stock}
        />
      )}
      {hasSuccessors && (
        <label className="flex items-center gap-2">
          <input type="checkbox" name="successor_evidence" />
          Apply the evidence versions below to the resulting and retained
          issuances
        </label>
      )}
    </>
  );
}
