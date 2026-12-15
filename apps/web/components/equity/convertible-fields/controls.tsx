"use client";

import * as React from "react";

const controlClass = "min-w-0 rounded border px-2 py-1";

type InputProps = Pick<
  React.ComponentProps<"input">,
  "name" | "required" | "maxLength" | "pattern" | "inputMode" | "type"
> & { label: string };

export function TermInput({ label, ...props }: InputProps) {
  const id = React.useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{label}</label>
      <input
        {...props}
        id={id}
        className={controlClass}
        max={props.type === "date" ? "9999-12-31" : undefined}
      />
    </div>
  );
}

type TextareaProps = Pick<
  React.ComponentProps<"textarea">,
  "name" | "required" | "maxLength"
> & { label: string };

export function TermTextarea({ label, ...props }: TextareaProps) {
  const id = React.useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{label}</label>
      <textarea {...props} id={id} className={controlClass} rows={4} />
    </div>
  );
}

type SelectProps = {
  label: string;
  name: string;
  options: readonly (readonly [string, string])[];
  required?: boolean;
  emptyLabel?: string;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
};

export function TermSelect({
  label,
  options,
  emptyLabel = "Select",
  onValueChange,
  ...props
}: SelectProps) {
  const id = React.useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{label}</label>
      <select
        {...props}
        id={id}
        className={controlClass}
        onChange={
          onValueChange
            ? (event) => onValueChange(event.currentTarget.value)
            : undefined
        }
      >
        <option value="">{emptyLabel}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}
