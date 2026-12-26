import type { ReactNode } from "react";
import styles from "./history.module.css";

export type Fact = readonly [label: string, value: ReactNode];

export function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className={styles.facts}>
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Identifier({ value }: { value: string }) {
  return <bdi className="font-mono">{value}</bdi>;
}
