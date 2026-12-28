import { packedGlyphRows } from "./signing-glyph-table.generated.ts";

const rowCount = 24;

function packedScalar(value: string) {
  // Every allowed scalar occupies one UTF-16 code unit.
  if (typeof value !== "string" || value.length !== 1) return undefined;
  return packedGlyphRows(value.charCodeAt(0));
}

/** Check the exact repertoire without allocating glyph rows. */
export function hasSigningGlyph(value: string): boolean {
  return packedScalar(value) !== undefined;
}

/** Return a fresh array of 12-bit top-down rows. Column zero is bit 11. */
export function lookupSigningGlyph(value: string): Uint16Array | undefined {
  const packed = packedScalar(value);
  if (packed === undefined) return undefined;

  const bytes = atob(packed);
  const rows = new Uint16Array(rowCount);
  for (let row = 0; row < rowCount; row++) {
    const offset = 2 * row;
    const high = bytes.charCodeAt(offset);
    const low = bytes.charCodeAt(offset + 1);
    rows[row] = (high << 4) | (low >>> 4);
  }
  return rows;
}
