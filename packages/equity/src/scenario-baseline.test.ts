import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import history from "../test/golden/class-history.json";
import {
  deriveScenarioBaseline,
  type ScenarioPoolChoice,
} from "./scenario-baseline.ts";
import { applyScenarioOwnershipStage } from "./scenario-ownership.ts";

type FixtureRecord = Readonly<{ id: string; object_type: string }>;

const lumen = Object.freeze([
  manifest.issuer,
  ...[
    "financings",
    "stakeholders",
    "stock-classes",
    "stock-legend-templates",
    "stock-plans",
    "transactions",
    "valuations",
    "vesting-terms",
  ].flatMap((name) => {
    const file = new URL(
      "../test/fixtures/lumen-labs-ocf/" + name + ".json",
      import.meta.url,
    );
    return (
      JSON.parse(readFileSync(file, "utf8"), (_key, value) =>
        value && typeof value === "object" ? Object.freeze(value) : value,
      ) as { items: FixtureRecord[] }
    ).items;
  }),
]);

const lumenPool = {
  kind: "plan",
  planId: "lumen-plan",
  holderId: "scenario-pool",
  classId: "lumen-common",
} as const;

function accepted(records: unknown, asOf: string, pool: ScenarioPoolChoice) {
  const result = deriveScenarioBaseline(records, asOf, pool);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it("reconciles the fictional Lumen opening and passes it to T93", () => {
  const { as_of: asOf } = manifest;
  const original = JSON.stringify(lumen);
  const baseline = accepted(lumen, asOf, lumenPool);
  const { opening, outstanding, grantedShares, unpricedInstruments } = baseline;
  // 5,325,000 + 3,925,000 issued shares; 300,000 unexercised options.
  // The 800,000 plan reserve also funded 50,000 issued shares.
  expect(baseline.basisClassId).toBe("lumen-common");
  expect(outstanding.totalShares).toBe(9_250_000n);
  expect(grantedShares).toBe(300_000n);
  expect(opening.availablePool.shares).toBe(450_000n);
  expect(opening.fullyDilutedShares).toBe(10_000_000n);
  expect(opening.holders).toEqual([
    { id: "lumen-holder-founder-a", shares: 5_325_000n },
    { id: "lumen-holder-founder-b", shares: 4_225_000n },
  ]);
  expect(opening.classes).toEqual([
    { id: "lumen-common", shares: 10_000_000n },
  ]);
  expect(unpricedInstruments.map(({ securityId }) => securityId)).toEqual([
    "lumen-security-safe-a",
    "lumen-security-safe-b",
  ]);

  const stage = applyScenarioOwnershipStage(opening, {
    holderDeltas: [{ holderId: lumenPool.holderId, shares: 50_000n }],
    classDeltas: [{ classId: lumenPool.classId, shares: 50_000n }],
    closingFullyDilutedShares: 10_050_000n,
    poolIncrease: { ...opening.availablePool, shares: 50_000n },
  });
  expect(stage.before).toEqual(opening);
  expect(stage.after.availablePool.shares).toBe(500_000n);
  expect(stage.after.classes[0].shares).toBe(10_050_000n);

  expect(accepted([...lumen].reverse(), asOf, lumenPool)).toEqual(baseline);
  expect(accepted(lumen, asOf, lumenPool)).toEqual(baseline);
  expect(JSON.stringify(lumen)).toBe(original);
  expect(Object.isFrozen(opening.holders[0])).toBe(true);
  expect(Object.isFrozen(outstanding.positions[0])).toBe(true);
});

it("moves exercised awards to stock on the inclusive cutoff", () => {
  const before = accepted(lumen, "2025-06-24", lumenPool);
  const after = accepted(lumen, "2025-06-25", lumenPool);
  expect(before.outstanding.totalShares).toBe(9_225_000n);
  expect(after.outstanding.totalShares).toBe(9_250_000n);
  expect(before.grantedShares).toBe(375_000n);
  expect(after.grantedShares).toBe(350_000n);
  expect(before.opening.availablePool.shares).toBe(400_000n);
  expect(after.opening).toEqual(before.opening);
  expect(after.unpricedInstruments).toEqual([]);
  expect(deriveScenarioBaseline(lumen, "2025-03-15", lumenPool)).toMatchObject({
    ok: false,
    code: "incomplete_cap_table",
  });
});

const [issuer, common, preferred] = history.records;
const base = [
  issuer,
  common,
  {
    id: "holder",
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional holder" },
  },
];
const date = "2024-03-01";
const existingPool = {
  kind: "existing-class",
  holderId: "pool-bucket",
  classId: "common",
} as const;

function stock(securityId: string, quantity: string, stockClassId = "common") {
  return {
    id: "issue-" + securityId,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: securityId,
    custom_id: securityId,
    stakeholder_id: "holder",
    stock_class_id: stockClassId,
    date,
    quantity,
    share_price: { amount: "1", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

it("counts pending deliveries in dilution through settlement", () => {
  const plan = {
    id: "plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional reserve",
    initial_shares_reserved: "12",
    stock_class_ids: ["common"],
  };
  const award = {
    id: "issue-rsu",
    object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
    date,
    security_id: "rsu",
    stakeholder_id: "holder",
    custom_id: "rsu",
    stock_plan_id: plan.id,
    compensation_type: "RSU",
    early_exercisable: false,
    expiration_date: null,
    security_law_exemptions: [],
    termination_exercise_windows: [],
    quantity: "5",
    vestings: [{ date, amount: "5" }],
  };
  const deliveryDate = "2024-03-03";
  const release = {
    id: "release",
    object_type: "TX_EQUITY_COMPENSATION_RELEASE",
    date: "2024-03-02",
    security_id: "rsu",
    quantity: "5",
    release_price: { amount: "1", currency: "USD" },
    settlement_date: deliveryDate,
    resulting_security_ids: ["delivery"],
  };
  const records = [
    ...base,
    plan,
    award,
    release,
    { ...stock("delivery", "5"), date: deliveryDate },
  ];
  const pool = { ...existingPool, kind: "plan", planId: plan.id } as const;
  const pending = accepted(records, release.date, pool);
  const delivered = accepted(records, deliveryDate, pool);
  expect(pending.opening).toEqual(delivered.opening);
  expect(pending.opening.fullyDilutedShares).toBe(12n);
  expect(pending.grantedShares).toBe(0n);
  expect(pending.outstanding.totalShares).toBe(0n);
  expect(delivered.outstanding.totalShares).toBe(5n);
});

it("keeps exact reporting equivalents and native stock quantities", () => {
  const baseline = accepted(
    [
      ...base,
      preferred,
      stock("large", "9007199254740993"),
      stock("p", "2", "preferred"),
    ],
    date,
    existingPool,
  );
  expect(baseline.opening.fullyDilutedShares).toBe(9_007_199_254_740_996n);
  expect(baseline.opening.classes).toEqual([
    { id: "common", shares: 9_007_199_254_740_993n },
    { id: "preferred", shares: 3n },
  ]);
  expect(baseline.outstanding.totalShares).toBe(9_007_199_254_740_995n);
  expect(baseline.outstanding.positions[1]).toMatchObject({
    securityId: "p",
    stockClassId: "preferred",
    shares: 2n,
    reportingShares: 3n,
  });
});

it("rejects incomplete histories, mixed units and fractional lots", () => {
  const secondCommon = { ...common, id: "other-common" };
  for (const [records, code] of [
    [[...base, stock("unknown", "1", "missing")], "missing_reference"],
    [[...base, stock("fractional", "1.5")], "invalid_stock_quantity"],
    [
      [...base, secondCommon, stock("a", "1"), stock("b", "1", "other-common")],
      "incompatible_units",
    ],
    [
      [
        ...base,
        preferred,
        stock("a", "1", "preferred"),
        stock("b", "1", "preferred"),
      ],
      "fractional_shares",
    ],
  ] as const) {
    expect(deriveScenarioBaseline(records, date, existingPool)).toMatchObject({
      ok: false,
      code,
    });
  }
});

it("rejects duplicate, ambiguous and unselected positive reserves", () => {
  const plan = {
    id: "plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional reserve",
    initial_shares_reserved: "12",
    stock_class_ids: ["common"],
  };
  const pool = { ...existingPool, kind: "plan", planId: plan.id } as const;
  const ambiguous = { ...plan, stock_class_ids: ["common", "preferred"] };
  for (const [records, choice, code] of [
    [[...base, plan, plan], pool, "duplicate_object_id"],
    [[...base, preferred, ambiguous], pool, "ambiguous_pool"],
    [[...base, plan, { ...plan, id: "other" }], pool, "ambiguous_pool"],
    [[...base, plan], existingPool, "ambiguous_pool"],
    [
      [...base, plan],
      { ...pool, classId: "missing" },
      "unsupported_pool_class",
    ],
  ] as const) {
    expect(deriveScenarioBaseline(records, date, choice)).toMatchObject({
      ok: false,
      code,
    });
  }
  const zero = accepted(
    [...base, { ...plan, initial_shares_reserved: "0" }],
    date,
    pool,
  );
  expect(zero.opening.availablePool.shares).toBe(0n);
  expect(zero.grantedShares).toBe(0n);
});

it("admits new zero-share classes and rejects colliding identifiers", () => {
  const nextPool = {
    ...existingPool,
    kind: "new-class",
    classId: "new",
  } as const;
  const records = [...base, stock("stock", "8")];
  const baseline = accepted(records, date, nextPool);
  expect(baseline.basisClassId).toBe("common");
  expect(baseline.opening.availablePool).toEqual({
    holderId: "pool-bucket",
    classId: "new",
    shares: 0n,
  });
  expect(baseline.opening.classes).toEqual([
    { id: "common", shares: 8n },
    { id: "new", shares: 0n },
  ]);
  expect(accepted([issuer], date, nextPool).basisClassId).toBe("new");

  const future = { ...common, id: "future", board_approval_date: "2025-01-01" };
  for (const pool of [
    { ...existingPool, holderId: "holder" },
    { ...nextPool, classId: "stock" },
    { ...nextPool, classId: "future" },
    { ...nextPool, classId: nextPool.holderId },
  ]) {
    expect(
      deriveScenarioBaseline([...records, future], date, pool),
    ).toMatchObject({ ok: false, code: "id_collision" });
  }
  expect(
    deriveScenarioBaseline(records, date, {
      ...existingPool,
      classId: "unknown-class",
    }),
  ).toMatchObject({ ok: false, code: "unsupported_pool_class" });
});
