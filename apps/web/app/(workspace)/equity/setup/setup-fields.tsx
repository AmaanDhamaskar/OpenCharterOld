"use client";

import { Button, Input } from "@opencharter/ui";
import { createContext, useContext, useState, useTransition } from "react";
import type { DirectoryKind } from "../../../../lib/record/directory";
import type {
  DirectoryAction,
  DirectoryPage,
  SetupIssue,
} from "./setup-actions";
import type { SetupKind } from "./setup-input";

type Choice = { value: string; label: string };
const days = { value: "DAYS", label: "Days" };
const months = { value: "MONTHS", label: "Months" };
const years = { value: "YEARS", label: "Years" };

export const SetupIssueContext = createContext<SetupIssue | null>(null);

function useFieldIssue(name: string) {
  const issue = useContext(SetupIssueContext);
  const message = issue?.field === name ? issue.message : undefined;
  const id = `setup-error-${name}`;
  return {
    props: {
      "aria-invalid": message ? true : undefined,
      "aria-describedby": message ? id : undefined,
    },
    notice: message && (
      <p id={id} role="alert">
        {message}
      </p>
    ),
  };
}

function Field({
  name,
  label,
  type = "text",
  optional = false,
  decimal = false,
}: {
  name: string;
  label: string;
  type?: "text" | "date";
  optional?: boolean;
  decimal?: boolean;
}) {
  const [value, setValue] = useState("");
  const issue = useFieldIssue(name);
  return (
    <div className="grid gap-1">
      <label className="grid gap-1">
        {label}
        <Input
          name={name}
          type={type}
          inputMode={decimal ? "decimal" : undefined}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required={!optional}
          maxLength={512}
          autoComplete="off"
          {...issue.props}
        />
      </label>
      {issue.notice}
    </div>
  );
}

function SelectField({
  name,
  label,
  options,
  optional = false,
  onChange,
}: {
  name: string;
  label: string;
  options: readonly Choice[];
  optional?: boolean;
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  const issue = useFieldIssue(name);
  return (
    <div className="grid gap-1">
      <label className="grid gap-1">
        {label}
        <select
          name={name}
          className="oc-field"
          required={!optional}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            onChange?.(event.target.value);
          }}
          {...issue.props}
        >
          <option value="">{optional ? "None" : "Choose an option"}</option>
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {issue.notice}
    </div>
  );
}

function ApprovalFields() {
  return (
    <>
      <Field
        name="boardDate"
        label="Board approval date (optional)"
        type="date"
        optional
      />
      <Field
        name="stockholderDate"
        label="Stockholder approval date (optional)"
        type="date"
        optional
      />
    </>
  );
}

function DirectoryPicker({
  kind,
  load,
}: {
  kind: DirectoryKind;
  load: DirectoryAction;
}) {
  const [page, setPage] = useState<DirectoryPage | null>(null);
  const [value, setValue] = useState("");
  const [after, setAfter] = useState<string>();
  const [pending, start] = useTransition();
  const rows = page && "rows" in page ? page.rows : [];
  const choice = rows.find((row) => row.id === value);
  const issue = useFieldIssue("profileId");

  function browse(cursor?: string) {
    start(async () => {
      setValue("");
      setAfter(cursor);
      try {
        setPage(await load(kind, cursor));
      } catch {
        setPage({ message: "The directory is unavailable." });
      }
    });
  }

  return (
    <div className="grid gap-3">
      <p className="text-text-secondary">
        The selected display name becomes the legal name on the proposed
        stakeholder.
      </p>
      <label className="grid gap-1">
        Directory profile
        <select
          name="profileId"
          className="oc-field"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required
          {...issue.props}
        >
          <option value="">Choose a profile</option>
          {rows.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {issue.notice}
      {choice && (
        <input type="hidden" name="profileVersion" value={choice.updatedAt} />
      )}
      <div className="flex flex-wrap gap-2">
        {(!page || "message" in page || after) && (
          <Button disabled={pending} onClick={() => browse()}>
            {after ? "First profiles" : "Load directory profiles"}
          </Button>
        )}
        {page && "rows" in page && page.next && (
          <Button disabled={pending} onClick={() => browse(page.next)}>
            More profiles
          </Button>
        )}
      </div>
      {pending && <p role="status">Loading directory profiles…</p>}
      {page && "message" in page && <p role="alert">{page.message}</p>}
      {page && "rows" in page && !rows.length && <p>No profiles found.</p>}
    </div>
  );
}

function StakeholderFields({
  canUseDirectory,
  directoryAction,
}: {
  canUseDirectory: boolean;
  directoryAction: DirectoryAction;
}) {
  const [source, setSource] = useState("");
  const sources = [
    { value: "manual", label: "Enter a name" },
    ...(canUseDirectory
      ? [
          { value: "person", label: "Use a person from the directory" },
          {
            value: "organization",
            label: "Use an organization from the directory",
          },
        ]
      : []),
  ];
  return (
    <>
      <SelectField
        name="source"
        label="Name source"
        options={sources}
        onChange={setSource}
      />
      {source === "manual" && (
        <>
          <SelectField
            name="holderKind"
            label="Stakeholder type"
            options={[
              { value: "INDIVIDUAL", label: "Individual" },
              { value: "INSTITUTION", label: "Institution" },
            ]}
          />
          <Field name="name" label="Legal name" />
        </>
      )}
      {(source === "person" || source === "organization") && (
        <DirectoryPicker key={source} kind={source} load={directoryAction} />
      )}
    </>
  );
}

function ClassFields() {
  const [kind, setKind] = useState("");
  return (
    <>
      <Field name="name" label="Class name" />
      <SelectField
        name="classKind"
        label="Class type"
        options={[
          { value: "COMMON", label: "Common" },
          { value: "PREFERRED", label: "Preferred" },
        ]}
        onChange={setKind}
      />
      <Field name="prefix" label="Security ID prefix" />
      <Field name="authorized" label="Initial authorized shares" />
      <p className="text-text-secondary">
        Enter a share amount, UNLIMITED, or NOT APPLICABLE.
      </p>
      <Field name="votes" label="Votes per share" decimal />
      <Field name="seniority" label="Seniority" decimal />
      {kind === "PREFERRED" && (
        <>
          <Field
            name="preference"
            label="Liquidation preference multiple (optional)"
            decimal
            optional
          />
          <Field
            name="participation"
            label="Participation cap multiple (optional)"
            decimal
            optional
          />
        </>
      )}
      <ApprovalFields />
    </>
  );
}

function ClassCheckbox({ option }: { option: Choice }) {
  const [checked, setChecked] = useState(false);
  return (
    <label className="flex items-center gap-2 py-1">
      <input
        type="checkbox"
        name="classes"
        value={option.value}
        checked={checked}
        onChange={(event) => setChecked(event.target.checked)}
      />
      <span className="wrap-anywhere">{option.label}</span>
    </label>
  );
}

function VestingFields({ stock }: { stock: boolean }) {
  const [unit, setUnit] = useState("");
  const [hasCliff, setHasCliff] = useState(false);
  return (
    <>
      <Field name="name" label={stock ? "Terms name" : "Template label"} />
      {stock && (
        <>
          <Field name="description" label="Description" />
          <SelectField
            name="allocation"
            label="Share allocation"
            options={[
              { value: "CUMULATIVE_ROUNDING", label: "Cumulative rounding" },
              {
                value: "CUMULATIVE_ROUND_DOWN",
                label: "Cumulative round down",
              },
              { value: "FRONT_LOADED", label: "Front loaded" },
              { value: "BACK_LOADED", label: "Back loaded" },
              {
                value: "FRONT_LOADED_TO_SINGLE_TRANCHE",
                label: "Front loaded to a single tranche",
              },
              {
                value: "BACK_LOADED_TO_SINGLE_TRANCHE",
                label: "Back loaded to a single tranche",
              },
              { value: "FRACTIONAL", label: "Fractional" },
            ]}
          />
        </>
      )}
      <Field name="occurrences" label="Number of installments" decimal />
      <Field name="period" label="Time between installments" decimal />
      <SelectField
        name="unit"
        label="Installment time unit"
        options={stock ? [days, months] : [days, months, years]}
        onChange={setUnit}
      />
      {unit === "MONTHS" && (
        <SelectField
          name="monthDay"
          label="Monthly vesting day"
          options={
            stock
              ? [
                  {
                    value: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
                    label: "Start day or last day of the month",
                  },
                ]
              : [
                  { value: "VESTING_START_DAY", label: "Vesting start day" },
                  {
                    value: "FIRST_DAY_OF_MONTH",
                    label: "First day of the month",
                  },
                  {
                    value: "LAST_DAY_OF_MONTH",
                    label: "Last day of the month",
                  },
                  {
                    value: "VESTING_START_DAY_MINUS_ONE",
                    label: "Day before the vesting start day",
                  },
                ]
          }
        />
      )}
      {stock ? (
        <Field
          name="cliffInstallment"
          label="Cliff installment number (optional)"
          decimal
          optional
        />
      ) : (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={hasCliff}
              onChange={(event) => setHasCliff(event.target.checked)}
            />
            Include a cliff
          </label>
          {hasCliff && (
            <>
              <Field name="cliffLength" label="Cliff length" decimal />
              <SelectField
                name="cliffUnit"
                label="Cliff time unit"
                options={[days, months, years]}
              />
              <Field
                name="cliffPercentage"
                label="Fraction vesting at the cliff (for example, 0.25)"
                decimal
              />
            </>
          )}
        </>
      )}
    </>
  );
}

export function SetupFields({
  kind,
  classes,
  canUseDirectory,
  directoryAction,
}: {
  kind: SetupKind;
  classes: readonly Choice[];
  canUseDirectory: boolean;
  directoryAction: DirectoryAction;
}) {
  const classIssue = useFieldIssue("classes");
  switch (kind) {
    case "issuer":
      return (
        <>
          <Field name="name" label="Issuer legal name" />
          <Field name="date" label="Formation date" type="date" />
          <Field
            name="country"
            label="Formation country code (for example, US)"
          />
          <Field
            name="subdivision"
            label="Formation subdivision code (optional)"
            optional
          />
          <Field
            name="authorized"
            label="Initial authorized shares (optional)"
            optional
          />
          <p className="text-text-secondary">
            Enter a share amount, UNLIMITED, or NOT APPLICABLE.
          </p>
        </>
      );
    case "stakeholder":
      return (
        <StakeholderFields
          canUseDirectory={canUseDirectory}
          directoryAction={directoryAction}
        />
      );
    case "class":
      return <ClassFields />;
    case "plan":
      return (
        <>
          <Field name="name" label="Plan name" />
          <Field name="reserved" label="Initial share reserve" decimal />
          <fieldset className="grid gap-1" {...classIssue.props} tabIndex={-1}>
            <legend>Eligible posted stock classes</legend>
            {classes.map((option) => (
              <ClassCheckbox key={option.value} option={option} />
            ))}
            {classIssue.notice}
          </fieldset>
          <ApprovalFields />
        </>
      );
    case "valuation":
      return (
        <>
          <SelectField
            name="stockClass"
            label="Posted stock class"
            options={classes}
          />
          <Field name="date" label="Valuation effective date" type="date" />
          <Field name="price" label="Price per share" decimal />
          <Field name="currency" label="Currency code (for example, USD)" />
          <Field
            name="provider"
            label="Valuation provider (optional)"
            optional
          />
          <ApprovalFields />
        </>
      );
    case "stock-vesting":
    case "option-vesting":
      return <VestingFields stock={kind === "stock-vesting"} />;
    case "issuer-authorization":
    case "class-authorization":
      return (
        <>
          {kind === "class-authorization" && (
            <SelectField
              name="stockClass"
              label="Posted stock class"
              options={classes}
            />
          )}
          <Field name="date" label="Authorization effective date" type="date" />
          <Field
            name="authorized"
            label="Replacement authorized shares"
            decimal
          />
          <ApprovalFields />
        </>
      );
  }
}
