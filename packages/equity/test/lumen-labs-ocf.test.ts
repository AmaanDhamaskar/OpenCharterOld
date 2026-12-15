import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { decodeOcfPackage, type OcfPackage } from "../src/ocf/package-input.ts";
import { encodeOcfPackage } from "../src/ocf/package-output.ts";
import expected from "./golden/lumen-labs-cap-totals.json";
import seriesA from "./golden/safe-published-series-a.json";

const directory = new URL("./fixtures/lumen-labs-ocf/", import.meta.url);
const siblingNames = [
  "stock-plans.json",
  "stock-legend-templates.json",
  "stock-classes.json",
  "vesting-terms.json",
  "valuations.json",
  "transactions.json",
  "stakeholders.json",
  "financings.json",
];
const fixture = ["manifest.json", ...siblingNames].map((name) => ({
  name,
  bytes: readFileSync(new URL(name, directory)),
}));

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function exportMetadata({ manifest }: OcfPackage) {
  const { as_of, generated_at, comments } = manifest;
  return { as_of, generated_at, comments };
}

it("strictly validates and round-trips the checked-in Lumen Labs package", () => {
  expect(readdirSync(directory).sort()).toEqual(
    fixture.map(({ name }) => name).sort(),
  );

  const imported = accepted(decodeOcfPackage(fixture));
  const [manifestFile, ...siblings] = fixture;
  const originalManifest = JSON.parse(manifestFile.bytes.toString("utf8"));
  const originalSiblingBodies = siblings.map(({ name, bytes }) => ({
    name,
    value: JSON.parse(bytes.toString("utf8")),
  }));
  expect(imported.manifest).toStrictEqual(originalManifest);
  expect(imported.files).toStrictEqual(originalSiblingBodies);
  expect(imported.objects).toStrictEqual([
    originalManifest.issuer,
    ...originalSiblingBodies.flatMap(({ value }) => value.items),
  ]);
  // Pin the source package so even schema-valid changes with regenerated MD5s are visible.
  expect(imported.importContext.package_sha256).toBe(
    "9c6d5931b89bb66299530549138ff83886b0177c471d8f5f33ac527f5f3c4bf8",
  );

  const exported = accepted(
    encodeOcfPackage(imported.objects, exportMetadata(imported)),
  );
  const reimported = accepted(decodeOcfPackage(exported));
  expect(reimported.objects).toStrictEqual(imported.objects);
  expect(reimported.manifest.issuer).toStrictEqual(imported.manifest.issuer);
  expect(reimported.manifest.ocf_version).toBe(imported.manifest.ocf_version);
  expect(exportMetadata(reimported)).toStrictEqual(exportMetadata(imported));
  expect(
    accepted(encodeOcfPackage(reimported.objects, exportMetadata(reimported))),
  ).toStrictEqual(exported);
});

it("rejects missing files and tampering even when the changed data still fits the schema", () => {
  expect(
    decodeOcfPackage(fixture.filter(({ name }) => name !== "financings.json")),
  ).toMatchObject({
    ok: false,
    code: "missing_file",
  });

  const changed = fixture.map(({ name, bytes }) =>
    name === "transactions.json"
      ? {
          name,
          bytes: Buffer.from(
            bytes.toString("utf8").replace('"200000.00"', '"200000.0"'),
          ),
        }
      : { name, bytes },
  );
  expect(decodeOcfPackage(changed)).toMatchObject({
    ok: false,
    code: "checksum_mismatch",
  });
});

it("rejects a JSON number in an OCF decimal field with a matching file checksum", () => {
  const [manifestFile, ...siblings] = fixture;
  const manifest = JSON.parse(manifestFile.bytes.toString("utf8"));
  const changedSiblings = siblings.map((file) => {
    if (file.name !== "transactions.json") return file;
    const bytes = Buffer.from(
      file.bytes.toString("utf8").replace('"200000.00"', "200000"),
    );
    manifest.transactions_files[0].md5 = createHash("md5")
      .update(bytes)
      .digest("hex");
    return { name: file.name, bytes };
  });
  expect(
    decodeOcfPackage([
      { name: manifestFile.name, bytes: Buffer.from(JSON.stringify(manifest)) },
      ...changedSiblings,
    ]),
  ).toMatchObject({ ok: false, code: "invalid_schema" });
});

function whole(value: unknown): bigint {
  expect(value).toMatch(/^\d+(?:\.0+)?$/);
  if (typeof value !== "string")
    throw new Error("Expected an OCF decimal string");
  return BigInt(value.split(".")[0]);
}

it("reconciles the hand-counted closing cap and the published Series A inputs", () => {
  const record = accepted(decodeOcfPackage(fixture));
  const byId = new Map(record.objects.map((object) => [object.id, object]));
  const closingStock = [
    "founder-a-balance",
    "from-warrant",
    "founder-b",
    "founder-b-transfer",
    "restricted-award",
    "from-option",
  ];
  const commonByHolder: Record<string, bigint> = {};
  for (const id of closingStock) {
    const issuance = byId.get("lumen-tx-issue-" + id)!;
    expect(issuance.stock_class_id).toBe("lumen-common");
    const holder = String(issuance.stakeholder_id);
    commonByHolder[holder] =
      (commonByHolder[holder] ?? 0n) + whole(issuance.quantity);
  }
  expect(commonByHolder).toStrictEqual(
    Object.fromEntries(
      Object.entries(expected.commonByHolder).map(([holder, quantity]) => [
        holder,
        BigInt(quantity),
      ]),
    ),
  );

  const transaction = (id: string) => byId.get("lumen-tx-" + id)!;
  const common = Object.values(commonByHolder).reduce(
    (sum, quantity) => sum + quantity,
    0n,
  );
  const preferred =
    whole(transaction("issue-bridge-preferred").quantity) -
    whole(transaction("repurchase-preferred").quantity);
  const plan = whole(transaction("amend-pool").shares_reserved);
  const exercised = whole(transaction("exercise-option").quantity);
  const restricted = whole(transaction("issue-restricted-award").quantity);
  const granted = whole(transaction("issue-active-option").quantity);
  const cancelled = whole(transaction("cancel-option").quantity);
  const returned = whole(transaction("return-cancelled-option").quantity);
  const available =
    plan - exercised - restricted - granted - cancelled + returned;
  expect(record.manifest.as_of).toBe(expected.asOf);
  expect({
    "lumen-common": String(common),
    "lumen-bridge-preferred": String(preferred),
  }).toStrictEqual(expected.outstandingByClass);
  expect({
    authorized: String(plan),
    issuedFromPlan: String(exercised + restricted),
    outstandingOptions: String(granted),
    vestedOutstandingOptions: String(
      whole(transaction("accelerate-option").quantity),
    ),
    available: String(available),
  }).toStrictEqual(expected.plan);
  expect(String(common + preferred + granted + available)).toBe(
    expected.fullyDilutedShares,
  );

  const { capitalization, safes, financing, currency } = seriesA.inputs;
  expect(common).toBe(BigInt(capitalization.commonShares));
  expect(granted).toBe(BigInt(capitalization.grantedOptions));
  expect(available).toBe(
    BigInt(capitalization.promisedOptions) +
      BigInt(capitalization.availableOptions),
  );
  for (const id of ["safe-a", "safe-b"] as const) {
    const issuance = transaction("issue-" + id);
    expect(issuance).toMatchObject({
      security_id: "lumen-security-" + id,
      stakeholder_id: "lumen-holder-" + id,
      convertible_type: "SAFE",
      investment_amount: { currency },
      conversion_triggers: [
        {
          conversion_right: {
            converts_to_future_round: true,
            conversion_mechanism: {
              conversion_timing: "POST_MONEY",
              conversion_mfn: false,
              conversion_valuation_cap: { currency },
            },
          },
        },
      ],
    });
    const amount = whole(
      (issuance.investment_amount as { amount: string }).amount,
    );
    const trigger = (
      issuance.conversion_triggers as [
        {
          conversion_right: {
            conversion_mechanism: {
              conversion_valuation_cap: { amount: string };
            };
          };
        },
      ]
    )[0];
    expect(amount).toBe(BigInt(safes[id].purchaseUsd));
    expect(String(amount)).toBe(
      expected.outstandingConvertiblePrincipalUsd[`lumen-security-${id}`],
    );
    expect(
      whole(
        trigger.conversion_right.conversion_mechanism.conversion_valuation_cap
          .amount,
      ),
    ).toBe(BigInt(safes[id].postMoneyCapUsd));
  }
  expect(financing.proRataParticipant).toBe("safe-b");
  expect(transaction("issue-safe-b").pro_rata).toBe("0.10");
});
