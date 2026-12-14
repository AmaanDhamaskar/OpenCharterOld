"use client";

import { DatePicker, Input } from "@opencharter/ui";
import { useEffect, useRef, useState } from "react";
import type { Obligation } from "../../../../lib/compliance/operations";
import { ObligationForm, type WriteObligation } from "./form";
import { cadences, compliancePath, obligationPath, type Owner } from "./model";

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
    >
      <label className="grid min-w-0 gap-1">
        Title
        <Input
          ref={title}
          name="title"
          required
          maxLength={400}
          defaultValue={initial.row?.title}
        />
      </label>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">
          Schedule
          <select
            className="oc-field w-full min-w-0"
            name="kind"
            value={kind}
            onChange={(event) =>
              setKind(
                event.target.value === "recurring" ? "recurring" : "deadline",
              )
            }
          >
            <option value="deadline">Deadline</option>
            <option value="recurring">Recurring occurrence</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1">
          Due date
          <DatePicker
            className="w-full min-w-0"
            name="due_on"
            required
            min="0001-01-01"
            max="9999-12-31"
            defaultValue={initial.row?.due_on}
          />
        </label>
        {kind === "recurring" && (
          <label className="grid min-w-0 gap-1">
            Recurrence
            <select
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
          </label>
        )}
        <label className="grid min-w-0 gap-1">
          Owner
          <select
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
        </label>
      </div>
      <fieldset className="grid min-w-0 gap-3">
        <legend className="pb-2 font-semibold">Manually entered rule</legend>
        <label className="grid min-w-0 gap-1">
          Rule reference
          <Input
            name="rule_reference"
            required
            maxLength={400}
            defaultValue={initial.row?.rule_reference}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          Source citation
          <Input
            name="source_citation"
            required
            maxLength={2000}
            defaultValue={initial.row?.source_citation}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          Last reviewed date
          <DatePicker
            className="w-full min-w-0"
            name="last_reviewed_on"
            required
            min="0001-01-01"
            max="9999-12-31"
            defaultValue={initial.row?.last_reviewed_on}
          />
        </label>
      </fieldset>
    </ObligationForm>
  );
}
