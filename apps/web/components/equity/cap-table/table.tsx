import "server-only";

import type { ReactNode } from "react";
import styles from "./cap-table.module.css";

export function ScrollTable({
  caption,
  children,
}: {
  caption: string;
  children: ReactNode;
}) {
  return (
    <div
      className={styles.scroll}
      role="region"
      aria-label={caption}
      tabIndex={0}
    >
      <table className={styles.table}>
        <caption>{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export function Percentage({ value }: { value: string | null }) {
  if (value === null) return <span className={styles.note}>Unavailable</span>;
  const fraction = /^(\d{1,30})(?:\/([1-9]\d{0,29}))?$/.exec(value);
  return (
    <span className={styles.percentage}>
      <bdi>{value}%</bdi>
      {fraction && (
        <svg
          className={styles.track}
          aria-hidden="true"
          focusable="false"
          viewBox={`0 0 ${fraction[2] ?? "1"}00 4`}
          preserveAspectRatio="none"
        >
          <rect width={fraction[1]} height="4" />
        </svg>
      )}
    </span>
  );
}

type Label = { name: string; id?: string };

function visibleIdentifier(id: string) {
  // Escape UTF-16 code units so distinct IDs retain their original spelling.
  return id.replace(/\\|[^!-~]/g, (character) =>
    character === "\\"
      ? "\\\\"
      : "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

export function Identity({ label, suffix }: { label: Label; suffix?: string }) {
  return (
    <>
      <bdi>{label.name}</bdi>
      {suffix}
      {label.id !== undefined && (
        <bdi className={styles.identifier} dir="ltr">
          {visibleIdentifier(label.id)}
        </bdi>
      )}
    </>
  );
}

const reserveLabel = "Available plan reserve";
const unknownHolderLabel = "Unknown holder";
const unresolvedClassLabel = "Unresolved stock class";
const unknownClassLabel = "Unknown stock class";

function labelsFor(
  records: readonly { id: string; name: string }[],
  unnamedLabel: string,
) {
  return new Map(
    records.map(({ id, name }) => [
      id,
      {
        id,
        name: name.normalize("NFC").replace(/\s+/g, " ").trim() || unnamedLabel,
      },
    ]),
  );
}

export function makeLabels(
  holders: readonly { id: string; name: string }[],
  classes: readonly { id: string; name: string }[],
) {
  const holderLabels = labelsFor(holders, "Unnamed holder");
  const classLabels = labelsFor(classes, "Unnamed stock class");
  return {
    holder(id: string | null): Label {
      if (id === null) return { name: reserveLabel };
      return holderLabels.get(id) ?? { name: unknownHolderLabel, id };
    },
    stockClass(id: string | null): Label {
      if (id === null) return { name: unresolvedClassLabel };
      return classLabels.get(id) ?? { name: unknownClassLabel, id };
    },
  };
}

export type Labels = ReturnType<typeof makeLabels>;
