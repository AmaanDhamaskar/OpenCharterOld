"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Button, Checkbox, DatePicker } from "./controls";

export type TableColumn<Row> = {
  id: string;
  label: string;
  render: (row: Row) => ReactNode;
  compare?: (left: Row, right: Row) => number;
  width?: number;
  numeric?: boolean;
  total?: ReactNode;
};

type TableProps<Row> = {
  label: string;
  rows: readonly Row[];
  columns: readonly TableColumn<Row>[];
  getRowKey: (row: Row) => string;
  groupBy?: (row: Row) => string;
  freezeFirstColumn?: boolean;
  selection?: {
    keys: ReadonlySet<string>;
    onChange: (keys: ReadonlySet<string>) => void;
    rowLabel: (row: Row) => string;
  };
};

function revealHeaderControl(control: Element | null) {
  if (
    control?.matches(":is(.oc-sort, .oc-column-size):focus-visible") &&
    !control.closest('[data-frozen="true"]')
  ) {
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export function Table<Row>({
  label,
  rows,
  columns,
  getRowKey,
  groupBy,
  freezeFirstColumn,
  selection,
}: TableProps<Row>) {
  const [sort, setSort] = useState<{ id: string; descending: boolean }>();
  const [widths, setWidths] = useState(() => new Map<string, number>());
  const scrollRegion = useRef<HTMLDivElement>(null);
  const selectionHeader = useRef<HTMLTableCellElement>(null);
  const [availableWidth, setAvailableWidth] = useState(Infinity);
  const selectable = Boolean(selection);

  useLayoutEffect(() => {
    // Resizing can extend the focused slider past the scrollport.
    const focused = document.activeElement;
    if (scrollRegion.current?.contains(focused)) revealHeaderControl(focused);
  }, [availableWidth, widths]);

  useEffect(() => {
    const region = scrollRegion.current;
    if (!region || !freezeFirstColumn) return;

    const check = selectionHeader.current;
    const measure = () =>
      setAvailableWidth(region.clientWidth - (check?.offsetWidth ?? 0));
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    if (check) observer.observe(check);
    measure();
    return () => observer.disconnect();
  }, [freezeFirstColumn, selectable]);

  // Reserve at least half of the space after the selection column for scrolling.
  const frozenLimit = Math.floor(availableWidth / 2);
  const frozen =
    Boolean(freezeFirstColumn && columns.length > 1) &&
    frozenLimit >= Math.min(80, columns[0]?.width ?? 168);
  const displayColumns = columns.map((column, index) => {
    const preferred = column.width ?? 168;
    const min = Math.min(80, preferred);
    const max = Math.min(
      Math.max(600, preferred),
      frozen && index === 0 ? frozenLimit : Infinity,
    );
    return {
      ...column,
      min,
      max,
      size: Math.min(widths.get(column.id) ?? preferred, max),
    };
  });
  const sortColumn = columns.find((column) => column.id === sort?.id);
  const compare = sortColumn?.compare;
  const rowKeys = rows.map(getRowKey);
  const anySelected = rowKeys.some((id) => selection?.keys.has(id));
  const allSelected =
    rows.length > 0 && rowKeys.every((id) => selection?.keys.has(id));
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = groupBy?.(row) ?? "";
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  function changeSelection(ids: readonly string[], checked: boolean) {
    if (!selection) return;
    const next = new Set(selection.keys);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    selection.onChange(next);
  }

  return (
    <div
      ref={scrollRegion}
      className="oc-table-scroll"
      style={
        {
          "--oc-selection-width": selection ? "2.75rem" : "0px",
          "--oc-frozen-width": `${frozen ? displayColumns[0].size : 0}px`,
        } as CSSProperties
      }
      role="region"
      aria-label={`${label} table`}
      tabIndex={0}
    >
      <table
        aria-label={label}
        className="oc-table"
        style={{
          width: `calc(${displayColumns.reduce((sum, column) => sum + column.size, 0)}px + var(--oc-selection-width))`,
        }}
      >
        <colgroup>
          {selection && <col style={{ width: "var(--oc-selection-width)" }} />}
          {displayColumns.map((column) => (
            <col key={column.id} style={{ width: column.size }} />
          ))}
        </colgroup>
        <thead onFocus={(event) => revealHeaderControl(event.target)}>
          <tr>
            {selection && (
              <th ref={selectionHeader} scope="col" className="oc-table-check">
                <Checkbox
                  aria-label="Select all rows"
                  checked={
                    allSelected || (anySelected ? "indeterminate" : false)
                  }
                  disabled={!rows.length}
                  onCheckedChange={(checked) =>
                    changeSelection(rowKeys, checked === true)
                  }
                />
              </th>
            )}
            {displayColumns.map((column, index) => {
              const sorted = column.id === sort?.id;
              const sortDirection = sorted
                ? sort.descending
                  ? "descending"
                  : "ascending"
                : undefined;
              const Icon = sorted
                ? sort.descending
                  ? ArrowDown
                  : ArrowUp
                : ArrowUpDown;
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={sortDirection}
                  data-numeric={column.numeric}
                  data-frozen={frozen && index === 0}
                >
                  {column.compare ? (
                    <Button
                      variant="quiet"
                      className="oc-sort"
                      onClick={() =>
                        setSort({
                          id: column.id,
                          descending: sorted && !sort.descending,
                        })
                      }
                    >
                      {column.label}
                      <Icon aria-hidden="true" />
                    </Button>
                  ) : (
                    <span>{column.label}</span>
                  )}
                  <input
                    type="range"
                    className="oc-column-size"
                    aria-label={`Width of ${column.label}`}
                    aria-valuetext={`${column.size} pixels`}
                    min={column.min}
                    max={column.max}
                    step={1}
                    value={column.size}
                    onChange={(event) => {
                      const size = event.currentTarget.valueAsNumber;
                      setWidths((current) =>
                        new Map(current).set(column.id, size),
                      );
                    }}
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        {Array.from(groups, ([group, values]) => (
          <tbody key={group}>
            {groupBy && (
              <tr className="oc-table-group">
                <th
                  scope="rowgroup"
                  colSpan={columns.length + Number(Boolean(selection))}
                >
                  {group}
                </th>
              </tr>
            )}
            {(compare
              ? values.sort(
                  (left, right) =>
                    compare(left, right) * (sort?.descending ? -1 : 1),
                )
              : values
            ).map((row) => {
              const id = getRowKey(row);
              return (
                <tr key={id} data-selected={selection?.keys.has(id)}>
                  {selection && (
                    <td className="oc-table-check">
                      <Checkbox
                        aria-label={`Select ${selection.rowLabel(row)}`}
                        checked={selection.keys.has(id)}
                        onCheckedChange={(checked) =>
                          changeSelection([id], checked === true)
                        }
                      />
                    </td>
                  )}
                  {columns.map((column, index) => {
                    const Cell = index === 0 ? "th" : "td";
                    return (
                      <Cell
                        key={column.id}
                        scope={index === 0 ? "row" : undefined}
                        data-numeric={column.numeric}
                        data-frozen={frozen && index === 0}
                      >
                        {column.render(row)}
                      </Cell>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        ))}
        {columns.some((column) => column.total !== undefined) && (
          <tfoot>
            <tr>
              {selection && <td />}
              {columns.map((column, index) => {
                const Cell = index === 0 ? "th" : "td";
                return (
                  <Cell
                    key={column.id}
                    scope={index === 0 ? "row" : undefined}
                    data-numeric={column.numeric}
                    data-frozen={frozen && index === 0}
                  >
                    {column.total ?? (index === 0 ? "Total" : null)}
                  </Cell>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

export function CapTable<Row>({
  asOf,
  onAsOfChange,
  ...props
}: TableProps<Row> & { asOf: string; onAsOfChange: (date: string) => void }) {
  return (
    <section className="oc-stack">
      <label className="oc-field-label">
        As of
        <DatePicker
          value={asOf}
          onChange={(event) => onAsOfChange(event.target.value)}
        />
      </label>
      <Table {...props} freezeFirstColumn />
    </section>
  );
}

export function PercentageBar({
  percent,
  label,
}: {
  percent: number;
  label: string;
}) {
  return (
    <span className="oc-percentage">
      <span aria-hidden="true">
        <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </span>
      {label}
    </span>
  );
}
