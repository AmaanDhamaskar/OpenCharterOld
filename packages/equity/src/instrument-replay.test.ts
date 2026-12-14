import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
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
import golden from "../test/golden/instrument-replay.json";
import { replayInstruments } from "./instrument-replay.ts";

const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const fifth = "2024-03-05";
const [issuer, common, preferred] = terms.records;
const price = { amount: "0.12500", currency: "USD" };
const plan = {
  id: "plan",
  object_type: "STOCK_PLAN",
  plan_name: "Fictional plan",
  initial_shares_reserved: "9007199254741011",
};
const base = [
  issuer,
  common,
  preferred,
  ...["a", "b", "c"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: `Fictional holder ${id}` },
  })),
  { ...plan, stock_class_ids: ["common"] },
];

function issueAward(
  security_id: string,
  quantity: string,
  stockPlanId?: string,
) {
  return {
    id: `issue-${security_id}`,
    date: first,
    security_id,
    stakeholder_id: "a",
    custom_id: security_id,
    security_law_exemptions: [],
    ...(stockPlanId === undefined ? {} : { stock_plan_id: stockPlanId }),
    quantity,
    early_exercisable: false,
    termination_exercise_windows: [],
  };
}

function issueOption(
  securityId: string,
  quantity: string,
  stockPlanId: string | null = "plan",
) {
  return {
    ...issueAward(securityId, quantity, stockPlanId ?? undefined),
    object_type: "TX_PLAN_SECURITY_ISSUANCE",
    compensation_type: "OPTION_ISO",
    option_grant_type: "ISO",
    exercise_price: price,
    expiration_date: golden.option.expiry,
  };
}

function issueStock(security_id: string, date: string, quantity: string) {
  return {
    id: `issue-${security_id}`,
    object_type: "TX_STOCK_ISSUANCE",
    date,
    security_id,
    stakeholder_id: "a",
    stock_class_id: "common",
    custom_id: security_id,
    security_law_exemptions: [],
    stock_legend_ids: [],
    quantity,
    share_price: price,
  };
}

const option = issueOption("option", golden.option.quantity);
const toB = {
  ...issueOption("transfer-b", golden.transfer.recipients[0], null),
  stakeholder_id: "b",
};
const toC = {
  ...issueOption("transfer-c", golden.transfer.recipients[1]),
  stakeholder_id: "c",
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
};
const transfer = {
  id: "transfer-option",
  object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
  date: first,
  security_id: "option",
  quantity: golden.transfer.quantity,
  resulting_security_ids: ["transfer-b", "transfer-c"],
  balance_security_id: "transfer-balance",
};
const transferBalance = issueOption(
  "transfer-balance",
  golden.transfer.balance,
);
const cancellationWithoutBalance = {
  id: "cancel-option",
  object_type: "TX_PLAN_SECURITY_CANCELLATION",
  date: first,
  security_id: "transfer-balance",
  quantity: golden.cancel.quantity,
  reason_text: "Fictional partial cancellation.",
};
const cancellation = {
  ...cancellationWithoutBalance,
  balance_security_id: "cancel-balance",
};
const cancelBalance = issueOption("cancel-balance", golden.cancel.balance);
const rsu = {
  ...issueAward("rsu", golden.rsu.quantity, "plan"),
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  compensation_type: "RSU",
  expiration_date: golden.rsu.expiry,
};
const rsa = {
  ...issueStock("rsa", first, golden.rsa),
  issuance_type: "RSA",
  stock_plan_id: "plan",
  vestings: [{ date: "2025-03-01", amount: golden.rsa }],
};
const exercises = golden.exercises.map(({ date, quantity, issued }, index) => {
  const stock = issued.map((shares, part) =>
    issueStock(`exercise-${index}-stock-${part}`, date, shares),
  );
  return {
    transaction: {
      id: `exercise-${index}`,
      object_type:
        index === 0
          ? "TX_PLAN_SECURITY_EXERCISE"
          : "TX_EQUITY_COMPENSATION_EXERCISE",
      date,
      security_id: "cancel-balance",
      quantity,
      resulting_security_ids: stock.map(({ security_id }) => security_id),
    },
    stock,
  };
});
const releases = golden.releases.map(
  ({ date, settlement, quantity }, index) => {
    const stock = issueStock(`release-${index}-stock`, settlement, quantity);
    return {
      transaction: {
        id: `release-${index}`,
        object_type:
          index === 0
            ? "TX_EQUITY_COMPENSATION_RELEASE"
            : "TX_PLAN_SECURITY_RELEASE",
        date,
        security_id: "rsu",
        quantity,
        settlement_date: settlement,
        release_price: price,
        resulting_security_ids: [stock.security_id],
      },
      stock,
    };
  },
);

const awardRecords = [
  ...base,
  option,
  toB,
  toC,
  transfer,
  transferBalance,
  cancellation,
  cancelBalance,
  rsa,
  rsu,
  ...exercises.flatMap(({ transaction, stock }) => [transaction, ...stock]),
  ...releases.flatMap(({ transaction, stock }) => [transaction, stock]),
];

function accepted(input: unknown, asOf = fifth) {
  const result = replayInstruments(input, asOf);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function awardBalances(
  positions: ReturnType<typeof accepted>["awards"]["outstanding"],
) {
  return Object.fromEntries(
    positions.map(({ issuance, quantity }) => [
      issuance.security_id,
      String(quantity),
    ]),
  );
}

const lumenRecords = [
  manifest.issuer,
  ...financings.items,
  ...stakeholders.items,
  ...classes.items,
  ...legends.items,
  ...plans.items,
  ...transactions.items,
  ...valuations.items,
  ...vesting.items,
];

function replace(record: { id: string }, changes: object) {
  return awardRecords.map((item) =>
    item.id === record.id ? { ...item, ...changes } : item,
  );
}

describe("compensation and instrument replay", () => {
  it("loads and replays through Node's native TypeScript support", () => {
    const entry = new URL("./instrument-replay.ts", import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { replayInstruments } from ${JSON.stringify(entry)};
         const replay = replayInstruments(${JSON.stringify([...base, option])}, ${JSON.stringify(first)});
         if (!replay.ok || replay.value.awards.outstanding[0].quantity !== ${option.quantity}n) process.exitCode = 1;`,
      ],
      { env: {}, encoding: "utf8", timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  });

  it.each(golden.checkpoints)(
    "reconciles issued, pending, outstanding and expired holdings on $asOf",
    ({ asOf, outstanding, expired, issued, pending }) => {
      const { stock, awards } = accepted(awardRecords, asOf);
      expect(awardBalances(awards.outstanding)).toEqual(outstanding);
      expect(awardBalances(awards.expired)).toEqual(expired);
      expect(
        stock.positions.reduce((sum, position) => sum + position.quantity, 0n),
      ).toBe(BigInt(issued));
      const unsettled = awards.movements.reduce(
        (sum, movement) =>
          sum +
          (movement.kind === "release" && movement.settlement.kind === "pending"
            ? movement.quantity
            : 0n),
        0n,
      );
      expect(unsettled).toBe(BigInt(pending));
      expect(accepted([...awardRecords].reverse(), asOf).awards).toEqual(
        awards,
      );
    },
  );

  it("retains award lineage, terms, holder and settlement source identities", () => {
    const { stock, awards } = accepted(awardRecords, second);
    const { snapshot } = stock.history;
    const remaining = awards.outstanding.find(
      ({ issuance }) => issuance.security_id === "cancel-balance",
    )!;
    expect(remaining.originalIssuance).toBe(
      snapshot.securityById("option")!.issuance,
    );
    expect(remaining.issuance).toEqual(cancelBalance);
    expect(remaining).toMatchObject({
      stockPlanId: "plan",
      stockClassId: "common",
      expiresOn: third,
    });
    expect(remaining.issuance.exercise_price).toEqual(price);
    expect(
      awards.outstanding.find(
        ({ issuance }) => issuance.security_id === "transfer-b",
      )?.issuance.stakeholder_id,
    ).toBe("b");
    const exercise = awards.movements.find(({ kind }) => kind === "exercise")!;
    expect(exercise).toMatchObject({
      balance: remaining,
      quantity: 2n,
      settlement: { kind: "issued", date: second },
    });
    for (const position of stock.positions.filter(({ securityId }) =>
      securityId.startsWith("exercise-"),
    )) {
      expect(position.parent).toBe(exercise.transaction);
      if (exercise.kind !== "exercise" || exercise.settlement.kind !== "issued")
        throw new Error("Expected issued exercise");
      expect(exercise.settlement.issuances).toContain(position.issuance);
    }
    const pending = awards.movements.find(({ kind }) => kind === "release")!;
    expect(pending).toMatchObject({
      settlement: {
        kind: "pending",
        date: fifth,
        securityIds: ["release-0-stock"],
      },
    });
    expect(snapshot.securityById("release-0-stock")).toBeUndefined();
  });

  it("keeps restricted shares in stock and reconciles note principal with dated issuance and repurchase", () => {
    const beforeConversion = accepted(lumenRecords, "2025-03-14");
    const afterConversion = accepted(lumenRecords, "2025-03-15");
    const afterRepurchase = accepted(lumenRecords, "2025-05-01");
    const afterExercise = accepted(lumenRecords, "2025-09-01");
    const bridgeNote = "lumen-security-bridge-note";
    const preferred = "lumen-security-bridge-preferred";
    const note = beforeConversion.convertibles.outstanding.find(
      ({ issuance }) => issuance.security_id === bridgeNote,
    );
    expect(note?.principal.amount.format(0, "exact")).toBe("100000");
    expect(
      afterConversion.convertibles.outstanding.some(
        ({ issuance }) => issuance.security_id === bridgeNote,
      ),
    ).toBe(false);
    const conversion = afterConversion.convertibles.movements.find(
      ({ kind }) => kind === "conversion",
    )!;
    expect(conversion).toMatchObject({
      stockResults: [
        {
          securityId: preferred,
          issuanceId: "lumen-tx-issue-bridge-preferred",
        },
      ],
    });
    const convertedShares = afterConversion.stock.positions.find(
      ({ securityId }) => securityId === preferred,
    )!;
    expect(convertedShares.quantity).toBe(106000n);
    expect(convertedShares.parent).toBe(conversion.transaction);
    expect(
      afterRepurchase.stock.positions.some(
        ({ securityId }) => securityId === preferred,
      ),
    ).toBe(false);
    expect(afterRepurchase.convertibles.movements).toEqual(
      afterConversion.convertibles.movements,
    );
    expect(
      afterExercise.convertibles.outstanding.map(({ issuance, principal }) => [
        issuance.security_id,
        issuance.convertible_type,
        principal.currency,
        principal.amount.format(0, "exact"),
      ]),
    ).toEqual([
      ["lumen-security-safe-a", "SAFE", "USD", "200000"],
      ["lumen-security-safe-b", "SAFE", "USD", "800000"],
    ]);
    expect(awardBalances(afterExercise.awards.outstanding)).toEqual({
      "lumen-security-active-option": "300000",
    });
    expect(
      afterExercise.stock.positions.find(
        ({ securityId }) => securityId === "lumen-security-from-option",
      )?.quantity,
    ).toBe(25000n);
    const restricted = afterExercise.stock.positions.find(
      ({ securityId }) => securityId === "lumen-security-restricted-award",
    );
    expect(restricted).toMatchObject({
      quantity: 25000n,
      issuance: { issuance_type: "RSA", vesting_terms_id: "lumen-cliff-terms" },
    });
  });

  it("inherits plan terms when a successor omits the recorded plan", () => {
    const { awards } = accepted(awardRecords, first);
    expect(
      awards.outstanding.find(
        ({ issuance }) => issuance.security_id === "transfer-b",
      ),
    ).toMatchObject({ stockPlanId: "plan", stockClassId: "common" });
  });

  it.each([
    ["PLAN_SECURITY", "exercise", "cancellation"],
    ["EQUITY_COMPENSATION", "exercise", "cancellation"],
    ["PLAN_SECURITY", "release", "transfer"],
    ["EQUITY_COMPENSATION", "release", "transfer"],
  ] as const)(
    "replays %s %s before a same-day %s in either transaction ID order",
    (alias, retained, retired) => {
      const grant =
        retained === "exercise"
          ? issueOption("same-day-award", "10")
          : { ...rsu, quantity: "10" };
      const balance = {
        ...grant,
        id: "issue-same-day-balance",
        security_id: "same-day-balance",
        date: second,
        quantity: "3",
      };
      const recipient = {
        ...balance,
        id: "issue-same-day-recipient",
        security_id: "same-day-recipient",
        stakeholder_id: "b",
        quantity: "4",
      };
      const stock = issueStock("same-day-stock", second, "3");

      for (const [retainedId, retiredId] of [
        ["a-op", "z-op"],
        ["z-op", "a-op"],
      ]) {
        const retaining = {
          id: retainedId,
          object_type: `TX_${alias}_${retained.toUpperCase()}`,
          date: second,
          security_id: grant.security_id,
          quantity: "3",
          resulting_security_ids: [stock.security_id],
          ...(retained === "release"
            ? { settlement_date: second, release_price: price }
            : {}),
        };
        const retiring = {
          id: retiredId,
          object_type: `TX_${alias}_${retired.toUpperCase()}`,
          date: second,
          security_id: grant.security_id,
          quantity: "4",
          balance_security_id: balance.security_id,
          ...(retired === "transfer"
            ? { resulting_security_ids: [recipient.security_id] }
            : { reason_text: "Fictional same-day cancellation." }),
        };
        const input = [
          ...base,
          grant,
          retaining,
          stock,
          balance,
          ...(retired === "transfer" ? [recipient] : []),
        ];
        const { awards, stock: settled } = accepted(
          [...input, retiring],
          second,
        );
        expect(awards.movements.map(({ kind }) => kind)).toEqual([
          retained,
          retired,
        ]);
        expect(awards.movements[0].balance).toMatchObject({
          issuance: { security_id: grant.security_id },
          quantity: 7n,
        });
        expect(awardBalances(awards.outstanding)).toEqual({
          [balance.security_id]: "3",
          ...(retired === "transfer" ? { [recipient.security_id]: "4" } : {}),
        });
        expect(settled.positions).toMatchObject([{ quantity: 3n }]);
        expect(
          replayInstruments([...input, { ...retiring, quantity: "8" }], second),
        ).toMatchObject({
          ok: false,
          code: "award_overspend",
          sourceId: retiredId,
        });
      }
    },
  );

  it.each([
    [
      "current",
      { stock_class_ids: ["common"] },
      "TX_EQUITY_COMPENSATION_TRANSFER",
      "TX_PLAN_SECURITY_CANCELLATION",
    ],
    [
      "legacy",
      { stock_class_id: "common" },
      "TX_PLAN_SECURITY_TRANSFER",
      "TX_EQUITY_COMPENSATION_CANCELLATION",
    ],
  ] as const)(
    "reconciles successors with both class representations under a %s plan",
    (_format, classFields, transferType, cancellationType) => {
      const source = { ...option, stock_class_id: "common" };
      const remainder = issueOption(
        transferBalance.security_id,
        transferBalance.quantity,
        null,
      );
      const successor = {
        ...issueOption(cancelBalance.security_id, cancelBalance.quantity, null),
        stock_class_id: "common",
      };
      const replacements = new Map<string, object>([
        [plan.id, { ...plan, ...classFields }],
        [option.id, source],
        [transfer.id, { ...transfer, object_type: transferType }],
        [transferBalance.id, remainder],
        [cancellation.id, { ...cancellation, object_type: cancellationType }],
        [cancelBalance.id, successor],
      ]);
      const input = awardRecords.map(
        (record) => replacements.get(record.id) ?? record,
      );
      expect(accepted(input, "2024-02-29").awards.movements).toEqual([]);
      const { awards } = accepted(input, first);
      expect(awardBalances(awards.outstanding)).toEqual(
        golden.checkpoints[0].outstanding,
      );
      expect(awards.movements).toMatchObject([
        {
          kind: "transfer",
          source: { issuance: source },
          quantity: 4n,
          balance: { quantity: 9007199254740999n },
          recipients: [
            { issuance: toB, quantity: 2n },
            { issuance: toC, quantity: 2n },
          ],
        },
        {
          kind: "cancellation",
          quantity: 1n,
          balance: { quantity: 9007199254740998n },
        },
      ]);
      expect(awards.movements[0].balance?.issuance).toEqual(remainder);
      expect(awards.movements[1].source.issuance).toEqual(remainder);
      expect(awards.outstanding).toContainEqual(
        expect.objectContaining({
          issuance: successor,
          originalIssuance: source,
          stockPlanId: "plan",
          stockClassId: "common",
        }),
      );
      expect(accepted([...input].reverse(), first).awards).toEqual(awards);
      expect(awardBalances(accepted(input, second).awards.outstanding)).toEqual(
        golden.checkpoints[1].outstanding,
      );
    },
  );

  it.each([
    ["current", { stock_class_ids: ["common"] }],
    ["legacy", { stock_class_id: "common" }],
  ] as const)(
    "requires class approval by issuance for a %s sole-class plan",
    (_format, classFields) => {
      const records = base.map((record) => {
        if (record.id === common.id)
          return { ...record, board_approval_date: third };
        if (record.id === plan.id) return { ...plan, ...classFields };
        return record;
      });
      const earlyGrant = { ...issueOption("dated-class", "10"), date: second };
      for (const cutoff of [second, third]) {
        expect(
          replayInstruments([...records, earlyGrant], cutoff),
        ).toMatchObject({
          ok: false,
          code: "invalid_date_order",
          sourceId: earlyGrant.id,
        });
      }
      const approvedGrant = { ...earlyGrant, date: third };
      expect(
        accepted([...records, approvedGrant], third).awards.outstanding,
      ).toMatchObject([
        { issuance: approvedGrant, stockClassId: "common", quantity: 10n },
      ]);
    },
  );

  it.each([
    ["OPTION_ISO", "ISO"],
    ["OPTION_NSO", "NSO"],
  ] as const)(
    "compares the effective %s subtype and preserves both recorded forms",
    (compensation_type, option_grant_type) => {
      const current = { compensation_type };
      const redundant = { compensation_type, option_grant_type };
      const legacy = { compensation_type: "OPTION", option_grant_type };

      for (const [sourceTerms, balanceTerms] of [
        [redundant, current],
        [current, redundant],
        [legacy, current],
        [current, legacy],
      ]) {
        const source = {
          ...issueAward("subtype-grant", "10", "plan"),
          object_type: "TX_PLAN_SECURITY_ISSUANCE",
          expiration_date: third,
          exercise_price: price,
          ...sourceTerms,
        };
        const balance = {
          ...issueAward("subtype-balance", "6", "plan"),
          object_type: source.object_type,
          expiration_date: third,
          exercise_price: price,
          ...balanceTerms,
        };
        const cancel = {
          ...cancellation,
          security_id: source.security_id,
          balance_security_id: balance.security_id,
          quantity: "4",
        };
        const { awards } = accepted([...base, source, cancel, balance], first);
        expect(awards.outstanding).toHaveLength(1);
        expect(awards.outstanding[0].originalIssuance).toEqual(source);
        expect(awards.outstanding[0].issuance).toEqual(balance);
        expect(awards.outstanding[0].quantity).toBe(6n);
      }
    },
  );

  it("rejects a successor that selects a class the original terms leave unresolved", () => {
    const input = base.map((record) =>
      record.id === "plan"
        ? { ...record, stock_class_ids: ["common", "preferred"] }
        : record,
    );
    expect(
      replayInstruments(
        [
          ...input,
          transferBalance,
          cancellation,
          { ...cancelBalance, stock_class_id: "preferred" },
        ],
        first,
      ),
    ).toMatchObject({
      ok: false,
      code: "inconsistent_edge",
    });
  });

  it("compares monetary terms exactly and retains their recorded decimal strings", () => {
    const alternative = { amount: "+00.1250", currency: "USD" };
    const source = { ...transferBalance, base_price: price };
    const balance = {
      ...cancelBalance,
      exercise_price: alternative,
      base_price: alternative,
    };
    expect(
      accepted([...base, source, cancellation, balance], first).awards
        .outstanding,
    ).toMatchObject([{ issuance: balance, originalIssuance: source }]);
  });

  it("treats both acceptance aliases as quantity neutral with no within-day time assumption", () => {
    const acceptedInput = [
      ...awardRecords,
      {
        id: "zz-accept-legacy",
        object_type: "TX_PLAN_SECURITY_ACCEPTANCE",
        date: first,
        security_id: "option",
      },
      {
        id: "accept-current",
        object_type: "TX_EQUITY_COMPENSATION_ACCEPTANCE",
        date: first,
        security_id: "rsu",
      },
    ];
    expect(accepted(acceptedInput).awards).toEqual(
      accepted(awardRecords).awards,
    );
    const lateAcceptance = {
      id: "late-acceptance",
      object_type: "TX_PLAN_SECURITY_ACCEPTANCE",
      date: second,
      security_id: "option",
    };
    expect(
      replayInstruments([...awardRecords, lateAcceptance], fifth),
    ).toMatchObject({
      ok: false,
      code: "inactive_award",
      sourceId: lateAcceptance.id,
    });
  });

  it.each([
    [option, { quantity: "1.1" }, "invalid_award_quantity", option.id],
    [option, { quantity: "9".repeat(129) }, "numeric_limit", option.id],
    [
      option,
      { expiration_date: "2024-02-29" },
      "invalid_award_expiration",
      option.id,
    ],
    [
      option,
      { exercise_price: { ...price, amount: "-1" } },
      "invalid_exercise_price",
      option.id,
    ],
    [
      option,
      { compensation_type: "SSAR", base_price: price },
      "unsupported_award_type",
      option.id,
    ],
    [option, { option_grant_type: "NSO" }, "unsupported_award_type", option.id],
    [
      option,
      { vestings: [{ date: third, amount: option.quantity }] },
      "unsupported_award_allocation",
      transfer.id,
    ],
    [transfer, { quantity: "0" }, "invalid_award_quantity", transfer.id],
    [
      transfer,
      { quantity: "9007199254741004" },
      "award_overspend",
      transfer.id,
    ],
    [
      transferBalance,
      { quantity: "9007199254740998" },
      "award_balance_mismatch",
      transfer.id,
    ],
    [toC, { quantity: "3" }, "award_result_mismatch", transfer.id],
    [toC, { option_grant_type: "NSO" }, "award_terms_mismatch", transfer.id],
    [
      toC,
      { compensation_type: "OPTION_NSO", option_grant_type: "NSO" },
      "award_terms_mismatch",
      transfer.id,
    ],
    [
      toC,
      { exercise_price: { ...price, amount: "0.25" } },
      "award_terms_mismatch",
      transfer.id,
    ],
    [
      toC,
      { exercise_price: { ...price, currency: "EUR" } },
      "award_terms_mismatch",
      transfer.id,
    ],
    [
      cancelBalance,
      { expiration_date: null },
      "award_terms_mismatch",
      cancellation.id,
    ],
    [
      exercises[0].stock[0],
      { quantity: "2" },
      "award_result_mismatch",
      exercises[0].transaction.id,
    ],
    [
      exercises[0].transaction,
      { security_id: "rsu" },
      "unsupported_award_operation",
      exercises[0].transaction.id,
    ],
    [
      releases[0].transaction,
      { security_id: "cancel-balance" },
      "unsupported_award_operation",
      releases[0].transaction.id,
    ],
  ] as const)(
    "rejects invalid history involving %j with %j",
    (record, changes, code, sourceId) => {
      expect(replayInstruments(replace(record, changes), fifth)).toMatchObject({
        ok: false,
        code,
        sourceId,
      });
    },
  );

  it("rejects a missing cancellation balance and operations on retired sources", () => {
    const input = awardRecords.map((record) =>
      record.id === cancellation.id ? cancellationWithoutBalance : record,
    );
    expect(replayInstruments(input, fifth)).toMatchObject({
      ok: false,
      code: "award_balance_mismatch",
      sourceId: cancellation.id,
    });
    const reused = {
      id: "reuse",
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      date: second,
      security_id: "option",
      quantity: "1",
      reason_text: "Fictional cancellation.",
    };
    expect(replayInstruments([...awardRecords, reused], fifth)).toMatchObject({
      ok: false,
      code: "inactive_award",
      sourceId: reused.id,
    });
  });

  it("keeps expiry inclusive but rejects a later exercise and permits recorded cancellation", () => {
    const operation = {
      id: "late-exercise",
      object_type: "TX_PLAN_SECURITY_EXERCISE",
      date: fifth,
      security_id: "transfer-b",
      quantity: "1",
      resulting_security_ids: ["late-shares"],
    };
    const late = {
      ...issueStock("late-shares", fifth, "1"),
      stakeholder_id: "b",
    };
    expect(
      replayInstruments([...awardRecords, operation, late], third).ok,
    ).toBe(true);
    expect(
      replayInstruments([...awardRecords, operation, late], fifth),
    ).toMatchObject({
      ok: false,
      code: "expired_award",
      sourceId: operation.id,
    });
    const cancelExpired = {
      id: "cleanup",
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      date: fifth,
      security_id: "transfer-b",
      quantity: "2",
      reason_text: "Fictional expiration cleanup.",
    };
    expect(
      awardBalances(accepted([...awardRecords, cancelExpired]).awards.expired),
    ).not.toHaveProperty("transfer-b");
  });

  it("validates settlement quantity on its issue date and preserves earlier pending evidence", () => {
    const invalid = replace(releases[0].stock, { quantity: "4" });
    expect(accepted(invalid, third).awards.movements).toContainEqual(
      expect.objectContaining({
        kind: "release",
        quantity: 3n,
        settlement: {
          kind: "pending",
          date: fifth,
          securityIds: ["release-0-stock"],
        },
      }),
    );
    expect(replayInstruments(invalid, fifth)).toMatchObject({
      ok: false,
      code: "award_result_mismatch",
      sourceId: releases[0].transaction.id,
    });
  });

  it("rejects a stock issuance outside the single class in the award plan", () => {
    const input = replace(exercises[0].stock[0], {
      stock_class_id: "preferred",
    });
    expect(replayInstruments(input, fifth)).toMatchObject({
      ok: false,
      code: "inconsistent_edge",
    });
  });

  it("keeps class unresolved for a plan-less grant and denies settlement without an explicit class", () => {
    const grant = {
      ...issueOption("unknown-class", "1", null),
      expiration_date: null,
    };
    expect(
      accepted([...base, grant]).awards.outstanding[0].stockClassId,
    ).toBeUndefined();
    const exercise = {
      ...exercises[0].transaction,
      security_id: grant.security_id,
      quantity: "1",
      resulting_security_ids: ["unknown-stock"],
    };
    const stock = issueStock("unknown-stock", second, "1");
    expect(
      replayInstruments([...base, grant, exercise, stock], fifth),
    ).toMatchObject({
      ok: false,
      code: "unavailable_award_class",
      sourceId: exercise.id,
    });
    expect(
      accepted([
        ...base,
        { ...grant, stock_class_id: "common" },
        exercise,
        stock,
      ]).awards.outstanding,
    ).toEqual([]);
  });
});
