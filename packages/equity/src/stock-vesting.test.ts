import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import terms from "../test/golden/class-history.json";
import golden from "../test/golden/stock-vesting.json";
import { ExactValue } from "./exact-value.ts";
import { replayInstruments } from "./instrument-replay.ts";
import { decodeOcfPackage } from "./ocf/package-input.ts";
import { reconcileStockVesting } from "./stock-vesting.ts";
import type { StockVestingAmounts } from "./stock-vesting-lineage.ts";

const [issuer, common, preferred] = terms.records;
const price = { amount: "1", currency: "USD" };
const issuedOn = "2024-01-01";
const cliff = "2024-03-01";
const base = [
  { ...issuer, formation_date: "2020-01-01" },
  { ...common, board_approval_date: "2020-01-01" },
  ...["founder", "recipient"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INDIVIDUAL",
    name: { legal_name: `Fictional ${id}` },
  })),
];

function issue(
  security_id: string,
  quantity: string,
  date = issuedOn,
  stakeholder_id = "founder",
) {
  return {
    id: `issue-${security_id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id,
    custom_id: security_id,
    date,
    stakeholder_id,
    stock_class_id: "common",
    quantity,
    share_price: price,
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function balances(records: readonly unknown[], date: string) {
  const instruments = accepted(replayInstruments(records, date));
  const result = reconcileStockVesting(instruments);
  if (result.ok) {
    const byId = new Map(
      instruments.stock.positions.map((position) => [
        position.securityId,
        position,
      ]),
    );
    for (const lot of result.value.current) {
      expect(lot.position).toBe(byId.get(lot.position.securityId));
      const { vesting, position } = lot;
      if (vesting.kind !== "resolved") continue;
      const total = vesting.vestedQuantity.add(vesting.unvestedQuantity);
      const expected = ExactValue.fromInteger(position.quantity);
      expect(total.compare(expected)).toBe(0);
    }
  }
  return result;
}

function quantities(evidence: StockVestingAmounts) {
  if (evidence.kind !== "resolved") throw new Error(evidence.reason);
  return [
    evidence.vestedQuantity.format(2, "exact"),
    evidence.unvestedQuantity.format(2, "exact"),
  ];
}

function split(
  id: string,
  date: string,
  numerator: string,
  denominator: string,
) {
  return {
    id,
    object_type: "TX_STOCK_CLASS_SPLIT",
    date,
    stock_class_id: "common",
    split_ratio: { numerator, denominator },
  };
}

function repurchase(
  security_id: string,
  quantity: string,
  date: string,
  balance_security_id?: string,
) {
  return {
    id: `repurchase-${security_id}`,
    object_type: "TX_STOCK_REPURCHASE",
    date,
    security_id,
    quantity,
    price,
    consideration_text: "Synthetic repurchase",
    ...(balance_security_id ? { balance_security_id } : {}),
  };
}

const rsa = {
  ...issue("rsa", "10"),
  issuance_type: "RSA",
  vestings: [
    { date: cliff, amount: "3.50" },
    { date: "2024-05-01", amount: "6.50" },
  ],
};

function legacyTerms(allocation_type: string, numerators: readonly string[]) {
  return {
    id: "legacy-terms",
    object_type: "VESTING_TERMS",
    name: "Fictional vesting terms",
    description: "Synthetic dated allocations.",
    allocation_type,
    vesting_conditions: numerators.map((numerator, index) => ({
      id: `condition-${index}`,
      trigger: {
        type: "VESTING_SCHEDULE_ABSOLUTE",
        date: index === 0 ? cliff : "2024-05-01",
      },
      next_condition_ids: [],
      portion: { numerator, denominator: "20" },
    })),
  };
}

const acceleration = {
  id: "accelerate",
  object_type: "TX_VESTING_ACCELERATION",
  security_id: "rsa",
  date: "2024-02-01",
  quantity: "1.25",
  reason_text: "Synthetic acceleration",
};

const chain = [
  ...base,
  rsa,
  acceleration,
  split("split", "2024-02-10", "2", "1"),
  {
    id: "reissue",
    object_type: "TX_STOCK_REISSUANCE",
    date: "2024-02-10",
    security_id: "rsa",
    resulting_security_ids: ["split-certificate"],
    split_transaction_id: "split",
  },
  issue("split-certificate", "20", "2024-02-10"),
  {
    id: "transfer",
    object_type: "TX_STOCK_TRANSFER",
    date: "2024-02-11",
    security_id: "split-certificate",
    quantity: "20",
    resulting_security_ids: ["transferred"],
  },
  issue("transferred", "20", "2024-02-11", "recipient"),
  split("reverse", "2024-02-12", "1", "2"),
  {
    id: "cancel-part",
    object_type: "TX_STOCK_CANCELLATION",
    date: "2024-02-13",
    security_id: "transferred",
    quantity: "4",
    balance_security_id: "balance",
    reason_text: "Synthetic cancellation",
  },
  issue("balance", "6", "2024-02-13", "recipient"),
  repurchase("balance", "6", "2024-02-15"),
];

describe("restricted stock vesting", () => {
  it.each(golden.checkpoints)(
    "reconciles original and adjusted balances at $date",
    (expected) => {
      const result = accepted(balances(chain, expected.date));
      const [lot] = result.current;
      const [original] = result.originals;
      expect(result.current).toHaveLength(1);
      expect(result.originals).toHaveLength(1);
      expect(lot.position.securityId).toBe(expected.id);
      expect(lot.position.quantity).toBe(BigInt(expected.quantity));
      expect(lot.originAllocation).toEqual({
        kind: "resolved",
        originSecurityIds: ["rsa"],
        includesUntrackedStock: false,
      });
      const { vested, unvested } = expected;
      expect(quantities(lot.vesting)).toEqual([vested, unvested]);
      expect(original.issuance).toMatchObject(rsa);
      expect(original.issuedQuantity.numerator).toBe(10n);
      expect(quantities(original.atTrigger)).toEqual(["0.00", "10.00"]);
      if (expected.date >= acceleration.date) {
        expect(quantities(original.beforeMovements)).toEqual(["1.25", "8.75"]);
        const rows = original.schedule?.tranches ?? [];
        const amounts = rows.map((row) => row.quantity.format(2, "exact"));
        expect(amounts).toEqual(["1.25", "2.25", "6.50"]);
        expect(rows.map((row) => row.date)).toEqual([
          "2024-02-01",
          cliff,
          "2024-05-01",
        ]);
      }
    },
  );

  it.each(golden.datedAccelerations.checkpoints)(
    "uses the recorded share units for accelerations through $date",
    (expected) => {
      const postSplit = { ...acceleration, date: "2024-02-02", quantity: "3" };
      const records = [
        ...base,
        { ...rsa, vestings: [{ date: cliff, amount: "10" }] },
        split("first-split", "2024-02-01", "2", "1"),
        postSplit,
        {
          ...acceleration,
          id: "same-day-first",
          date: "2024-02-03",
          quantity: "2",
        },
        {
          ...acceleration,
          id: "same-day-second",
          date: "2024-02-03",
          quantity: "3",
        },
        split("z-second-split", "2024-02-03", "2", "1"),
        split("reverse-split", "2024-02-04", "1", "2"),
        {
          ...acceleration,
          id: "after-reverse",
          date: "2024-02-05",
          quantity: "1",
        },
      ];
      const result = accepted(balances(records, expected.date));
      const { current, originals } = result;
      expect(current).toHaveLength(1);
      expect(current[0].position.quantity).toBe(BigInt(expected.quantity));
      expect(quantities(current[0].vesting)).toEqual([
        expected.vested,
        expected.unvested,
      ]);
      expect(quantities(originals[0].beforeMovements)).toEqual([
        expected.originalVested,
        expected.originalUnvested,
      ]);
      if (expected.date >= postSplit.date) {
        const checked = replayInstruments(records, expected.date);
        const instruments = accepted(checked);
        const { snapshot } = instruments.stock.history;
        accepted(reconcileStockVesting(instruments));
        expect(snapshot.objectById(postSplit.id)).toEqual(postSplit);
        const [tranche] = originals[0].schedule?.tranches ?? [];
        expect(tranche.quantity.format(2, "exact")).toBe("1.50");
        expect(tranche.source).toMatchObject({
          kind: "acceleration",
          transactionId: postSplit.id,
        });
      }
    },
  );

  it("accelerates three post-split shares from one legacy tranche", () => {
    const stock = { ...issue("rsa", "10"), issuance_type: "RSA" };
    const { id, date } = acceleration;
    const postSplit = { ...acceleration, quantity: "3" };
    const schedule = legacyTerms("CUMULATIVE_ROUND_DOWN", ["20"]);
    const issuance = { ...stock, vesting_terms_id: schedule.id };
    const records = [
      ...base,
      schedule,
      issuance,
      split("split", "2024-01-31", "2", "1"),
      postSplit,
    ];
    const { current, originals } = accepted(balances(records, date));
    expect(current[0].position.quantity).toBe(20n);
    expect(quantities(current[0].vesting)).toEqual(["3.00", "17.00"]);
    const [original] = originals;
    expect(original.issuance).toEqual(issuance);
    expect(quantities(original.atTrigger)).toEqual(["0.00", "10.00"]);
    expect(quantities(original.beforeMovements)).toEqual(["1.50", "8.50"]);
    const tranches = original.schedule?.tranches ?? [];
    const amounts = tranches.map(({ quantity }) => quantity.format(2, "exact"));
    expect(amounts).toEqual(["1.50", "8.50"]);
    expect(tranches).toMatchObject([
      {
        date,
        source: {
          kind: "acceleration",
          transactionId: id,
          allocations: [
            {
              date: cliff,
              quantity: expect.any(ExactValue),
              source: { kind: "condition", conditionId: "condition-0" },
            },
          ],
        },
      },
      { date: cliff },
    ]);
    const instruments = accepted(replayInstruments(records, date));
    const { snapshot } = instruments.stock.history;
    expect(snapshot.objectById(id)).toEqual(postSplit);
  });

  it("preserves exact fractional terms after a three-for-one split", () => {
    const terms = legacyTerms("FRACTIONAL", ["20"]);
    const issuance = {
      ...issue("rsa", "10"),
      issuance_type: "RSA",
      vesting_terms_id: terms.id,
    };
    const { current, originals } = accepted(
      balances(
        [
          ...base,
          terms,
          issuance,
          split("three-for-one", "2024-01-31", "3", "1"),
          { ...acceleration, quantity: "1" },
        ],
        acceleration.date,
      ),
    );

    expect(current[0].position.quantity).toBe(30n);
    expect(quantities(current[0].vesting)).toEqual(["1.00", "29.00"]);
    const { beforeMovements, atTrigger, schedule } = originals[0];
    expect(originals[0].issuance).toEqual(issuance);
    expect(quantities(atTrigger)).toEqual(["0.00", "10.00"]);
    if (beforeMovements.kind !== "resolved")
      throw new Error(beforeMovements.reason);
    const vested = ExactValue.fromRatio(1n, 3n);
    const unvested = ExactValue.fromRatio(29n, 3n);
    expect(beforeMovements.vestedQuantity.compare(vested)).toBe(0);
    expect(beforeMovements.unvestedQuantity.compare(unvested)).toBe(0);
    expect(schedule?.vestedQuantity.compare(vested)).toBe(0);
    expect(schedule?.unvestedQuantity.compare(unvested)).toBe(0);
    expect(
      schedule?.tranches.map(({ quantity }) => [
        quantity.numerator,
        quantity.denominator,
      ]),
    ).toEqual([
      [1n, 3n],
      [29n, 3n],
    ]);
    expect(schedule?.tranches[0].source).toMatchObject({
      kind: "acceleration",
      transactionId: acceleration.id,
      allocations: [{ date: cliff, source: { kind: "condition" } }],
    });
  });

  it.each([
    ["CUMULATIVE_ROUND_DOWN", false, "1.50", "7.00", "6.00", "14.00"],
    ["FRACTIONAL", false, "2.00", "6.50", "7.00", "13.00"],
    ["CUMULATIVE_ROUND_DOWN", true, "2.00", "6.50", "7.00", "13.00"],
  ] as const)(
    "preserves %s allocations with explicit rows %s",
    (allocation, explicit, first, last, vested, unvested) => {
      const { vestings, ...stock } = rsa;
      const terms = legacyTerms(allocation, ["7", "13"]);
      const result = accepted(
        balances(
          [
            ...base,
            terms,
            {
              ...stock,
              vesting_terms_id: terms.id,
              ...(explicit ? { vestings } : {}),
            },
            split("split", "2024-01-31", "2", "1"),
            { ...acceleration, quantity: "3" },
          ],
          cliff,
        ),
      );
      expect(quantities(result.current[0].vesting)).toEqual([vested, unvested]);
      expect(
        result.originals[0].schedule?.tranches.map(({ quantity }) =>
          quantity.format(2, "exact"),
        ),
      ).toEqual(["1.50", first, last]);
    },
  );

  it("keeps whole issuance shares recorded fractionally after a reverse split", () => {
    const stock = { ...issue("rsa", "10"), issuance_type: "RSA" };
    const terms = legacyTerms("CUMULATIVE_ROUND_DOWN", ["20"]);
    const result = accepted(
      balances(
        [
          ...base,
          terms,
          { ...stock, vesting_terms_id: terms.id },
          split("reverse-split", "2024-01-31", "1", "2"),
          { ...acceleration, quantity: "1.5" },
        ],
        acceleration.date,
      ),
    );
    expect(quantities(result.originals[0].beforeMovements)).toEqual([
      "3.00",
      "7.00",
    ]);
    expect(quantities(result.current[0].vesting)).toEqual(["1.50", "3.50"]);
  });

  it("rejects an amount that fits neither basis for whole-share terms", () => {
    const stock = { ...issue("rsa", "10"), issuance_type: "RSA" };
    const terms = legacyTerms("CUMULATIVE_ROUND_DOWN", ["20"]);
    const records = [
      ...base,
      terms,
      { ...stock, vesting_terms_id: terms.id },
      split("split", "2024-01-31", "2", "1"),
      acceleration,
    ];
    expect(balances(records, acceleration.date)).toMatchObject({
      ok: false,
      code: "invalid_quantity",
      sourceId: acceleration.id,
    });
  });

  it("checks donor capacity for an unsupported split basis", () => {
    const records = [
      ...base,
      rsa,
      split("three-for-one", "2024-01-31", "3", "1"),
      { ...acceleration, quantity: "1" },
      {
        ...acceleration,
        id: "too-much",
        date: "2024-02-02",
        quantity: "30",
      },
    ];
    expect(balances(records, "2024-02-02")).toMatchObject({
      ok: false,
      code: "over_acceleration",
      sourceId: "too-much",
    });
  });

  it("keeps a new same-day issuance in its issued share units", () => {
    const records = [
      ...base,
      rsa,
      split("z-split-before-issuance", issuedOn, "2", "1"),
      { ...acceleration, date: issuedOn, quantity: "3" },
    ];
    const result = accepted(balances(records, issuedOn));
    expect(quantities(result.current[0].vesting)).toEqual(["3.00", "7.00"]);
    const { atTrigger } = result.originals[0];
    expect(quantities(atTrigger)).toEqual(["3.00", "7.00"]);
  });

  it.each([
    ["without legacy terms", rsa],
    ["with FRACTIONAL terms", { ...rsa, vesting_terms_id: "legacy-terms" }],
  ] as const)(
    "preserves origins for an unsupported row basis %s",
    (_, issuance) => {
      const date = "2024-02-03";
      const records = [
        ...base,
        legacyTerms("FRACTIONAL", ["20"]),
        issuance,
        split("three-for-one", "2024-02-01", "3", "1"),
        { ...acceleration, date: "2024-02-02", quantity: "1" },
        {
          id: "transfer-all",
          object_type: "TX_STOCK_TRANSFER",
          date,
          security_id: "rsa",
          quantity: "30",
          resulting_security_ids: ["transferred"],
        },
        issue("transferred", "30", date, "recipient"),
      ];
      const result = accepted(balances(records, date));
      const unresolved = {
        kind: "unresolved",
        reason: "unsupported_acceleration_basis",
        sourceId: acceleration.id,
      };
      expect(result.current).toMatchObject([
        {
          position: { securityId: "transferred", quantity: 30n },
          originAllocation: { kind: "resolved", originSecurityIds: ["rsa"] },
          vesting: unresolved,
        },
      ]);
      expect(result.originals).toHaveLength(1);
      expect(result.originals[0]).toMatchObject({
        issuance,
        origin: { kind: "direct_stock", trigger: issuance },
        beforeMovements: unresolved,
        schedule: undefined,
      });
      const { atTrigger } = result.originals[0];
      expect(quantities(atTrigger)).toEqual(["0.00", "10.00"]);
    },
  );

  it("leaves an acceleration on a retired certificate unresolved", () => {
    const disposedOn = "2024-02-01";
    const records = [
      ...base,
      rsa,
      repurchase("rsa", "10", disposedOn),
      { ...acceleration, date: "2024-02-02", quantity: "1" },
    ];
    const result = accepted(balances(records, "2024-02-02"));
    expect(result.current).toEqual([]);
    expect(result.originals).toHaveLength(1);
    expect(result.originals[0].beforeMovements).toEqual({
      kind: "unresolved",
      reason: "unsupported_acceleration_basis",
      sourceId: acceleration.id,
    });
    const { atTrigger } = result.originals[0];
    expect(quantities(atTrigger)).toEqual(["0.00", "10.00"]);
  });

  it("retains issuance evidence after cancellation and repurchase", () => {
    const partial = accepted(balances(chain, "2024-02-13"));
    expect(partial.current).toMatchObject([
      {
        position: {
          securityId: "balance",
          stakeholderId: "recipient",
          quantity: 6n,
        },
        originAllocation: { kind: "resolved", originSecurityIds: ["rsa"] },
        vesting: {
          kind: "unresolved",
          reason: "unallocated_movement",
          sourceId: "cancel-part",
        },
      },
    ]);
    const after = accepted(balances(chain, "2024-02-15"));
    expect(after.current).toEqual([]);
    expect(after.originals).toHaveLength(1);
    expect(after.originals[0].origin).toMatchObject({
      kind: "direct_stock",
      trigger: { id: rsa.id, date: issuedOn },
    });
  });

  it("carries uniform balances and flags competing successor terms", () => {
    const transferDate = "2024-02-04";
    const records = [
      ...base,
      { ...rsa, vestings: [{ date: cliff, amount: "10" }] },
      {
        id: "transfer-three",
        object_type: "TX_STOCK_TRANSFER",
        date: transferDate,
        security_id: "rsa",
        quantity: "3",
        resulting_security_ids: ["recipient-stock"],
        balance_security_id: "founder-stock",
      },
      issue("founder-stock", "7", transferDate),
    ];
    const recipient = issue("recipient-stock", "3", transferDate, "recipient");
    const result = accepted(balances([...records, recipient], transferDate));
    expect(result.current.map((lot) => quantities(lot.vesting))).toEqual([
      ["0.00", "7.00"],
      ["0.00", "3.00"],
    ]);
    const competing = accepted(
      balances(
        [
          ...records,
          { ...recipient, vestings: [{ date: transferDate, amount: "3" }] },
        ],
        cliff,
      ),
    );
    expect(competing.current[1]).toMatchObject({
      originAllocation: { kind: "resolved", originSecurityIds: ["rsa"] },
      vesting: {
        kind: "unresolved",
        reason: "competing_schedule",
        sourceId: recipient.id,
      },
    });
  });

  it("keeps exact vesting when both RSA successors have unknown origins", () => {
    const consolidatedOn = "2024-02-10";
    const movedOn = "2024-02-11";
    const records = [
      ...base,
      ...["rsa-a", "rsa-b"].map((id) => ({
        ...issue(id, "1"),
        issuance_type: "RSA",
        vestings: [{ date: cliff, amount: "1" }],
      })),
      {
        id: "combine-rsas",
        object_type: "TX_STOCK_CONSOLIDATION",
        date: consolidatedOn,
        security_ids: ["rsa-a", "rsa-b"],
        resulting_security_id: "combined",
      },
      issue("combined", "2", consolidatedOn),
      {
        id: "transfer-one",
        object_type: "TX_STOCK_TRANSFER",
        date: movedOn,
        security_id: "combined",
        quantity: "1",
        resulting_security_ids: ["transferred"],
        balance_security_id: "retained",
      },
      issue("retained", "1", movedOn),
      issue("transferred", "1", movedOn, "recipient"),
      issue("ordinary", "1"),
      {
        id: "combine-with-ordinary",
        object_type: "TX_STOCK_CONSOLIDATION",
        date: "2024-02-12",
        security_ids: ["retained", "ordinary"],
        resulting_security_id: "mixed",
      },
      issue("mixed", "2", "2024-02-12"),
      split("split-mixed", "2024-02-13", "2", "1"),
      {
        id: "replace-mixed",
        object_type: "TX_STOCK_REISSUANCE",
        date: "2024-02-13",
        security_id: "mixed",
        resulting_security_ids: ["replacement"],
        split_transaction_id: "split-mixed",
      },
      issue("replacement", "4", "2024-02-13"),
      repurchase("replacement", "2", "2024-02-14", "final-balance"),
      issue("final-balance", "2", "2024-02-14"),
    ];

    const [combined] = accepted(balances(records, consolidatedOn)).current;
    expect(combined.originAllocation).toEqual({
      kind: "resolved",
      originSecurityIds: ["rsa-a", "rsa-b"],
      includesUntrackedStock: false,
    });
    expect(quantities(combined.vesting)).toEqual(["0.00", "2.00"]);

    const { current } = accepted(balances(records, movedOn));
    const unresolved = {
      kind: "unresolved",
      possibleSecurityIds: ["rsa-a", "rsa-b"],
      mayIncludeUntrackedStock: false,
      unresolvedMovementIds: ["transfer-one"],
    };
    expect(current.map(({ position }) => position.securityId)).toEqual([
      "retained",
      "transferred",
    ]);
    for (const lot of current) {
      expect(lot.originAllocation).toEqual(unresolved);
      expect(quantities(lot.vesting)).toEqual(["0.00", "1.00"]);
    }

    const [replacement, transferred] = accepted(
      balances(records, "2024-02-13"),
    ).current;
    expect(replacement.position.securityId).toBe("replacement");
    expect(replacement.originAllocation).toEqual({
      ...unresolved,
      mayIncludeUntrackedStock: true,
    });
    expect(quantities(replacement.vesting)).toEqual(["2.00", "2.00"]);
    expect(transferred.originAllocation).toEqual(unresolved);
    expect(quantities(transferred.vesting)).toEqual(["0.00", "2.00"]);

    const [partial] = accepted(balances(records, "2024-02-14")).current;
    const finalAllocation = {
      ...unresolved,
      mayIncludeUntrackedStock: true,
      unresolvedMovementIds: ["transfer-one", "repurchase-replacement"],
    };
    expect(partial.position.securityId).toBe("final-balance");
    expect(partial.originAllocation).toEqual(finalAllocation);
    expect(partial.vesting).toEqual({
      kind: "unresolved",
      reason: "unallocated_movement",
      sourceId: "repurchase-replacement",
    });

    const [vested] = accepted(balances(records, cliff)).current;
    expect(vested.originAllocation).toEqual(finalAllocation);
    expect(quantities(vested.vesting)).toEqual(["2.00", "0.00"]);
  });

  it("keeps ordinary stock possible after a partial RSA repurchase", () => {
    const consolidatedOn = "2024-04-01";
    const repurchasedOn = "2024-04-02";
    const records = [
      ...base,
      { ...issue("rsa", "1"), issuance_type: "RSA" },
      issue("ordinary", "1"),
      {
        id: "combine-stock",
        object_type: "TX_STOCK_CONSOLIDATION",
        date: consolidatedOn,
        security_ids: ["rsa", "ordinary"],
        resulting_security_id: "combined",
      },
      issue("combined", "2", consolidatedOn),
      repurchase("combined", "1", repurchasedOn, "retained"),
      issue("retained", "1", repurchasedOn),
    ];

    const [combined] = accepted(balances(records, consolidatedOn)).current;
    expect(combined.originAllocation).toEqual({
      kind: "resolved",
      originSecurityIds: ["rsa"],
      includesUntrackedStock: true,
    });
    const [retained] = accepted(balances(records, repurchasedOn)).current;
    expect(retained.originAllocation).toEqual({
      kind: "unresolved",
      possibleSecurityIds: ["rsa"],
      mayIncludeUntrackedStock: true,
      unresolvedMovementIds: ["repurchase-combined"],
    });
    expect(quantities(retained.vesting)).toEqual(["1.00", "0.00"]);
  });

  it("tracks unresolved conversion restrictions", () => {
    const date = "2024-04-01";
    const result = accepted(
      balances(
        [
          ...base,
          preferred,
          {
            ...rsa,
            quantity: "4",
            stock_class_id: "preferred",
            vestings: [
              { date: cliff, amount: "2" },
              { date: "2024-05-01", amount: "2" },
            ],
          },
          {
            id: "convert",
            object_type: "TX_STOCK_CONVERSION",
            date,
            security_id: "rsa",
            quantity_converted: "2",
            balance_security_id: "preferred-balance",
            resulting_security_ids: ["converted"],
          },
          issue("converted", "3", date),
          {
            ...issue("preferred-balance", "2", date),
            stock_class_id: "preferred",
          },
        ],
        date,
      ),
    );
    expect(result.current).toMatchObject([
      {
        position: { securityId: "converted", quantity: 3n },
        originAllocation: { kind: "resolved", originSecurityIds: ["rsa"] },
        vesting: { kind: "unresolved", reason: "unallocated_conversion" },
      },
      {
        position: { securityId: "preferred-balance", quantity: 2n },
        originAllocation: { kind: "resolved", originSecurityIds: ["rsa"] },
        vesting: { kind: "unresolved", reason: "unallocated_movement" },
      },
    ]);
  });

  it("keeps fully vested direct RSA evidence under the OCF default", () => {
    const issuance = { ...issue("no-terms", "4"), issuance_type: "RSA" };
    const result = accepted(balances([...base, issuance], cliff));
    const [original] = result.originals;
    expect(original.issuance).toMatchObject(issuance);
    expect(quantities(original.atTrigger)).toEqual(["4.00", "0.00"]);
    expect(quantities(result.current[0].vesting)).toEqual(["4.00", "0.00"]);
    expect(original.schedule?.tranches[0].source).toEqual({ kind: "issuance" });
  });

  it("keeps T75 early exercise evidence after repurchase", () => {
    const exercisedOn = "2024-01-20";
    const repurchasedOn = "2024-02-10";
    const exercise = {
      id: "exercise",
      object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
      date: exercisedOn,
      security_id: "option",
      quantity: "7",
      resulting_security_ids: ["exercise-stock"],
    };
    const records = [
      ...base,
      {
        id: "plan",
        object_type: "STOCK_PLAN",
        plan_name: "Fictional plan",
        stock_class_ids: ["common"],
        initial_shares_reserved: "100",
      },
      {
        id: "issue-option",
        object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
        date: issuedOn,
        security_id: "option",
        stakeholder_id: "founder",
        stock_class_id: "common",
        custom_id: "option",
        security_law_exemptions: [],
        quantity: "10",
        stock_plan_id: "plan",
        compensation_type: "OPTION_NSO",
        exercise_price: price,
        early_exercisable: true,
        expiration_date: null,
        termination_exercise_windows: [],
        vestings: [
          { date: "2024-01-15", amount: "4" },
          { date: cliff, amount: "6" },
        ],
      },
      exercise,
      issue("exercise-stock", "7", exercisedOn),
      repurchase("exercise-stock", "4", repurchasedOn, "exercise-balance"),
      issue("exercise-balance", "3", repurchasedOn),
      repurchase("exercise-balance", "3", "2024-02-11"),
    ];
    const initial = accepted(balances(records, exercisedOn));
    expect(quantities(initial.current[0].vesting)).toEqual(["4.00", "3.00"]);
    expect(initial.originals[0].origin).toMatchObject({
      kind: "early_exercise",
      trigger: exercise,
    });
    expect(initial.originals[0].schedule?.securityId).toBe("option");
    const partial = accepted(balances(records, repurchasedOn));
    expect(partial.current[0]).toMatchObject({
      position: { securityId: "exercise-balance", quantity: 3n },
      originAllocation: {
        kind: "resolved",
        originSecurityIds: ["exercise-stock"],
      },
      vesting: { kind: "unresolved", reason: "unallocated_movement" },
    });
    const after = accepted(balances(records, cliff));
    expect(after.current).toEqual([]);
    expect(after.originals).toHaveLength(1);
    expect(quantities(after.originals[0].atTrigger)).toEqual(["4.00", "3.00"]);
    const { beforeMovements } = after.originals[0];
    expect(quantities(beforeMovements)).toEqual(["7.00", "0.00"]);
    expect(after.awards.outstanding[0].award.quantity).toBe(3n);
  });

  it("rejects acceleration without enough dated donor shares", () => {
    expect(
      balances([...base, rsa, { ...acceleration, quantity: "11" }], cliff),
    ).toMatchObject({
      ok: false,
      code: "over_acceleration",
    });
  });

  it("bounds aggregate schedules", () => {
    const conditions = 300;
    const schedule = {
      id: "legacy",
      object_type: "VESTING_TERMS",
      name: "Fictional schedule",
      description: "A chain of dated remainder allocations.",
      allocation_type: "CUMULATIVE_ROUND_DOWN",
      vesting_conditions: Array.from({ length: conditions }, (_, index) => ({
        id: `condition-${index}`,
        trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: issuedOn },
        next_condition_ids:
          index + 1 < conditions ? [`condition-${index + 1}`] : [],
        portion: { numerator: "1", denominator: "1", remainder: true },
      })),
    };
    const issuances = Array.from({ length: 56 }, (_, index) => ({
      ...issue(`legacy-${index}`, "1"),
      vesting_terms_id: schedule.id,
    }));
    expect(
      accepted(balances([...base, schedule, issuances[0]], issuedOn)).current,
    ).toHaveLength(1);
    const result = balances([...base, schedule, ...issuances], issuedOn);
    expect(result).toMatchObject({
      ok: false,
      code: "calculation_limit",
    });
  });

  it("bounds origin propagation through consolidation and reissuance", () => {
    const sources = Array.from({ length: 320 }, (_, index) => ({
      ...issue(`source-${index}`, "1"),
      vestings: [{ date: cliff, amount: "1" }],
    }));
    const results = Array.from({ length: 320 }, (_, index) =>
      issue(`result-${index}`, "1", "2024-02-11"),
    );
    const records = [
      ...base,
      ...sources,
      {
        id: "consolidate",
        object_type: "TX_STOCK_CONSOLIDATION",
        date: "2024-02-10",
        security_ids: sources.map(({ security_id }) => security_id),
        resulting_security_id: "consolidated",
      },
      issue("consolidated", "320", "2024-02-10"),
      {
        id: "reissue-many",
        object_type: "TX_STOCK_REISSUANCE",
        date: "2024-02-11",
        security_id: "consolidated",
        resulting_security_ids: results.map(({ security_id }) => security_id),
      },
      ...results,
    ];
    const [combined] = accepted(balances(records, "2024-02-10")).current;
    const { originAllocation } = combined;
    expect(originAllocation.kind).toBe("resolved");
    if (originAllocation.kind !== "resolved")
      throw new Error("Expected origins");
    expect(originAllocation.originSecurityIds).toHaveLength(320);
    expect(quantities(combined.vesting)).toEqual(["0.00", "320.00"]);
    expect(balances(records, "2024-02-11")).toMatchObject({
      ok: false,
      code: "stock_vesting_lineage_limit",
    });
  });

  it("reconciles the Lumen RSA within the T16 stock total", () => {
    const directory = new URL(
      "../test/fixtures/lumen-labs-ocf/",
      import.meta.url,
    );
    const records = accepted(
      decodeOcfPackage(
        readdirSync(directory).map((name) => ({
          name,
          bytes: readFileSync(new URL(name, directory)),
        })),
      ),
    ).objects;
    const { lumen } = golden;
    const instruments = accepted(replayInstruments(records, lumen.date));
    const result = accepted(balances(records, lumen.date));
    expect(result.originals).toHaveLength(1);
    expect(result.current).toHaveLength(1);
    const [lot] = result.current;
    expect(lot.position).toMatchObject({
      securityId: lumen.securityId,
      quantity: BigInt(lumen.quantity),
    });
    const [original] = result.originals;
    expect(original.issuance).toMatchObject({
      id: lumen.issuanceId,
      date: lumen.issuedOn,
    });
    expect(quantities(lot.vesting)).toEqual([lumen.vested, lumen.unvested]);
    expect(
      instruments.stock.positions.reduce(
        (total, position) => total + position.quantity,
        0n,
      ),
    ).toBe(BigInt(lumen.stockTotal));
  });
});
