"use client";

import { useId, useState, type ReactNode } from "react";
import { SuccessorFields } from "../../../../components/equity/successor-fields";
import {
  includeBalanceField,
  stockChoiceKey,
  stockChoiceLabel,
  stockField,
  type StockChoice,
  type StockChoices,
} from "../../../../lib/equity/successor-fields/contract";
import {
  eventFields,
  maxSuccessorEvidence,
  type ChangeKind,
  type Source,
} from "./contract";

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

function issuanceChoice(record: unknown, label: string) {
  if (
    record &&
    typeof record === "object" &&
    "id" in record &&
    typeof record.id === "string" &&
    record.id.length > 0 &&
    record.id.length <= 256
  )
    return [{ id: record.id, label }];
  return [];
}

function advancedChoices(
  value: string,
  fields: ReturnType<typeof eventFields>,
) {
  let input: unknown;
  try {
    input = JSON.parse(value);
  } catch {
    return [];
  }
  if (!input || typeof input !== "object") return [];

  const results =
    fields.results && "results" in input && Array.isArray(input.results)
      ? input.results
          .slice(0, maxSuccessorEvidence - 1)
          .flatMap((record: unknown) =>
            issuanceChoice(record, "Resulting issuance"),
          )
      : [];
  const balance =
    fields.balance && "balance" in input
      ? issuanceChoice(input.balance, "Retained issuance")
      : [];
  return [...results, ...balance];
}

export function EventFields({
  kind,
  source,
  stock,
  renderEvidence,
}: {
  kind: ChangeKind;
  source: Source;
  stock: StockChoices;
  renderEvidence: (issuances: readonly StockChoice[]) => ReactNode;
}) {
  const [eventDate, setEventDate] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [stockIds, setStockIds] = useState({ result: "", balance: "" });
  const [advancedIssuances, setAdvancedIssuances] = useState<StockChoice[]>([]);
  const fields = eventFields(kind, source);
  const advancedMode = advanced || fields.requiresAdvanced;
  const help = useId();
  const hasSuccessors = fields.results || fields.balance;
  const issuances = advancedMode
    ? advancedIssuances
    : [
        ...issuanceChoice({ id: stockIds.result }, "Resulting issuance"),
        ...issuanceChoice({ id: stockIds.balance }, "Retained issuance"),
      ];
  const distinctIssuances = [
    ...new Map(issuances.map((item) => [item.id, item])).values(),
  ];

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
            onChange={(event) => {
              setAdvanced(event.currentTarget.checked);
              setStockIds({ result: "", balance: "" });
              setAdvancedIssuances([]);
            }}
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
              onChange={(event) =>
                setAdvancedIssuances(
                  advancedChoices(event.currentTarget.value, fields),
                )
              }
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
        <div
          className="contents"
          onChange={({ target }) => {
            if (!(target instanceof HTMLInputElement)) return;
            if (target.name === stockField("result", "id")) {
              const result = target.value;
              setStockIds((prior) => ({ ...prior, result }));
            } else if (target.name === stockField("balance", "id")) {
              const balance = target.value;
              setStockIds((prior) => ({ ...prior, balance }));
            } else if (target.name === includeBalanceField && !target.checked) {
              setStockIds((prior) => ({ ...prior, balance: "" }));
            }
          }}
        >
          <SuccessorFields
            eventDate={eventDate}
            includeResult={fields.results}
            allowBalance={fields.stockBalance}
            choices={stock}
          />
        </div>
      )}
      {renderEvidence(distinctIssuances)}
    </>
  );
}
