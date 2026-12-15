import {
  decodeOcfPackage,
  encodeOcfPackage,
  OCF_PACKAGE_LIMITS as limits,
} from "@opencharter/equity/server";
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { EquityLedgerReadError } from "./ledger-read";
import { prepareOcfDownload } from "./ocf-download";
import { writeOcfZip } from "./ocf-zip";

vi.mock("server-only", () => ({}));

type Authorized = Parameters<typeof prepareOcfDownload>[0];
type Payload = Authorized["snapshot"]["objects"][number]["payload"];
type Context = NonNullable<Authorized["receipt"]["import_manifest"]>;

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const membershipId = "10000000-0000-4000-8000-000000000003";
const timestamp = "2026-12-01T12:00:00.123456+00:00";
const dates = {
  as_of: "2026-12-01",
  generated_at: "2026-12-02T08:00:00Z",
};
const activity = {
  signal: new AbortController().signal,
  checkActive: () => {},
};
const issuer = {
  id: "fictional-issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Export Company",
  formation_date: "2024-02-29",
  country_of_formation: "US",
};
const stockClass = {
  id: "fictional-class",
  object_type: "STOCK_CLASS",
  name: "Fictional common stock",
  class_type: "COMMON",
  default_id_prefix: "FC-",
  initial_shares_authorized: "9007199254740993.00000",
  votes_per_share: "+1.000",
  seniority: "0",
};

function bound(
  initial: readonly Payload[],
  context: Context | null = null,
  appended: readonly Payload[] = [],
): Authorized {
  const rows = (
    payloads: readonly Payload[],
    source: "native" | "external",
    revision: string,
  ) =>
    payloads.map((payload, index) => ({
      company_id: companyId,
      id: `10000000-0000-4000-8000-${revision}${String(index).padStart(11, "0")}`,
      ledger_revision: revision,
      position: index + 1,
      source,
      object_type: payload.object_type,
      ocf_id: payload.id,
      payload,
    }));
  const revision = appended.length ? "2" : initial.length ? "1" : "0";
  return {
    snapshot: {
      companyId,
      revision,
      objects: [
        ...rows(initial, context ? "external" : "native", "1"),
        ...rows(appended, "native", "2"),
      ],
    },
    selection: {
      companyId,
      userId,
      membershipId,
      membershipUpdatedAt: timestamp,
      revision,
      role: "member",
      workspaceScopes: ["equity"],
    },
    receipt: {
      company_id: companyId,
      actor_id: userId,
      membership_id: membershipId,
      membership_updated_at: timestamp,
      ledger_revision: revision,
      format: "ocf",
      audit_id: "10000000-0000-4000-8000-000000000004",
      authorized_at: timestamp,
      import_manifest: context,
    },
  };
}

function accepted<T>(result: { ok: true; value: T } | { ok: false }) {
  if (!result.ok) throw new Error("Expected valid fictional OCF");
  return result.value;
}

const fixtureDir = new URL(
  "../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
  import.meta.url,
);
const lumen = accepted(
  decodeOcfPackage(
    readdirSync(fixtureDir).map((name) => ({
      name,
      bytes: readFileSync(new URL(name, fixtureDir)),
    })),
  ),
);
const {
  as_of: originalAsOf,
  generated_at: originalGeneratedAt,
  comments: originalComments,
} = lumen.manifest;
const originalDates = {
  as_of: originalAsOf,
  generated_at: originalGeneratedAt,
};
const imported = {
  ledger_revision: "1",
  metadata: {
    ...originalDates,
    ...(originalComments === undefined ? {} : { comments: originalComments }),
  },
};

function independentCrc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

// Read the central directory first and locate entries from its recorded offsets.
function readEntries(zip: Buffer) {
  const footer = zip.length - 22;
  expect(zip.readUInt32LE(footer)).toBe(0x06054b50);
  expect(zip.readUInt32LE(footer + 4)).toBe(0);
  expect(zip.readUInt16LE(footer + 20)).toBe(0);
  const count = zip.readUInt16LE(footer + 10);
  expect(zip.readUInt16LE(footer + 8)).toBe(count);
  const directoryStart = zip.readUInt32LE(footer + 16);
  expect(directoryStart + zip.readUInt32LE(footer + 12)).toBe(footer);

  const entries = [];
  let central = directoryStart;
  let expectedLocal = 0;
  for (let index = 0; index < count; index++) {
    expect(zip.readUInt32LE(central)).toBe(0x02014b50);
    expect(zip.readUInt32LE(central + 8)).toBe(0);
    const crc = zip.readUInt32LE(central + 16);
    const size = zip.readUInt32LE(central + 24);
    expect(zip.readUInt32LE(central + 20)).toBe(size);
    const nameLength = zip.readUInt16LE(central + 28);
    expect(zip.readUInt32LE(central + 30)).toBe(0);
    expect(zip.readUInt16LE(central + 34)).toBe(0);
    const local = zip.readUInt32LE(central + 42);
    expect(local).toBe(expectedLocal);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    expect(zip.readUInt32LE(local + 6)).toBe(0);
    expect(zip.readUInt32LE(local + 14)).toBe(crc);
    expect(zip.readUInt32LE(local + 18)).toBe(size);
    expect(zip.readUInt32LE(local + 22)).toBe(size);
    expect(zip.readUInt16LE(local + 26)).toBe(nameLength);
    expect(zip.readUInt16LE(local + 28)).toBe(0);
    const name = zip.toString("ascii", central + 46, central + 46 + nameLength);
    const start = local + 30 + nameLength;
    const localName = zip.toString("ascii", local + 30, start);
    expect(localName).toBe(name);
    const bytes = zip.subarray(start, start + size);
    expect(bytes.byteLength).toBe(size);
    expect(independentCrc32(bytes)).toBe(crc);
    entries.push({ name, bytes });
    expectedLocal = start + size;
    central += 46 + nameLength;
  }
  expect(expectedLocal).toBe(directoryStart);
  expect(central).toBe(footer);
  return entries;
}

it("preserves the T13 names, order and exact bytes on Lumen re-import", () => {
  const authorized = bound(lumen.objects, imported);
  const zip = prepareOcfDownload(authorized, activity, dates);
  const entries = readEntries(zip);
  const expected = accepted(encodeOcfPackage(lumen.objects, imported.metadata));
  expect(entries).toEqual(expected);
  const repeated = prepareOcfDownload(authorized, activity, dates);
  expect(repeated.equals(zip)).toBe(true);
  const result = accepted(decodeOcfPackage(entries));
  expect(result.objects).toStrictEqual(lumen.objects);
  expect(result.manifest).toMatchObject(imported.metadata);
});

it("uses explicit export dates for a native ledger with exact decimals", () => {
  const entries = readEntries(
    prepareOcfDownload(bound([issuer, stockClass]), activity, dates),
  );
  const expected = accepted(encodeOcfPackage([issuer, stockClass], dates));
  expect(entries).toEqual(expected);
  const result = accepted(decodeOcfPackage(entries));
  expect(result.objects).toStrictEqual([issuer, stockClass]);
  expect(result.manifest).toMatchObject(dates);
  expect(result.manifest).not.toHaveProperty("comments");
});

it.each([
  { comments: undefined },
  { comments: [] },
  { comments: ["Fictional 🐙\nline", "", "Fictional 🐙\nline"] },
])("retains import comments after an append ($comments)", ({ comments }) => {
  const context = {
    ledger_revision: "1",
    metadata: {
      ...originalDates,
      ...(comments === undefined ? {} : { comments }),
    },
  };
  const entries = readEntries(
    prepareOcfDownload(bound([issuer], context, [stockClass]), activity, dates),
  );
  expect(entries).toEqual(
    accepted(
      encodeOcfPackage([issuer, stockClass], {
        ...dates,
        ...(comments === undefined ? {} : { comments }),
      }),
    ),
  );
  const result = accepted(decodeOcfPackage(entries));
  expect(result.manifest).toMatchObject(dates);
  const hasComments = Object.hasOwn(result.manifest, "comments");
  expect(hasComments).toBe(comments !== undefined);
  expect(result.manifest.comments).toEqual(comments);
});

const denied = expect.objectContaining({
  name: "EquityLedgerReadError",
  code: "unavailable",
  message: "The Equity ledger is unavailable.",
});

it("uses fixed errors for missing issuer or malformed metadata", () => {
  const invalidContext = {
    ...imported,
    metadata: { ...imported.metadata, as_of: "sensitive fixture text" },
  };
  const badRevision = { ...imported, ledger_revision: "2" };
  for (const authorized of [
    bound([]),
    bound([stockClass]),
    bound([issuer], invalidContext),
    bound([issuer], badRevision),
  ]) {
    const prepare = () => prepareOcfDownload(authorized, activity, dates);
    expect(prepare).toThrow(denied);
  }
  const appended = bound([issuer], imported, [stockClass]);
  for (const generated_at of [
    "2026-12-02T08:00:00.000Z",
    "2026-12-02T08:00:00+00:00",
    "2026-12-02T25:00:00Z",
  ]) {
    expect(() =>
      prepareOcfDownload(appended, activity, { ...dates, generated_at }),
    ).toThrow(denied);
  }
});

it("rejects a receipt or snapshot substituted for another export", () => {
  const authorized = bound([issuer], imported);
  const other = "10000000-0000-4000-8000-000000000099";
  const wrongReceipts = [
    { format: "csv" as const },
    { company_id: other },
    { ledger_revision: "2" },
    { actor_id: other },
    { membership_id: other },
    { import_manifest: null },
  ];
  for (const replacement of wrongReceipts) {
    const receipt = { ...authorized.receipt, ...replacement };
    expect(() =>
      prepareOcfDownload({ ...authorized, receipt }, activity, dates),
    ).toThrow(denied);
  }
  const [row] = authorized.snapshot.objects;
  const snapshot = {
    ...authorized.snapshot,
    objects: [{ ...row, company_id: other }],
  };
  expect(() =>
    prepareOcfDownload({ ...authorized, snapshot }, activity, dates),
  ).toThrow(denied);
});

it("checks the deadline and cancellation during preparation", () => {
  const authorized = bound([issuer, stockClass]);
  const checkDeadline = vi.fn(() => {
    if (checkDeadline.mock.calls.length === 3)
      throw new EquityLedgerReadError("timeout");
  });
  const deadline = { ...activity, checkActive: checkDeadline };
  expect(() => prepareOcfDownload(authorized, deadline, dates)).toThrow(
    expect.objectContaining({ code: "timeout" }),
  );

  const controller = new AbortController();
  const checkActive = vi.fn(() => {
    if (checkActive.mock.calls.length === 6)
      controller.abort(new Error("sensitive fixture text"));
  });
  const cancellable = { checkActive, signal: controller.signal };
  const prepare = () => prepareOcfDownload(authorized, cancellable, dates);
  expect(prepare).toThrow(denied);
  expect(checkActive).toHaveBeenCalledTimes(6);
});

it.each([
  { names: ["../issuer.json"] },
  { names: ["/issuer.json"] },
  { names: ["nested\\issuer.json"] },
  { names: ["file..json"] },
  { names: ["issuer.json\n"] },
  { names: ["💼.json"] },
  { names: ["NUL.json"] },
  { names: ["issuer.json", "ISSUER.JSON"] },
  { names: ["a".repeat(limits.nameLength + 1)] },
])("rejects unsafe or ambiguous ZIP entry names ($names)", ({ names }) => {
  const bytes = Buffer.from("fictional");
  const files = names.map((name) => ({ name, bytes }));
  expect(() => writeOcfZip(files, activity.checkActive)).toThrow(denied);
});

it("writes exact view ranges and accepts short names used by T13", () => {
  const bytes = Buffer.from("x123456789y").subarray(1, -1);
  const zip = writeOcfZip([{ name: "0", bytes }], activity.checkActive);
  const entries = readEntries(zip);
  expect(entries).toEqual([{ name: "0", bytes: Buffer.from("123456789") }]);
  expect(independentCrc32(entries[0].bytes)).toBe(0xcbf43926);
});

it("enforces inclusive file, name and total byte limits", () => {
  const full = new Uint8Array(limits.fileBytes);
  const files = [
    { name: "a".repeat(limits.nameLength), bytes: full },
    { name: "b", bytes: full },
    ...Array.from({ length: limits.files - 2 }, (_, index) => ({
      name: String(index),
      bytes: new Uint8Array(),
    })),
  ];
  const nameBytes = files.reduce((total, { name }) => total + name.length, 0);
  const zip = writeOcfZip(files, activity.checkActive);
  expect(zip.byteLength).toBe(
    limits.packageBytes + 76 * limits.files + 2 * nameBytes + 22,
  );
  const tooMany = [...files, { name: "extra", bytes: new Uint8Array() }];
  const oversizedBytes = new Uint8Array(limits.fileBytes + 1);
  const oversized = [{ name: "a", bytes: oversizedBytes }];
  const tooMuch = [
    ...files.slice(0, 2),
    { name: "extra", bytes: new Uint8Array(1) },
  ];
  for (const rejected of [[], tooMany, oversized, tooMuch]) {
    expect(() => writeOcfZip(rejected, activity.checkActive)).toThrow(denied);
  }
});
