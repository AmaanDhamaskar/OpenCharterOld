import { Buffer } from "node:buffer";
import { OCF_JSON_MAX_BYTES } from "./json-bytes.ts";
import { inspectOcfJson } from "./json-input.ts";

const formulaStart = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u;
const leadingControl = /^\p{White_Space}*[\p{Cc}\p{Cf}]/u;

type Result =
  | {
      ok: true;
      value: {
        name: "equity.csv";
        mediaType: "text/csv; charset=utf-8";
        bytes: Uint8Array;
      };
    }
  | { ok: false; code: "unsafe_input" | "input_limit"; message: string };

function quote(cell: string): string {
  const prefix =
    formulaStart.test(cell) || leadingControl.test(cell) ? "'" : "";
  return `"${prefix}${cell.replaceAll('"', '""')}"`;
}

/** Serialize a text table projected from one already authorized company revision. */
export function encodeEquityCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): Result {
  const issue = inspectOcfJson([headers, rows]);
  const limit: Result = {
    ok: false,
    code: "input_limit",
    message: "Equity CSV exceeds an export limit.",
  };
  if (issue === "input_limit") return limit;
  const isTextRow = (row: unknown): boolean =>
    Array.isArray(row) &&
    row.length === headers.length &&
    row.every((cell: unknown) => typeof cell === "string");
  if (
    issue ||
    !Array.isArray(headers) ||
    headers.length === 0 ||
    !isTextRow(headers) ||
    !Array.isArray(rows) ||
    !rows.every(isTextRow)
  ) {
    return {
      ok: false,
      code: "unsafe_input",
      message: "Equity CSV requires a rectangular table of text cells.",
    };
  }
  const parts: string[] = [];
  let byteLength = 0;
  for (const row of [headers, ...rows]) {
    const line = row.map(quote).join(",") + "\r\n";
    byteLength += Buffer.byteLength(line);
    if (byteLength > OCF_JSON_MAX_BYTES) return limit;
    parts.push(line);
  }
  return {
    ok: true,
    value: {
      name: "equity.csv",
      mediaType: "text/csv; charset=utf-8",
      bytes: Buffer.from(parts.join("")),
    },
  };
}
