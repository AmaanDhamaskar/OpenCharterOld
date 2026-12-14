import type { HistoryValue } from "../../../../lib/history/presentation";

export type DisplayValue =
  | Extract<HistoryValue, { kind: "date" | "instant" }>
  | { kind: "text"; text: string };

export function Value({ value }: { value: HistoryValue }) {
  return value.kind === "date" || value.kind === "instant" ? (
    <time dateTime={value.iso}>{value.text}</time>
  ) : (
    <bdi>{value.text}</bdi>
  );
}

export type Field = { label: string; value: HistoryValue };

export function Fields({ fields }: { fields: Field[] }) {
  return (
    <dl className="grid min-w-0 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {fields.map(({ label, value }) => (
        <div key={label}>
          <dt className="font-semibold">{label}</dt>
          <dd className="wrap-anywhere text-text-secondary">
            <Value value={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
