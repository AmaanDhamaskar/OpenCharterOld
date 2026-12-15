import "server-only";

import type { ReactNode } from "react";
import styles from "./simulation-results.module.css";

export function ResultTable({
  caption,
  columns,
  children,
  footer,
}: {
  caption: string;
  columns: readonly string[];
  children: ReactNode;
  footer?: ReactNode;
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
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

export function Measure({
  display,
  exact,
}: {
  display: string | null;
  exact?: string;
}) {
  if (display === null) return "Unavailable";
  return (
    <>
      <bdi>{display}</bdi>
      {exact !== undefined && exact !== display && (
        <small className={styles.secondary}>
          Exact <bdi>{exact}</bdi>
        </small>
      )}
    </>
  );
}
