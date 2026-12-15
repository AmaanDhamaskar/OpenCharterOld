import { expect } from "./auth.fixture";

export function readStoredOcfArchive(buffer: Buffer) {
  const entries = [];
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    expect(buffer.readUInt16LE(offset + 6)).toBe(0);
    expect(buffer.readUInt16LE(offset + 8)).toBe(0);
    const size = buffer.readUInt32LE(offset + 18);
    const nameSize = buffer.readUInt16LE(offset + 26);
    const extraSize = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString("ascii", offset + 30, offset + 30 + nameSize);
    const start = offset + 30 + nameSize + extraSize;
    const bytes = buffer.subarray(start, start + size);
    expect(bytes.length).toBe(size);
    entries.push({ name, bytes });
    offset = start + size;
  }
  expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
  return entries;
}
