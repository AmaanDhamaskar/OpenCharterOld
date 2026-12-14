import { expect, it } from "vitest";
import financings from "../test/fixtures/lumen-labs-ocf/financings.json";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import stakeholders from "../test/fixtures/lumen-labs-ocf/stakeholders.json";
import classes from "../test/fixtures/lumen-labs-ocf/stock-classes.json";
import legends from "../test/fixtures/lumen-labs-ocf/stock-legend-templates.json";
import plans from "../test/fixtures/lumen-labs-ocf/stock-plans.json";
import transactions from "../test/fixtures/lumen-labs-ocf/transactions.json";
import valuations from "../test/fixtures/lumen-labs-ocf/valuations.json";
import vesting from "../test/fixtures/lumen-labs-ocf/vesting-terms.json";
import terms from "../test/golden/class-history.json";
import lumen from "../test/golden/lumen-labs-cap-totals.json";
import golden from "../test/golden/plan-replay.json";
import { replayInstruments } from "./instrument-replay.ts";
import { replayPlans } from "./plan-replay.ts";

const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const fourth = "2024-03-04";
const [issuer, common] = terms.records;
const price = { amount: "0.125", currency: "USD" };
const base = [
  issuer,
  common,
  ...["holder", "recipient"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: `Fictional ${id}` },
  })),
  {
    id: "plan-a",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional Incentive Plan",
    initial_shares_reserved: "100",
    stock_class_ids: ["common"],
    board_approval_date: first,
    default_cancellation_behavior: "RETURN_TO_POOL",
  },
  {
    id: "plan-b",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional Incentive Plan II",
    initial_shares_reserved: "12",
    stock_class_id: "common",
    board_approval_date: first,
  },
];

function issue(security_id: string, quantity: string, date = first) {
  return {
    id: `issue-${security_id}`,
    date,
    security_id,
    stakeholder_id: "holder",
    custom_id: security_id,
    security_law_exemptions: [],
    quantity,
  };
}

function option(securityId: string, quantity: string, date = first) {
  return {
    ...issue(securityId, quantity, date),
    object_type: "TX_PLAN_SECURITY_ISSUANCE",
    compensation_type: "OPTION_NSO",
    exercise_price: price,
    early_exercisable: false,
    expiration_date: "2024-03-06",
    termination_exercise_windows: [],
  };
}

function stock(securityId: string, quantity: string, date = first) {
  return {
    ...issue(securityId, quantity, date),
    object_type: "TX_STOCK_ISSUANCE",
    stock_class_id: "common",
    stock_legend_ids: [],
    share_price: price,
  };
}

function movement(
  id: string,
  date: string,
  security_id: string,
  quantity: string,
) {
  return { id, date, security_id, quantity };
}

function poolReturn(
  id: string,
  date: string,
  source: string,
  quantity: string,
  plan = "plan-a",
) {
  return {
    ...movement(id, date, source, quantity),
    object_type: "TX_STOCK_PLAN_RETURN_TO_POOL",
    stock_plan_id: plan,
    reason_text: "Fictional return.",
  };
}

function amendment(id: string, date: string, shares_reserved: string) {
  return {
    id,
    date,
    shares_reserved,
    object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
    stock_plan_id: "plan-a",
  };
}

const grant = { ...option("option", "70"), stock_plan_id: "plan-a" };
const rsa = {
  ...stock("rsa", "30"),
  issuance_type: "RSA",
  stock_plan_id: "plan-a",
  vestings: [{ date: "2025-03-01", amount: "30" }],
};
const exercise = {
  ...movement("z-exercise", second, "option", "20"),
  object_type: "TX_PLAN_SECURITY_EXERCISE",
  resulting_security_ids: ["exercised-stock"],
};
const transfer = {
  ...movement("a-transfer", second, "option", "10"),
  object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
  resulting_security_ids: ["transferred"],
  balance_security_id: "award-balance",
};
const cancel = {
  ...movement("cancel-award", second, "award-balance", "15"),
  object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
  balance_security_id: "cancel-balance",
  reason_text: "Fictional cancellation.",
};
const records = [
  ...base,
  grant,
  rsa,
  amendment("amend-on-second", second, "95"),
  exercise,
  stock("exercised-stock", "20", second),
  transfer,
  { ...option("transferred", "10", second), stakeholder_id: "recipient" },
  {
    ...option("award-balance", "40", second),
    object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  },
  cancel,
  option("cancel-balance", "25", second),
  poolReturn("return-a", second, "award-balance", "3"),
  poolReturn("return-b", second, "award-balance", "2", "plan-b"),
  poolReturn("return-a-more", third, "award-balance", "7"),
  {
    ...movement("cancel-rsa", third, "rsa", "6"),
    object_type: "TX_STOCK_CANCELLATION",
    balance_security_id: "rsa-balance",
    reason_text: "Fictional cancellation.",
  },
  stock("rsa-balance", "24", third),
  poolReturn("return-rsa", third, "rsa", "2"),
  {
    ...movement("cancel-exercised-stock", third, "exercised-stock", "4"),
    object_type: "TX_STOCK_CANCELLATION",
    balance_security_id: "exercised-stock-balance",
    reason_text: "Fictional cancellation.",
  },
  stock("exercised-stock-balance", "16", third),
  poolReturn("return-exercised-stock", third, "exercised-stock", "4"),
  amendment("amend-on-fourth", fourth, "90"),
  { ...option("new-award", "12", fourth), stock_plan_id: "plan-a" },
];

function run(input: unknown, cutoff: string) {
  const instruments = replayInstruments(input, cutoff);
  if (!instruments.ok)
    throw new Error(`Expected T17 success, got ${instruments.code}`);
  return replayPlans(instruments.value);
}

function valueOf(input: unknown, cutoff: string) {
  const result = run(input, cutoff);
  if (!result.ok) throw new Error(`Expected plan success, got ${result.code}`);
  return result.value;
}

it.each(golden.cutoffs)(
  "reconciles exact plan capacity on $date",
  ({ date, plans }) => {
    const result = valueOf(records, date);
    expect(
      result.map(
        ({
          plan,
          authorized,
          charged,
          returned,
          committed,
          available,
          firstOverdraw,
        }) => [
          plan.id,
          String(authorized),
          String(charged),
          String(returned),
          String(committed),
          String(available),
          firstOverdraw?.date ?? null,
        ],
      ),
    ).toEqual(plans);
    expect(valueOf([...records].reverse(), date)).toEqual(result);
  },
);

it("keeps the first overdraw and source evidence through recovery and another overdraw", () => {
  const [plan] = valueOf(records, fourth);
  expect(plan.firstOverdraw).toBe(plan.history[1]);
  expect(plan.firstOverdraw).toMatchObject({
    available: -2n,
    authorizationSourceId: "amend-on-second",
  });
  expect(plan.firstOverdraw?.changes.map(({ source }) => source.id)).toEqual([
    "amend-on-second",
    "return-a",
  ]);

  const [rsaGrant] = plan.history[0].changes.filter(
    ({ kind }) => kind === "stock",
  );
  expect(rsaGrant.source).toMatchObject({ id: rsa.id, vestings: rsa.vestings });
  expect(plan.history[1].changes[1]).toMatchObject({
    kind: "return",
    disposal: { id: cancel.id },
    issuance: { id: "issue-award-balance" },
    originalGrant: { id: grant.id },
  });
});

it("evaluates overdraw after all changes for the day", () => {
  const updated = records.map((record) =>
    record.id === "amend-on-second"
      ? { ...record, shares_reserved: "98" }
      : record,
  );
  const [plan] = valueOf(updated, second);
  expect(plan).toMatchObject({ available: 1n, firstOverdraw: undefined });
});

it("waits for explicit returns even when plan terms say return to pool", () => {
  const [plan] = valueOf(
    records.filter(({ id }) => id !== "return-a" && id !== "return-b"),
    second,
  );
  expect(plan).toMatchObject({ charged: 100n, returned: 0n, available: -5n });
});

it("keeps an expired grant charged and applies reserve quantities beyond the safe integer range", () => {
  const [plan] = valueOf(
    [
      ...base,
      amendment("large-reserve", first, "9007199254740993.0"),
      { ...grant, quantity: "9007199254740994.0" },
    ],
    "2024-03-07",
  );
  expect(plan).toMatchObject({
    authorized: 9007199254740993n,
    charged: 9007199254740994n,
    available: -1n,
  });
});

it.each([
  poolReturn("before-cancellation", first, "option", "1"),
  poolReturn("z-across-plans-overspend", third, "award-balance", "4", "plan-b"),
  poolReturn("stock-overspend", third, "exercised-stock", "1"),
])("rejects unauthorized return amounts for $id", (candidate) => {
  expect(run([...records, candidate], third)).toMatchObject({
    ok: false,
    code: "pool_return_exceeds_disposal",
    sourceId: candidate.id,
  });
});

it.each(["0", "-1", "0.5"])(
  "rejects a nonpositive or fractional pool return (%s)",
  (quantity) => {
    const invalid = poolReturn(
      "invalid-return",
      third,
      "award-balance",
      quantity,
    );
    expect(run([...records, invalid], third)).toMatchObject({
      ok: false,
      code: "invalid_pool_return",
      sourceId: invalid.id,
    });
  },
);

it.each(["-1", "0.5"])(
  "rejects negative or fractional reserves (%s) only when visible",
  (quantity) => {
    const invalid = amendment("invalid-amendment", fourth, quantity);
    const input = [...records, invalid];
    expect(run(input, third).ok).toBe(true);
    expect(run(input, fourth)).toMatchObject({
      ok: false,
      code: "invalid_plan_reserve",
      sourceId: invalid.id,
    });
  },
);

it("carries a stock plan through replacement and repurchase", () => {
  const transferStock = {
    ...movement("transfer-stock", second, "rsa", "30"),
    object_type: "TX_STOCK_TRANSFER",
    resulting_security_ids: ["transferred-stock"],
  };
  const successor = {
    ...stock("transferred-stock", "30", second),
    stakeholder_id: "recipient",
  };
  const repurchase = {
    ...movement("repurchase-stock", third, "transferred-stock", "30"),
    object_type: "TX_STOCK_REPURCHASE",
    price,
    consideration_text: "Fictional repurchase.",
  };
  const result = valueOf(
    [
      ...base,
      rsa,
      transferStock,
      successor,
      repurchase,
      poolReturn("return-repurchase", third, "transferred-stock", "15"),
    ],
    third,
  );
  expect(result[0]).toMatchObject({
    charged: 30n,
    returned: 15n,
    available: 85n,
  });
  expect(
    run(
      [...base, rsa, transferStock, { ...successor, stock_plan_id: "plan-b" }],
      second,
    ),
  ).toMatchObject({
    ok: false,
    code: "inconsistent_stock_plan",
    sourceId: successor.id,
  });
});

it("uses only the original award charge from release through delayed settlement", () => {
  const rsu = {
    ...issue("rsu", "28"),
    object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
    compensation_type: "RSU",
    stock_plan_id: "plan-a",
    expiration_date: "2024-03-06",
    early_exercisable: false,
    termination_exercise_windows: [],
  };
  const release = {
    ...movement("release-rsu", second, "rsu", "8"),
    object_type: "TX_EQUITY_COMPENSATION_RELEASE",
    settlement_date: third,
    release_price: price,
    resulting_security_ids: ["settled-rsu"],
  };
  const input = [
    ...base,
    rsu,
    release,
    { ...stock("settled-rsu", "8", third), stock_plan_id: "plan-a" },
  ];
  expect(valueOf(input, second)[0]).toMatchObject({
    charged: 28n,
    available: 72n,
  });
  expect(valueOf(input, third)).toEqual(valueOf(input, second));
});

it("reconciles the fictional Lumen plan through the final cutoff", () => {
  const [plan] = valueOf(
    [
      manifest.issuer,
      ...stakeholders.items,
      ...classes.items,
      ...plans.items,
      ...vesting.items,
      ...valuations.items,
      ...financings.items,
      ...legends.items,
      ...transactions.items,
    ],
    lumen.asOf,
  );
  expect(plan).toMatchObject({
    authorized: BigInt(lumen.plan.authorized),
    charged: 400_000n,
    committed:
      BigInt(lumen.plan.issuedFromPlan) + BigInt(lumen.plan.outstandingOptions),
    returned: 50_000n,
    available: BigInt(lumen.plan.available),
    firstOverdraw: undefined,
  });
});
