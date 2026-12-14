import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import type { OcfJsonObject } from "./json-input.ts";
import { decodeOcfPackage } from "./package-input.ts";
import { encodeOcfPackage } from "./package-output.ts";
import {
  checkEquityPostingCapacity,
  equityLedgerRowBytes,
} from "./posting-capacity.ts";

const companyId = "00000000-0000-0000-0000-000000000001";
const rowId = "00000000-0000-0000-0000-000000000000";
const dates = { as_of: "2024-03-01", generated_at: "2024-03-01T10:10:11Z" };
const issuer = {
  object_type: "ISSUER",
  id: "fixture-issuer",
  legal_name: "Example Issuer",
  formation_date: "2024-02-29",
  country_of_formation: "US",
};
const maxReaderBytes = 16 * 1024 * 1024;
const empty = { companyId, revision: "0", objects: [] };

type Snapshot = Parameters<typeof checkEquityPostingCapacity>[0];
type Proposal = Parameters<typeof checkEquityPostingCapacity>[1];

function holder(index: number) {
  return {
    object_type: "STAKEHOLDER",
    id: `holder-${index}`,
    name: { legal_name: "Example Holder" },
    stakeholder_type: "INSTITUTION",
  };
}

function stored(
  payload: OcfJsonObject,
  position: number,
  revision = "1",
  source: "native" | "external" = "native",
) {
  return {
    company_id: companyId,
    id:
      rowId.slice(0, -12) +
      (Number(revision) * 5001 + position).toString(16).padStart(12, "0"),
    ledger_revision: revision,
    position,
    source,
    ocf_id: String(payload.id),
    object_type: String(payload.object_type),
    payload,
  };
}

function snapshot(
  objects: readonly OcfJsonObject[],
  source: "native" | "external" = "native",
): Snapshot {
  return {
    companyId,
    revision: "1",
    objects: objects.map((payload, index) =>
      stored(payload, index + 1, "1", source),
    ),
  };
}

function native(objects: readonly unknown[], expectedRevision = "0"): Proposal {
  return {
    companyId,
    expectedRevision,
    intent: "post_native",
    source: "native",
    objects,
    importContext: null,
  };
}

function importContext(issuerId = issuer.id) {
  return {
    ocf_version: "1.2.1",
    issuer_id: issuerId,
    package_sha256: "0".repeat(64),
    ...dates,
  };
}

function imported(
  objects: readonly OcfJsonObject[],
  context: unknown,
  expectedRevision = "0",
): Proposal {
  return {
    companyId,
    expectedRevision,
    intent: "import_ocf",
    source: "external",
    objects,
    importContext: context,
  };
}

function check(snapshot: Snapshot, proposal: Proposal) {
  return checkEquityPostingCapacity(snapshot, proposal, dates);
}

it("accepts an initial native batch in its exact order and appends immutable payloads", () => {
  const first = Object.freeze(holder(1));
  const initial = check(empty, native(Object.freeze([first, issuer])));
  expect(initial).toMatchObject({
    ok: true,
    value: { revision: "1", objects: [first, issuer] },
  });
  if (!initial.ok) throw new Error("Expected an accepted initial posting");
  expect(check(empty, native([issuer, first]))).toMatchObject({
    ok: true,
    value: { readerBytes: initial.value.readerBytes, objects: [issuer, first] },
  });
  const addition = Object.freeze(holder(2));
  const head = snapshot([first, issuer]);
  const appended = check(Object.freeze(head), native([addition], "1"));
  expect(appended).toMatchObject({
    ok: true,
    value: { revision: "2", objects: [first, issuer, addition] },
  });
  if (!appended.ok) throw new Error("Expected an accepted append");
  expect(appended.value.objects[0]).toBe(first);
  expect(appended.value.objects[2]).toBe(addition);
  expect(head.objects).toHaveLength(2);
});

it("rejects missing, additional and late issuers and requires a nonempty proposal", () => {
  expect(check(empty, native([]))).toMatchObject({ code: "invalid_posting" });
  expect(check(empty, native([holder(1)]))).toMatchObject({
    code: "issuer_count",
  });
  expect(
    check(empty, native([issuer, { ...issuer, id: "another" }])),
  ).toMatchObject({ code: "issuer_count" });
  expect(check(snapshot([holder(1)]), native([issuer], "1"))).toMatchObject({
    code: "issuer_count",
  });
  expect(
    check(snapshot([issuer]), native([{ ...issuer, id: "another" }], "1")),
  ).toMatchObject({ code: "issuer_count" });
});

it("rejects substituted companies, revisions, sources, position sequences and import contexts", () => {
  const head = snapshot([issuer, holder(1)]);
  const append = native([holder(2)], "1");
  expect(check(head, { ...append, companyId: rowId })).toMatchObject({
    code: "snapshot_mismatch",
  });
  expect(check(head, { ...append, expectedRevision: "01" })).toMatchObject({
    code: "snapshot_mismatch",
  });
  expect(
    check({ ...head, revision: "2" }, { ...append, expectedRevision: "2" }),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    check(
      {
        ...head,
        objects: [head.objects[0], stored(holder(1), 2, "1", "external")],
      },
      append,
    ),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    check(
      {
        ...head,
        objects: [head.objects[0], stored(holder(1), 1, "2", "external")],
        revision: "2",
      },
      { ...append, expectedRevision: "2" },
    ),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    check(
      { ...head, objects: [head.objects[0], stored(holder(1), 3)] },
      append,
    ),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    check(
      {
        ...head,
        objects: [
          { ...head.objects[0], ocf_id: "substitution" },
          head.objects[1],
        ],
      },
      append,
    ),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    check(empty, { ...native([issuer]), source: "external" }),
  ).toMatchObject({ code: "invalid_posting" });
  expect(
    check(empty, { ...imported([issuer], importContext()), source: "native" }),
  ).toMatchObject({ code: "invalid_posting" });
  expect(check(head, imported([issuer], importContext(), "1"))).toMatchObject({
    code: "invalid_posting",
  });
  expect(
    check(
      snapshot([issuer], "external"),
      imported([issuer], importContext(), "1"),
    ),
  ).toMatchObject({ code: "invalid_posting" });
  expect(
    check(empty, { ...native([issuer]), importContext: importContext() }),
  ).toMatchObject({ code: "invalid_posting" });
  expect(
    check(empty, imported([issuer], importContext("changed"))),
  ).toMatchObject({ code: "invalid_posting" });
  expect(
    check(
      empty,
      imported([issuer], {
        ...importContext(),
        generated_at: "2024-02-30T10:10:11Z",
      }),
    ),
  ).toMatchObject({ code: "invalid_export" });
});

it("accounts for exact UTF-8 row bytes, numeric widths, escapes and duplicated long OCF IDs", () => {
  // Independent PostgreSQL 17 row_to_json results in posting-capacity.vectors.sql.
  const row = {
    company_id: companyId,
    id: rowId,
    ledger_revision: "1",
    position: 9,
    source: "native",
  } as const;
  const compact = { object_type: "ISSUER", id: "short" };
  const escaped = {
    id: 'é🐙\u0001\n\t"\\'.repeat(1200),
    object_type: "TX_STOCK_ISSUANCE",
    quantity: "9007199254740993.0000000001",
    comments: ["ö", "\b\f\r\u001f"],
    example_integer: -9007199254740991,
  };
  expect(equityLedgerRowBytes(row, compact, 241)).toBe(241);
  expect(equityLedgerRowBytes(row, compact, 240)).toBeUndefined();
  expect(
    equityLedgerRowBytes(
      { ...row, ledger_revision: "10", position: 10 },
      compact,
      243,
    ),
  ).toBe(243);
  expect(
    equityLedgerRowBytes(
      {
        ...row,
        ledger_revision: "9223372036854775807",
        position: 250,
        source: "external",
      },
      escaped,
      48392,
    ),
  ).toBe(48392);
});

it("matches PostgreSQL across a 250-row page and a second revision", () => {
  const initial = [
    issuer,
    ...Array.from({ length: 249 }, (_, index) => holder(index + 2)),
  ];
  const opened = check(empty, imported(initial, importContext()));
  const appended = check(
    snapshot(initial, "external"),
    native([holder(251)], "1"),
  );
  expect(opened).toMatchObject({ ok: true, value: { readerBytes: 85697 } });
  expect(appended).toMatchObject({
    ok: true,
    value: { readerBytes: 86039, revision: "2" },
  });
});

it("measures the cumulative T23 reader budget at and beyond 16 MiB", () => {
  const entries = [issuer, holder(1), holder(2)].map((payload) => ({
    ...payload,
    comments: Array<string>(60).fill(""),
  }));
  const emptyRowsBytes = entries.reduce(
    (total, payload, index) =>
      total +
      (equityLedgerRowBytes(
        stored(payload, index < 2 ? index + 1 : 1, index < 2 ? "1" : "2"),
        payload,
        maxReaderBytes,
      ) ?? 0),
    8,
  );
  let remaining = maxReaderBytes - emptyRowsBytes;
  for (const entry of entries) {
    for (let index = 0; index < entry.comments.length; index++) {
      const escaped = Math.min(16384, Math.floor(remaining / 6));
      entry.comments[index] = "\u0001".repeat(escaped);
      remaining -= escaped * 6;
    }
  }
  entries[2].comments[59] += "x".repeat(remaining);
  const [largeIssuer, largeHolder, lateHolder] = entries;
  const head = snapshot([largeIssuer, largeHolder]);
  // At precisely the reader limit, T13's independent package limit still applies.
  expect(check(head, native([lateHolder], "1"))).toMatchObject({
    code: "export_limit",
  });
  lateHolder.comments[59] += "x";
  expect(check(head, native([lateHolder], "1"))).toMatchObject({
    code: "reader_limit",
  });
});

it("separately applies inclusive T23 row, T13 object and T15 aggregate limits", () => {
  const holders = Array.from({ length: 5000 }, (_, index) => holder(index + 1));
  const head = snapshot([issuer, ...holders.slice(0, 3999)]);
  expect(check(head, native(holders.slice(3999, 4095), "1"))).toMatchObject({
    ok: true,
  });
  expect(check(head, native(holders.slice(3999, 4096), "1"))).toMatchObject({
    code: "export_limit",
  });
  expect(check(head, native(holders.slice(3999, 4999), "1"))).toMatchObject({
    code: "export_limit",
  });
  expect(check(head, native(holders.slice(3999, 5000), "1"))).toMatchObject({
    code: "reader_limit",
  });

  // T15 counts the collection root, six nodes for the issuer, and seven
  // nodes per stakeholder before counting the strings in its comments array.
  const rich = Array.from({ length: 10 }, (_, index) => ({
    ...holder(index),
    comments: Array<string>(index === 9 ? 9923 : 10000).fill(""),
  }));
  const richHead = snapshot([issuer, ...rich.slice(0, -1)]);
  expect(check(richHead, native(rich.slice(-1), "1"))).toMatchObject({
    ok: true,
  });
  rich[9].comments.push("");
  expect(check(richHead, native(rich.slice(-1), "1"))).toMatchObject({
    code: "collection_limit",
  });
});

it("requires an actual validated export and keeps diagnostics fixed", () => {
  expect(
    check(
      empty,
      native([issuer, { ...holder(1), stakeholder_type: "private-input" }]),
    ),
  ).toEqual({
    ok: false,
    code: "invalid_export",
    message: "The Equity ledger could not be exported as a valid OCF package.",
  });
  const sparse = new Array(1);
  expect(check(empty, native(sparse))).toMatchObject({ code: "unsafe_input" });
  const unsafe = { ...issuer, comments: ["\0"] };
  expect(check(empty, native([unsafe]))).toMatchObject({
    code: "unsafe_input",
  });
  expect(
    check(
      empty,
      imported([issuer], {
        ...importContext(),
        comments: Array<string>(4).fill("x".repeat(16384)),
      }),
    ),
  ).toMatchObject({ code: "export_limit" });
});

it("reserves capacity for hidden comments on a native append", () => {
  const largeIssuer = {
    ...issuer,
    comments: Array<string>(253).fill("a".repeat(16384)),
  };
  expect(check(empty, imported([largeIssuer], importContext()))).toMatchObject({
    ok: true,
  });
  expect(
    check(snapshot([largeIssuer]), native([holder(1)], "1")),
  ).toMatchObject({ ok: true });
  expect(
    check(snapshot([largeIssuer], "external"), native([holder(1)], "1")),
  ).toMatchObject({ code: "export_limit" });
  expect(
    checkEquityPostingCapacity(
      snapshot([issuer], "external"),
      native([holder(1)], "1"),
      {
        ...dates,
        generated_at: "2024-03-01T10:10:11.001Z",
      },
    ),
  ).toMatchObject({ code: "invalid_export" });
});

it("round-trips Lumen with the original manifest and supports a later native addition", () => {
  const directory = new URL(
    "../../test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  const opened = decodeOcfPackage(
    readdirSync(directory).map((name) => ({
      name,
      bytes: readFileSync(new URL(name, directory)),
    })),
  );
  expect(opened.ok).toBe(true);
  if (!opened.ok) throw new Error("Expected Lumen fixture");
  const { objects, importContext: context } = opened.value;
  const checked = check(empty, imported(objects, context));
  expect(checked.ok).toBe(true);
  if (!checked.ok) throw new Error("Expected an accepted import");
  const { as_of, generated_at, comments } = context;
  const preserved = encodeOcfPackage(checked.value.objects, {
    as_of,
    generated_at,
    comments,
  });
  expect(preserved.ok).toBe(true);
  if (!preserved.ok) throw new Error("Expected Lumen re-export");
  const decoded = decodeOcfPackage(preserved.value);
  expect(decoded).toMatchObject({
    ok: true,
    value: { objects, manifest: { as_of, generated_at, comments } },
  });

  const added = holder(252);
  const laterDates = {
    as_of: "2026-01-02",
    generated_at: "2026-01-02T10:10:11Z",
  };
  const head = snapshot(objects, "external");
  const appended = checkEquityPostingCapacity(
    head,
    native([added], "1"),
    laterDates,
  );
  expect(appended.ok).toBe(true);
  if (!appended.ok) throw new Error("Expected an accepted native addition");
  const combined = encodeOcfPackage(appended.value.objects, {
    ...laterDates,
    comments,
  });
  expect(combined.ok).toBe(true);
  if (!combined.ok) throw new Error("Expected combined re-export");
  const combinedPackage = decodeOcfPackage(combined.value);
  expect(combinedPackage).toMatchObject({
    ok: true,
    value: { manifest: { ...laterDates, comments } },
  });
  if (!combinedPackage.ok) throw new Error("Expected combined package");
  expect(
    combinedPackage.value.objects.filter(
      ({ object_type }) => object_type === "STAKEHOLDER",
    ),
  ).toEqual([
    ...objects.filter(({ object_type }) => object_type === "STAKEHOLDER"),
    added,
  ]);
  expect(
    combinedPackage.value.objects.filter(({ object_type }) =>
      object_type.startsWith("TX_"),
    ),
  ).toEqual(objects.filter(({ object_type }) => object_type.startsWith("TX_")));
  const reversedKeys = Object.fromEntries(Object.entries(added).reverse());
  expect(
    checkEquityPostingCapacity(head, native([reversedKeys], "1"), laterDates),
  ).toEqual(appended);
  expect(
    encodeOcfPackage([...objects, reversedKeys], { ...laterDates, comments }),
  ).toEqual(combined);
});
