"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";

function RollingValue({ value }: { value: string }) {
  const [snapshot, setSnapshot] = useState({ current: value, previous: value });
  if (value !== snapshot.current)
    setSnapshot({ current: value, previous: snapshot.current });

  const previous = Array.from(snapshot.previous).reverse();
  const digits = Array.from(value);
  return (
    <>
      <span className="sr-only">{value}</span>
      <span className="oc-digits" aria-hidden="true">
        {digits.map((digit, index) => {
          const place = digits.length - 1 - index;
          const before = previous[place];
          const changed = digit !== before && /\p{Decimal_Number}/u.test(digit);
          return (
            <span key={`${place}:${digit}`} data-rolling={changed || undefined}>
              {digit}
            </span>
          );
        })}
      </span>
    </>
  );
}

export function SimulatorLayout({
  inputs,
  ownership,
}: {
  inputs: ReactNode;
  ownership: readonly {
    id: string;
    label: string;
    before: string;
    after: string;
  }[];
}) {
  const headingId = useId();
  return (
    <div className="oc-simulator">
      <div className="oc-stack">{inputs}</div>
      <section aria-labelledby={headingId}>
        <h2 id={headingId}>Ownership</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">Holder</th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {ownership.map((holding) => (
              <tr key={holding.id}>
                <th scope="row">{holding.label}</th>
                <td>{holding.before}</td>
                <td>
                  <RollingValue value={holding.after} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
