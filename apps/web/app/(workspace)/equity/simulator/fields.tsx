import type { ComponentProps } from "react";

export function Field({
  label,
  ...input
}: ComponentProps<"input"> & { label: string }) {
  return (
    <label className="grid min-w-0 gap-1">
      {label}
      <input {...input} className="oc-input w-full min-w-0" />
    </label>
  );
}

export function StructuredField({
  label,
  name,
  value,
  description,
}: {
  label: string;
  name: string;
  value: unknown;
  description: string;
}) {
  return (
    <label className="grid min-w-0 gap-1">
      {label}
      <span className="text-text-secondary">{description}</span>
      <textarea
        name={name}
        spellCheck={false}
        maxLength={65536}
        rows={8}
        defaultValue={JSON.stringify(value, null, 2)}
        className="oc-input w-full min-w-0 font-mono"
      />
    </label>
  );
}
