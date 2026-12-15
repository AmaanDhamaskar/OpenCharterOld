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

function split(
  id: string,
  numerator: string,
  denominator: string,
  classId = "common",
) {
  return {
    id,
    date: second,
    object_type: "TX_STOCK_CLASS_SPLIT",
    stock_class_id: classId,
    split_ratio: { numerator, denominator },
  };
}

function planWithReserve(reserve: string) {
  return base.map((record) =>
    record.id === "plan-a"
      ? { ...record, initial_shares_reserved: reserve }
      : record,
  );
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

it("reconciles a reverse split with an amended reserve in the same day's units", () => {
  const splitEvent = split("z-reverse-split", "1", "2");
  const input = [
    ...planWithReserve("10"),
    { ...rsa, quantity: "10" },
    splitEvent,
    amendment("a-reverse-amendment", second, "5"),
  ];
  const [before] = valueOf(input, first);
  const [after] = valueOf(input, second);
  expect(before).toMatchObject({
    authorized: 10n,
    charged: 10n,
    available: 0n,
  });
  expect(after).toMatchObject({
    initialAuthorized: 10n,
    authorized: 5n,
    authorizationSourceId: "a-reverse-amendment",
    charged: 5n,
    available: 0n,
    firstOverdraw: undefined,
  });
  expect(after.history[0]).toEqual(before.history[0]);
  expect(after.history[1].changes.map(({ source }) => source.id)).toEqual([
    splitEvent.id,
    "a-reverse-amendment",
  ]);
  expect(valueOf([...input].reverse(), second)).toEqual(valueOf(input, second));
});

it("charges a settled option once through a forward split, reissuance, and full return", () => {
  const splitEvent = split("forward-split", "2", "1");
  const input = [
    ...base,
    { ...grant, quantity: "10" },
    { ...exercise, date: first, quantity: "10" },
    stock("exercised-stock", "10"),
    splitEvent,
    amendment("forward-amendment", second, "200"),
    {
      id: "reissue-split-stock",
      object_type: "TX_STOCK_REISSUANCE",
      date: second,
      security_id: "exercised-stock",
      resulting_security_ids: ["split-stock"],
      split_transaction_id: splitEvent.id,
    },
    stock("split-stock", "20", second),
    {
      ...movement("cancel-split-stock", third, "split-stock", "20"),
      object_type: "TX_STOCK_CANCELLATION",
      reason_text: "Fictional cancellation.",
    },
    poolReturn("return-split-stock", third, "split-stock", "20"),
  ];
  const [plan] = valueOf(input, third);
  expect(plan).toMatchObject({
    authorized: 200n,
    charged: 20n,
    returned: 20n,
    committed: 0n,
    available: 200n,
  });
  expect(plan.history[0].changes[0].source).toMatchObject({ id: grant.id });
  expect(plan.history[2].changes[0]).toMatchObject({
    issuance: { id: "issue-split-stock" },
  });
});

it("restates a dated reserve, earlier credit and unused disposal capacity while preserving an earlier overdraw", () => {
  const input = [
    ...planWithReserve("6"),
    { ...rsa, quantity: "10" },
    {
      ...movement("disposal-before-split", first, "rsa", "10"),
      object_type: "TX_STOCK_CANCELLATION",
      reason_text: "Fictional cancellation.",
    },
    poolReturn("return-before-split", first, "rsa", "2"),
    split("reverse-split", "1", "2"),
    poolReturn("return-after-split", third, "rsa", "4"),
  ];
  const [atSplit] = valueOf(input, second);
  expect(atSplit).toMatchObject({
    authorized: 3n,
    charged: 5n,
    returned: 1n,
    available: -1n,
  });
  const [plan] = valueOf(input, third);
  expect(plan).toMatchObject({
    authorized: 3n,
    charged: 5n,
    returned: 5n,
    available: 3n,
  });
  expect(plan.firstOverdraw).toBe(plan.history[0]);
  expect(plan.firstOverdraw).toMatchObject({
    date: first,
    returned: 2n,
    available: -2n,
  });
  expect(
    run([...input, poolReturn("return-excess", fourth, "rsa", "1")], fourth),
  ).toMatchObject({
    ok: false,
    code: "pool_return_exceeds_disposal",
    sourceId: "return-excess",
  });
});

const preferred = { ...common, id: "preferred", name: "Fictional Preferred" };
const multiClassBase = [
  ...base.map((record) =>
    record.id === "plan-a"
      ? { ...record, stock_class_ids: ["common", "preferred"] }
      : record,
  ),
  preferred,
];
const multiClass = [
  ...multiClassBase,
  { ...rsa, quantity: "10" },
  {
    ...stock("preferred-plan-stock", "20"),
    stock_plan_id: "plan-a",
    stock_class_id: "preferred",
  },
];

it("applies a common split factor across classes and leaves plans in unrelated classes unchanged", () => {
  const [plan, other] = valueOf(
    [
      ...multiClass,
      split("a-preferred-split", "2", "1", "preferred"),
      split("z-common-split", "4", "2"),
    ],
    second,
  );
  expect(plan).toMatchObject({
    authorized: 200n,
    charged: 60n,
    available: 140n,
  });
  expect(plan.history[1].changes[0]).toMatchObject({
    splitSourceIds: ["a-preferred-split", "z-common-split"],
  });
  expect(other).toMatchObject({ authorized: 24n, charged: 0n });
  const [unaffected] = valueOf(
    [...base, preferred, rsa, split("preferred-only", "2", "1", "preferred")],
    second,
  );
  expect(unaffected).toMatchObject({
    authorized: 100n,
    charged: 30n,
    available: 70n,
  });
});

it("uses post-split units for a plan and stock issuance effective on the split date", () => {
  const input = [
    ...base.map((record) =>
      record.id === "plan-a"
        ? { ...record, board_approval_date: second }
        : record,
    ),
    split("new-plan-split", "2", "1"),
    { ...stock("new-plan-stock", "25", second), stock_plan_id: "plan-a" },
  ];
  expect(valueOf(input, first).map(({ plan }) => plan.id)).toEqual(["plan-b"]);
  expect(valueOf(input, second)[0]).toMatchObject({
    authorized: 100n,
    charged: 25n,
    available: 75n,
  });
});

it("denies a return from a split class into a plan without comparable units", () => {
  const input = [
    ...base,
    preferred,
    { ...stock("preferred-stock", "10"), stock_class_id: "preferred" },
    split("preferred-return-split", "2", "1", "preferred"),
    {
      ...movement("cancel-preferred", third, "preferred-stock", "20"),
      object_type: "TX_STOCK_CANCELLATION",
      reason_text: "Fictional cancellation.",
    },
    poolReturn("return-preferred", third, "preferred-stock", "20"),
  ];
  expect(run(input, third)).toMatchObject({
    ok: false,
    code: "unresolved_plan_split",
    sourceId: "return-preferred",
  });
});

it.each([first, second, third])(
  "checks return units for a destination plan approved on %s",
  (approvalDate) => {
    const input = [
      ...base.map((record) =>
        record.id === "plan-b"
          ? {
              ...record,
              stock_class_id: "preferred",
              board_approval_date: approvalDate,
              initial_shares_reserved: approvalDate === first ? "100" : "200",
            }
          : record,
      ),
      preferred,
      stock("unsplit-common", "10"),
      {
        ...movement("cancel-common", first, "unsplit-common", "10"),
        object_type: "TX_STOCK_CANCELLATION",
        reason_text: "Fictional cancellation.",
      },
      split("preferred-split", "2", "1", "preferred"),
      {
        ...stock("split-preferred", "20", second),
        stock_class_id: "preferred",
      },
      {
        ...movement("cancel-split-preferred", third, "split-preferred", "20"),
        object_type: "TX_STOCK_CANCELLATION",
        reason_text: "Fictional cancellation.",
      },
    ];
    const incompatible = poolReturn(
      "return-unsplit-common",
      third,
      "unsplit-common",
      "10",
      "plan-b",
    );
    expect(run([...input, incompatible], third)).toMatchObject({
      ok: false,
      code: "unresolved_plan_split",
      sourceId: incompatible.id,
    });

    const compatible = poolReturn(
      "return-split-preferred",
      third,
      "split-preferred",
      "20",
      "plan-b",
    );
    const [, plan] = valueOf([...input, compatible], third);
    expect(plan).toMatchObject({
      authorized: 200n,
      returned: 20n,
      available: 220n,
    });
  },
);

it("converts unused classless disposal capacity by the common split factor", () => {
  const award = { ...option("classless", "10"), stock_plan_id: "plan-a" };
  const disposal = {
    ...movement("cancel-classless", first, award.security_id, "10"),
    object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
    reason_text: "Fictional cancellation.",
  };
  const input = [
    ...multiClassBase,
    award,
    disposal,
    poolReturn("return-classless-before", first, award.security_id, "2"),
    split("classless-common-split", "2", "1"),
    split("classless-preferred-split", "4", "2", "preferred"),
  ];
  const [before] = valueOf(input, second);
  expect(before).toMatchObject({
    authorized: 200n,
    charged: 20n,
    returned: 4n,
    committed: 16n,
    available: 184n,
  });

  const full = poolReturn(
    "return-classless-full",
    third,
    award.security_id,
    "16",
  );
  const [after] = valueOf([...input, full], third);
  expect(after).toMatchObject({
    authorized: 200n,
    charged: 20n,
    returned: 20n,
    committed: 0n,
    available: 200n,
  });
  expect(after.history[2].changes[0]).toMatchObject({
    kind: "return",
    originalGrant: { id: award.id },
    disposal: { id: disposal.id },
  });

  const excess = poolReturn(
    "return-classless-excess",
    third,
    award.security_id,
    "17",
  );
  expect(run([...input, excess], third)).toMatchObject({
    ok: false,
    code: "pool_return_exceeds_disposal",
    sourceId: excess.id,
  });
});

it.each([
  {
    destination: ["common", "preferred"],
    priorSplit: true,
    commonEligible: true,
  },
  {
    destination: ["preferred", "other"],
    priorSplit: false,
    commonEligible: true,
  },
  {
    destination: ["preferred", "other"],
    priorSplit: true,
    commonEligible: false,
  },
  {
    destination: ["other"],
    priorSplit: false,
    commonEligible: true,
  },
])(
  "checks classless returns to $destination with prior split $priorSplit",
  ({ destination, priorSplit, commonEligible }) => {
    const input = [
      ...base.filter(({ id }) => id !== "plan-a" && id !== "plan-b"),
      preferred,
      { ...common, id: "other", name: "Fictional Other" },
      {
        id: "plan-a",
        object_type: "STOCK_PLAN",
        plan_name: "Fictional Source Plan",
        initial_shares_reserved: "100",
        stock_class_ids: ["common", "preferred"],
        board_approval_date: third,
      },
      {
        id: "plan-b",
        object_type: "STOCK_PLAN",
        plan_name: "Fictional Destination Plan",
        initial_shares_reserved: "200",
        stock_class_ids: destination,
        board_approval_date: third,
      },
      ...(priorSplit ? [split("prior-common-split", "2", "1")] : []),
      {
        ...movement("cancel-candidate", third, "candidate", "10"),
        object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
        reason_text: "Fictional cancellation.",
      },
      poolReturn("return-candidate", third, "candidate", "10", "plan-b"),
    ];
    const award = {
      ...option("candidate", "10", third),
      stock_plan_id: "plan-a",
    };
    const denied = {
      ok: false,
      code: "unresolved_plan_split",
      sourceId: "return-candidate",
    };
    const credit = {
      authorized: 200n,
      charged: 0n,
      returned: 10n,
      committed: -10n,
      available: 210n,
    };

    const preferredInput = [
      ...input,
      { ...award, stock_class_id: "preferred" },
    ];
    expect(valueOf(preferredInput, third)[1]).toMatchObject(credit);
    const commonInput = [...input, { ...award, stock_class_id: "common" }];
    if (commonEligible) {
      expect(valueOf(commonInput, third)[1]).toMatchObject(credit);
      expect(valueOf([...input, award], third)[1]).toMatchObject(credit);
    } else {
      expect(run(commonInput, third)).toMatchObject(denied);
      expect(run([...input, award], third)).toMatchObject(denied);
    }
  },
);

it.each([
  { approvalDate: second, effectiveAtGrant: true },
  { approvalDate: third, effectiveAtGrant: true },
  { approvalDate: fourth, effectiveAtGrant: false },
  { approvalDate: "2024-03-05", effectiveAtGrant: false },
  { approvalDate: "2024-03-06", effectiveAtGrant: false },
])(
  "checks classless successor returns when preferred is approved on $approvalDate",
  ({ approvalDate, effectiveAtGrant }) => {
    const returnDate = "2024-03-05";
    const grant = {
      ...option("dated-grant", "10", third),
      stock_plan_id: "plan-a",
    };
    const successor = {
      ...option("dated-successor", "10", fourth),
      stakeholder_id: "recipient",
    };
    const input = [
      ...base.map((record) => {
        if (record.id === "plan-a")
          return {
            ...record,
            stock_class_ids: ["common", "preferred"],
            board_approval_date: third,
          };
        if (record.id === "plan-b")
          return {
            ...record,
            initial_shares_reserved: "200",
            board_approval_date: third,
          };
        return record;
      }),
      { ...preferred, board_approval_date: approvalDate },
      split("prior-dated-common-split", "2", "1"),
      {
        ...movement("transfer-dated-grant", fourth, grant.security_id, "10"),
        object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
        resulting_security_ids: [successor.security_id],
      },
      {
        ...movement(
          "cancel-dated-successor",
          returnDate,
          successor.security_id,
          "10",
        ),
        object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
        reason_text: "Fictional cancellation.",
      },
      poolReturn(
        "return-dated-successor",
        returnDate,
        successor.security_id,
        "10",
        "plan-b",
      ),
    ];
    const credit = {
      authorized: 200n,
      charged: 0n,
      returned: 10n,
      committed: -10n,
      available: 210n,
    };
    const commonInput = [
      ...input,
      { ...grant, stock_class_id: "common" },
      { ...successor, stock_class_id: "common" },
    ];
    expect(valueOf(commonInput, returnDate)[1]).toMatchObject(credit);

    const preferredInput = [
      ...input,
      { ...grant, stock_class_id: "preferred" },
      { ...successor, stock_class_id: "preferred" },
    ];
    const classlessInput = [...input, grant, successor];
    const incompatible = {
      ok: false,
      code: "unresolved_plan_split",
      sourceId: "return-dated-successor",
    };
    if (effectiveAtGrant) {
      expect(run(preferredInput, returnDate)).toMatchObject(incompatible);
      expect(run(classlessInput, returnDate)).toMatchObject(incompatible);
    } else {
      expect(replayInstruments(preferredInput, returnDate)).toMatchObject({
        ok: false,
        code: "invalid_date_order",
      });
      const [, destination] = valueOf(classlessInput, returnDate);
      expect(destination).toMatchObject(credit);
      expect(destination.history[0]?.changes[0]).toMatchObject({
        kind: "return",
        issuance: { id: successor.id },
        originalGrant: { id: grant.id, date: third },
      });
    }
  },
);

it("reports uncertainty when every source class is future-dated at grant", () => {
  const award = {
    ...option("unresolved-class", "10", third),
    stock_plan_id: "plan-a",
  };
  const returned = poolReturn(
    "return-unresolved-class",
    fourth,
    award.security_id,
    "10",
    "plan-b",
  );
  const input = [
    ...multiClassBase.map((record) =>
      record.id === "common" || record.id === "preferred"
        ? { ...record, board_approval_date: fourth }
        : record,
    ),
    award,
    {
      ...movement("cancel-unresolved-class", fourth, award.security_id, "10"),
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      reason_text: "Fictional cancellation.",
    },
    returned,
  ];
  expect(run(input, fourth)).toMatchObject({
    ok: false,
    code: "unresolved_plan_split",
    sourceId: returned.id,
  });
});

it.each([undefined, "common", "preferred"])(
  "preserves partial return capacity across plans and splits for class %s",
  (stockClassId) => {
    const award = {
      ...option("partial-credits", "10", third),
      stock_plan_id: "plan-a",
      ...(stockClassId === undefined ? {} : { stock_class_id: stockClassId }),
    };
    const sharedClasses = ["common", "preferred"];
    const input = [
      ...base.filter(({ id }) => id !== "plan-a" && id !== "plan-b"),
      preferred,
      ...["plan-a", "plan-b"].map((id) => ({
        id,
        object_type: "STOCK_PLAN",
        plan_name: `Fictional Plan ${id}`,
        initial_shares_reserved: "200",
        stock_class_ids: [...sharedClasses],
        board_approval_date: third,
      })),
      split("earlier-common-split", "2", "1"),
      award,
      {
        ...movement("cancel-partial-credits", third, award.security_id, "10"),
        object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
        reason_text: "Fictional cancellation.",
      },
      poolReturn("return-first-credit", third, award.security_id, "2"),
      { ...split("later-common-split", "2", "1"), date: fourth },
      {
        ...split("later-preferred-split", "2", "1", "preferred"),
        date: fourth,
      },
    ];
    const full = poolReturn(
      "return-unused-credit",
      fourth,
      award.security_id,
      "16",
      "plan-b",
    );
    const [source, destination] = valueOf([...input, full], fourth);
    expect(source).toMatchObject({
      authorized: 400n,
      charged: 20n,
      returned: 4n,
    });
    expect(destination).toMatchObject({
      authorized: 400n,
      returned: 16n,
      available: 416n,
    });
    expect(destination.history.at(-1)?.changes.at(-1)).toMatchObject({
      kind: "return",
      originalGrant: { id: award.id },
    });

    const excess = poolReturn(
      "return-excess-credit",
      fourth,
      award.security_id,
      "17",
      "plan-b",
    );
    expect(run([...input, excess], fourth)).toMatchObject({
      ok: false,
      code: "pool_return_exceeds_disposal",
      sourceId: excess.id,
    });
  },
);

it("bounds classless return comparisons across a replay", () => {
  const candidateClasses = Array.from({ length: 250 }, (_, index) => ({
    ...common,
    id: `candidate-class-${index}`,
    name: `Fictional Class ${index}`,
  }));
  const input = [
    ...base.filter(({ id }) => id !== "plan-a" && id !== "plan-b"),
    ...candidateClasses,
    ...["plan-a", "plan-b"].map((id) => ({
      id,
      object_type: "STOCK_PLAN",
      plan_name: `Fictional Plan ${id}`,
      initial_shares_reserved: "500",
      stock_class_ids: candidateClasses.map(({ id }) => id),
      board_approval_date: first,
    })),
    { ...option("many-credits", "401"), stock_plan_id: "plan-a" },
    {
      ...movement("cancel-many-credits", first, "many-credits", "401"),
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      reason_text: "Fictional cancellation.",
    },
    ...Array.from({ length: 400 }, (_, index) =>
      poolReturn(
        `credit-${String(index).padStart(3, "0")}`,
        second,
        "many-credits",
        "1",
        "plan-b",
      ),
    ),
    poolReturn("return-over-budget", third, "many-credits", "1", "plan-b"),
  ];
  expect(valueOf(input, second)[1]).toMatchObject({
    authorized: 500n,
    returned: 400n,
    available: 900n,
  });
  expect(run(input, third)).toMatchObject({
    ok: false,
    code: "plan_return_work_limit",
    sourceId: "return-over-budget",
  });
});

it("rejects a plan split when its classes do not have a common factor", () => {
  const input = [
    ...multiClass,
    split("preferred-only", "2", "1", "preferred"),
    amendment("multiclass-amendment", second, "200"),
  ];
  expect(run(input, first).ok).toBe(true);
  expect(run(input, second)).toMatchObject({
    ok: false,
    code: "unresolved_plan_split",
    sourceId: "preferred-only",
  });
  expect(
    run([...input, split("a-common-different", "3", "1")], second),
  ).toMatchObject({
    ok: false,
    code: "unresolved_plan_split",
    sourceId: "preferred-only",
  });
});

it.each([
  { state: "outstanding", award: { ...grant, quantity: "20" }, movements: [] },
  {
    state: "pending settlement",
    award: {
      ...issue("option", "20"),
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      compensation_type: "RSU",
      stock_plan_id: "plan-a",
      expiration_date: "2024-03-06",
      early_exercisable: false,
      termination_exercise_windows: [],
    },
    movements: [
      {
        ...exercise,
        object_type: "TX_EQUITY_COMPENSATION_RELEASE",
        date: first,
        settlement_date: third,
        release_price: price,
      },
      stock("exercised-stock", "20", third),
    ],
  },
])(
  "rejects unresolved award units when a class split occurs during $state",
  ({ award, movements }) => {
    const input = [
      ...base,
      award,
      ...movements,
      split("award-split", "2", "1"),
    ];
    expect(run(input, second)).toMatchObject({
      ok: false,
      code: "unresolved_plan_split",
      sourceId: "award-split",
    });
  },
);

it("rejects an unresolved undated reserve and a fractional reverse split", () => {
  const undated = base.map((record) => {
    if (record.id !== "plan-a") return record;
    const plan: Record<string, unknown> = { ...record };
    delete plan.board_approval_date;
    return plan;
  });
  expect(
    run([...undated, split("undated-split", "2", "1")], second),
  ).toMatchObject({
    ok: false,
    code: "unresolved_plan_split",
    sourceId: "undated-split",
  });
  expect(
    run([...planWithReserve("9"), split("fractional-split", "1", "2")], second),
  ).toMatchObject({
    ok: false,
    code: "fractional_plan_split",
    sourceId: "fractional-split",
  });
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
