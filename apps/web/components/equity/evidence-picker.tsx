"use client";

import * as React from "react";
import type {
  EquityEvidenceChoice,
  EquityEvidenceChoices,
} from "../../lib/equity/evidence-picker-contract";

type EvidenceKind = keyof EquityEvidenceChoices;
const labels = {
  instrument: "Instrument",
  consent: "Corporate consent",
} as const;

type Props = {
  choices: readonly EquityEvidenceChoice[];
  selected: EquityEvidenceChoices;
  page: number;
  nextPage: number | null;
  loading?: boolean;
  onSelectionChange: (
    kind: EvidenceKind,
    choice: EquityEvidenceChoice | null,
  ) => void;
  onPageChange: (page: number) => void;
};

function choiceKey(choice: EquityEvidenceChoice) {
  return `${choice.documentId}/${choice.versionId}`;
}

function EvidenceField({
  kind,
  choices,
  selected,
  onSelectionChange,
}: {
  kind: EvidenceKind;
  choices: Props["choices"];
  selected: EquityEvidenceChoice | null;
  onSelectionChange: Props["onSelectionChange"];
}) {
  const id = React.useId();
  const value = selected ? choiceKey(selected) : "";
  const options =
    selected && !choices.some((choice) => choiceKey(choice) === value)
      ? [selected, ...choices]
      : choices;

  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{labels[kind]}</label>
      <select
        id={id}
        className="min-w-0 rounded border px-2 py-1"
        value={value}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === "") {
            onSelectionChange(kind, null);
            return;
          }
          const choice = options.find((item) => choiceKey(item) === value);
          if (choice) onSelectionChange(kind, choice);
        }}
      >
        <option value="">None selected</option>
        {options.map((item) => (
          <option key={choiceKey(item)} value={choiceKey(item)}>
            {`${item.title} · Version ${item.versionNumber} · ${item.documentId}`}
          </option>
        ))}
      </select>
    </div>
  );
}

export function EquityEvidencePicker({
  choices,
  selected,
  page,
  nextPage,
  loading = false,
  onSelectionChange,
  onPageChange,
}: Props) {
  return (
    <fieldset className="grid min-w-0 gap-3" aria-busy={loading}>
      <legend>Transaction evidence</legend>
      <EvidenceField
        kind="instrument"
        choices={choices}
        selected={selected.instrument}
        onSelectionChange={onSelectionChange}
      />
      <EvidenceField
        kind="consent"
        choices={choices}
        selected={selected.consent}
        onSelectionChange={onSelectionChange}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={loading || page === 0}
          onClick={() => onPageChange(page - 1)}
        >
          Previous versions
        </button>
        <span role="status">Page {page + 1}</span>
        <button
          type="button"
          disabled={loading || nextPage === null}
          onClick={() => {
            if (nextPage !== null) onPageChange(nextPage);
          }}
        >
          Next versions
        </button>
      </div>
    </fieldset>
  );
}
