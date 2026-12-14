"use client";

import { DatePicker, Input } from "@opencharter/ui";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Obligation } from "../../../../lib/compliance/operations";
import { ObligationForm, type WriteObligation } from "./form";
import { cadences, compliancePath, obligationPath, type Owner } from "./model";

type FieldProps = {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
};

function EditorField({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (props: FieldProps) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error ? errorId : undefined,
      })}
      {error && (
        <p id={errorId} className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type Fields = Pick<
  Obligation,
  | "id"
  | "title"
  | "kind"
  | "cadence"
  | "due_on"
  | "owner_id"
  | "rule_reference"
  | "source_citation"
  | "last_reviewed_on"
>;

export function ObligationEditor({
  row,
  owners,
  saveAction,
}: {
  row?: Fields;
  owners: Owner[];
  saveAction: WriteObligation;
}) {
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => title.current?.focus(), []);
  const [initial] = useState(() => ({ row, owners }));
  const [kind, setKind] = useState(initial.row?.kind ?? "deadline");
  const [cadence, setCadence] = useState(initial.row?.cadence ?? "");
  const ownerId = initial.row
    ? (initial.owners.find((owner) => owner.userId === initial.row?.owner_id)
        ?.userId ?? "")
    : initial.owners[0]?.userId;
  return (
    <ObligationForm
      submitLabel={row ? "Save obligation" : "Add obligation"}
      backHref={row ? obligationPath(row.id) : compliancePath}
      reloadLabel={row ? "Reload obligation" : "Reload obligations"}
      writeAction={saveAction}
      mode="save"
    >
      {(errors) => (
        <>
          <EditorField label="Title" error={errors.title}>
            {(props) => (
              <Input
                {...props}
                ref={title}
                name="title"
                required
                defaultValue={initial.row?.title}
              />
            )}
          </EditorField>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <EditorField
              label="Schedule"
              error={
                errors.kind ??
                (kind === "deadline" ? errors.cadence : undefined)
              }
            >
              {(props) => (
                <select
                  {...props}
                  className="oc-field w-full min-w-0"
                  name="kind"
                  value={kind}
                  onChange={(event) =>
                    setKind(
                      event.target.value === "recurring"
                        ? "recurring"
                        : "deadline",
                    )
                  }
                >
                  <option value="deadline">Deadline</option>
                  <option value="recurring">Recurring occurrence</option>
                </select>
              )}
            </EditorField>
            <EditorField label="Due date" error={errors.due_on}>
              {(props) => (
                <DatePicker
                  {...props}
                  className="w-full min-w-0"
                  name="due_on"
                  required
                  min="0001-01-01"
                  max="9999-12-31"
                  defaultValue={initial.row?.due_on}
                />
              )}
            </EditorField>
            {kind === "recurring" && (
              <EditorField label="Recurrence" error={errors.cadence}>
                {(props) => (
                  <select
                    {...props}
                    className="oc-field w-full min-w-0"
                    name="cadence"
                    required
                    value={cadence}
                    onChange={(event) => setCadence(event.target.value)}
                  >
                    <option value="">Choose a cadence</option>
                    {Object.entries(cadences).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </EditorField>
            )}
            <EditorField label="Owner" error={errors.owner_id}>
              {(props) => (
                <select
                  {...props}
                  className="oc-field w-full min-w-0"
                  name="owner_id"
                  required
                  defaultValue={ownerId}
                >
                  <option value="">Choose an eligible owner</option>
                  {initial.owners.map((owner) => (
                    <option key={owner.userId} value={owner.userId}>
                      {owner.label}
                    </option>
                  ))}
                </select>
              )}
            </EditorField>
          </div>
          <fieldset className="grid min-w-0 gap-3">
            <legend className="pb-2 font-semibold">
              Manually entered rule
            </legend>
            <EditorField label="Rule reference" error={errors.rule_reference}>
              {(props) => (
                <Input
                  {...props}
                  name="rule_reference"
                  required
                  defaultValue={initial.row?.rule_reference}
                />
              )}
            </EditorField>
            <EditorField label="Source citation" error={errors.source_citation}>
              {(props) => (
                <Input
                  {...props}
                  name="source_citation"
                  required
                  defaultValue={initial.row?.source_citation}
                />
              )}
            </EditorField>
            <EditorField
              label="Last reviewed date"
              error={errors.last_reviewed_on}
            >
              {(props) => (
                <DatePicker
                  {...props}
                  className="w-full min-w-0"
                  name="last_reviewed_on"
                  required
                  min="0001-01-01"
                  max="9999-12-31"
                  defaultValue={initial.row?.last_reviewed_on}
                />
              )}
            </EditorField>
          </fieldset>
        </>
      )}
    </ObligationForm>
  );
}
