import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildOcfIndex } from "./reference-index.ts";

const day = "2024-03-01";
const later = "2024-03-02";
const money = { amount: "+1.2300", currency: "USD" };
const issuer = {
  object_type: "ISSUER",
  id: "issuer",
  legal_name: "Fictional Test Issuer",
  country_of_formation: "US",
  formation_date: "2024-02-29",
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "holder",
  name: { legal_name: "Fictional Test Holder" },
  stakeholder_type: "INDIVIDUAL",
  issuer_assigned_id: "tenant-directory-example",
};
const buyer = { ...holder, id: "__proto__" };
const stockClass = {
  object_type: "STOCK_CLASS",
  id: "common",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "CS-",
  initial_shares_authorized: "100",
  votes_per_share: "1",
  seniority: "1",
};
const plan = {
  object_type: "STOCK_PLAN",
  id: "plan",
  plan_name: "Fictional Plan",
  stock_class_ids: [stockClass.id],
  initial_shares_reserved: "20",
};
const otherPlan = {
  ...plan,
  id: "other-plan",
  plan_name: "Fictional Other Plan",
};
const valuation = {
  object_type: "VALUATION",
  id: "409a",
  valuation_type: "409A",
  stock_class_id: stockClass.id,
  price_per_share: money,
  effective_date: later,
};
const base = [issuer, holder, buyer, stockClass, plan];

function stock(
  id: string,
  security_id: string,
  stakeholder_id = holder.id,
  date = day,
) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id,
    date,
    security_id,
    custom_id: "certificate",
    stock_class_id: stockClass.id,
    stakeholder_id,
    quantity: "9007199254740993.0000000001",
    share_price: money,
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}
const original = stock("z-original", "original");
const transferred = stock("a-result", "result", buyer.id);
const balance = stock("b-balance", "balance");
const transfer = {
  object_type: "TX_STOCK_TRANSFER",
  id: "c-transfer",
  date: day,
  security_id: original.security_id,
  resulting_security_ids: [transferred.security_id],
  balance_security_id: balance.security_id,
  quantity: "1",
};
const cancel = {
  object_type: "TX_STOCK_CANCELLATION",
  id: "a-cancel",
  date: day,
  security_id: balance.security_id,
  quantity: "1",
  reason_text: "Synthetic cancellation",
};
const financing = {
  object_type: "FINANCING",
  id: "financing",
  date: later,
  name: "Fictional financing",
  issuance_ids: [original.id],
};
const document = {
  object_type: "DOCUMENT",
  id: "document",
  uri: "https://example.invalid/evidence.pdf",
  md5: "abcdef0123456789abcdef0123456789",
  related_objects: [
    { object_type: "VALUATION", object_id: valuation.id },
    { object_type: "FINANCING", object_id: financing.id },
    { object_type: "TX_STOCK_ISSUANCE", object_id: original.id },
  ],
};
const terms = {
  object_type: "VESTING_TERMS",
  id: "terms",
  name: "Fictional terms",
  description: "Synthetic vesting graph",
  allocation_type: "FRACTIONAL",
  vesting_conditions: [
    {
      id: "start",
      quantity: "1",
      trigger: { type: "VESTING_START_DATE" },
      next_condition_ids: ["event"],
    },
    {
      id: "event",
      quantity: "1",
      trigger: { type: "VESTING_EVENT" },
      next_condition_ids: [],
    },
  ],
};
const planlessAward = {
  object_type: "TX_PLAN_SECURITY_ISSUANCE",
  date: day,
  id: "z-grant",
  security_id: "grant",
  custom_id: "grant-label",
  stakeholder_id: holder.id,
  stock_class_id: stockClass.id,
  vesting_terms_id: terms.id,
  compensation_type: "RSU",
  expiration_date: "2034-03-01",
  quantity: "12.00",
  security_law_exemptions: [],
  termination_exercise_windows: [],
};
const grant = { ...planlessAward, stock_plan_id: plan.id };
const start = {
  object_type: "TX_VESTING_START",
  id: "z-start",
  date: day,
  security_id: grant.security_id,
  vesting_condition_id: "start",
};
const event = {
  ...start,
  object_type: "TX_VESTING_EVENT",
  id: "a-event",
  vesting_condition_id: "event",
};
const acceleration = {
  object_type: "TX_VESTING_ACCELERATION",
  id: "0-accelerate",
  date: day,
  security_id: grant.security_id,
  quantity: "1",
  reason_text: "Synthetic acceleration",
};
const adjustment = {
  object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
  id: "z-plan-adjustment",
  date: day,
  stock_plan_id: plan.id,
  shares_reserved: "30",
};
const release = {
  object_type: "TX_PLAN_SECURITY_RELEASE",
  id: "release",
  security_id: grant.security_id,
  date: day,
  settlement_date: later,
  release_price: money,
  quantity: "12",
  resulting_security_ids: ["settled"],
};
const convertible = {
  object_type: "TX_CONVERTIBLE_ISSUANCE",
  id: "convertible-issue",
  security_id: "convertible",
  date: day,
  stakeholder_id: holder.id,
  custom_id: "note",
  security_law_exemptions: [],
  convertible_type: "NOTE",
  investment_amount: money,
  seniority: 1,
  conversion_triggers: [
    {
      type: "ELECTIVE_AT_WILL",
      trigger_id: "exercise-right",
      conversion_right: {
        type: "CONVERTIBLE_CONVERSION_RIGHT",
        converts_to_stock_class_id: stockClass.id,
        conversion_mechanism: {
          type: "FIXED_AMOUNT_CONVERSION",
          converts_to_quantity: "1",
        },
      },
    },
  ],
};
const convert = {
  object_type: "TX_CONVERTIBLE_CONVERSION",
  id: "convert",
  date: later,
  security_id: convertible.security_id,
  trigger_id: "exercise-right",
  reason_text: "Synthetic note conversion",
  resulting_security_ids: ["converted"],
};
const converted = stock("converted-issue", "converted", holder.id, later);

function safe(security_id: string, includeOther = false) {
  return {
    ...convertible,
    id: `${security_id}-issue`,
    security_id,
    convertible_type: "SAFE",
    investment_amount: { amount: "10", currency: "USD" },
    conversion_triggers: [
      {
        ...convertible.conversion_triggers[0],
        conversion_right: {
          ...convertible.conversion_triggers[0]!.conversion_right,
          conversion_mechanism: {
            type: "SAFE_CONVERSION",
            conversion_valuation_cap: { amount: "100", currency: "USD" },
            conversion_mfn: false,
            conversion_timing: "POST_MONEY",
            capitalization_definition_rules: {
              include_outstanding_shares: true,
              include_outstanding_options: false,
              include_outstanding_unissued_options: false,
              include_this_security: true,
              include_other_converting_securities: includeOther,
              include_option_pool_topup_for_promised_options: false,
              include_additional_option_pool_topup: false,
              include_new_money: false,
            },
          },
        },
      },
    ],
  };
}

function capitalization(...include_security_ids: string[]) {
  return {
    include_stock_class_ids: [],
    include_stock_plans_ids: [],
    include_security_ids,
    exclude_security_ids: [],
  };
}

function snapshot(input: unknown, cutoff = day) {
  const result = buildOcfIndex(input, cutoff);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

describe("OCF reference and replay index", () => {
  it("loads the internal entry through Node's native TypeScript support", () => {
    const entry = new URL("./reference-index.ts", import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { buildOcfIndex } from ${JSON.stringify(entry)};
         if (buildOcfIndex([], ${JSON.stringify(day)}).code !== "issuer_count") {
           process.exitCode = 1;
         }`,
      ],
      { env: {}, encoding: "utf8", timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  });

  it("replays a golden mixed ledger in the same order under input permutations", () => {
    const future = stock("0-future", "future", holder.id, later);
    const input = [
      ...base,
      valuation,
      financing,
      terms,
      acceleration,
      transferred,
      original,
      cancel,
      event,
      transfer,
      grant,
      start,
      balance,
      adjustment,
      future,
      document,
    ];
    // Plan capacity changes first. The grant unlocks its start, event and
    // acceleration. The transfer unlocks the two resulting stock issuances.
    const expected = [
      adjustment.id,
      grant.id,
      start.id,
      event.id,
      acceleration.id,
      original.id,
      transfer.id,
      transferred.id,
      balance.id,
      cancel.id,
    ];
    for (const rows of [
      input,
      [...input].reverse(),
      [...input.slice(8), ...input.slice(0, 8)],
    ]) {
      const historical = snapshot(rows);
      expect(historical.transactions.map(({ id }) => id)).toEqual(expected);
      expect(historical.securityById(future.security_id)).toBeUndefined();
      expect(historical.objectById(future.id)).toBeUndefined();
      expect(historical.objectById(valuation.id)).toBeUndefined();
      expect(historical.objectById(financing.id)).toBeUndefined();
      expect(historical.objectById(buyer.id)).toEqual(buyer);
      expect(historical.resultParentBySecurityId(balance.security_id)).toEqual(
        transfer,
      );

      const current = snapshot(rows, later);
      expect(current.transactions.map(({ id }) => id)).toEqual([
        ...expected,
        future.id,
      ]);
      expect(current.objectById(valuation.id)).toEqual(valuation);
      expect(current.objectById(financing.id)).toEqual(financing);
      expect(current.objectById(document.id)).toEqual(document);
    }
  });

  it("preserves exact strings, tags and nested data in an immutable copy", () => {
    const input = structuredClone([...base, terms, grant, original]);
    const checked = snapshot(input);
    expect(input).toEqual([...base, terms, grant, original]);
    expect(checked.objectById(grant.id)?.object_type).toBe(
      "TX_PLAN_SECURITY_ISSUANCE",
    );
    expect(checked.securityById(original.security_id)?.issuance).toEqual(
      original,
    );
    expect(checked.objectById(original.id)).toBe(
      checked.securityById(original.security_id)?.issuance,
    );
    expect(checked.securityById(original.id)).toBeUndefined();
    expect(checked.objectById(original.security_id)).toBeUndefined();
    expect(Object.isFrozen(checked.objectById(original.id)?.share_price)).toBe(
      true,
    );
    expect(Object.isFrozen(checked.records)).toBe(true);
    expect(Object.isFrozen(checked.transactions)).toBe(true);
    const mutable = input.find((record) => record.id === original.id)!;
    mutable.id = "edited";
    expect(checked.objectById(original.id)?.quantity).toBe(original.quantity);
    expect(checked.objectById("edited")).toBeUndefined();
  });

  it("exposes release results only from the stated settlement date", () => {
    const settled = stock("settled-issue", "settled", holder.id, later);
    const input = [...base, terms, grant, release, settled];
    const historical = snapshot(input);
    expect(historical.transactions.map(({ id }) => id)).toEqual([
      grant.id,
      release.id,
    ]);
    expect(historical.securityById(settled.security_id)).toBeUndefined();
    expect(
      historical.resultParentBySecurityId(settled.security_id),
    ).toBeUndefined();
    const current = snapshot(input, later);
    expect(current.transactions.map(({ id }) => id)).toEqual([
      grant.id,
      release.id,
      settled.id,
    ]);
    expect(current.resultParentBySecurityId(settled.security_id)).toEqual(
      release,
    );
  });

  it("orders a note conversion and its stock result, with the trigger scoped to the note", () => {
    const input = [...base, converted, convert, convertible];
    expect(snapshot(input, later).transactions.map(({ id }) => id)).toEqual([
      convertible.id,
      convert.id,
      converted.id,
    ]);
    expect(snapshot(input).transactions.map(({ id }) => id)).toEqual([
      convertible.id,
    ]);
    expect(
      buildOcfIndex(
        [
          ...base,
          converted,
          convertible,
          { ...convert, trigger_id: "another-trigger" },
        ],
        later,
      ),
    ).toMatchObject({ code: "missing_reference" });
    expect(
      buildOcfIndex(
        [
          ...base,
          {
            ...convertible,
            conversion_triggers: [
              ...convertible.conversion_triggers,
              ...convertible.conversion_triggers,
            ],
          },
        ],
        later,
      ),
    ).toMatchObject({ code: "duplicate_edge" });
  });

  it("orders explicitly included capitalization securities before a same-day conversion", () => {
    const included = stock("z-included", "included", holder.id, later);
    const excluded = stock("zz-excluded", "excluded", holder.id, later);
    const conversion = {
      ...convert,
      capitalization_definition: {
        ...capitalization(included.security_id),
        exclude_security_ids: [excluded.security_id],
      },
    };
    const input = [...base, conversion, excluded, convertible, converted];
    const records = [...input, included];
    const expected = [
      convertible.id,
      included.id,
      conversion.id,
      converted.id,
      excluded.id,
    ];
    expect(snapshot(records, later).transactions.map(({ id }) => id)).toEqual(
      expected,
    );
    expect(
      snapshot([...records].reverse(), later).transactions.map(({ id }) => id),
    ).toEqual(expected);
    expect(snapshot(records).transactions.map(({ id }) => id)).toEqual([
      convertible.id,
    ]);
    expect(
      buildOcfIndex([...input, { ...included, date: "2024-03-03" }], day),
    ).toMatchObject({ code: "invalid_date_order" });
  });

  it("accepts its own result in a post-money SAFE's recorded capitalization", () => {
    const instrument = safe("safe");
    // $10 at a $100 post-money cap buys 10% of the 100 shares after conversion.
    const existing = {
      ...stock("z-existing", "existing", holder.id, later),
      quantity: "90",
    };
    const shares = { ...converted, quantity: "10" };
    const conversion = {
      ...convert,
      security_id: instrument.security_id,
      reason_text: "Synthetic post-money SAFE conversion",
      capitalization_definition: capitalization(
        existing.security_id,
        shares.security_id,
      ),
    };
    const input = [...base, shares, conversion, instrument, existing];
    const expected = [instrument.id, existing.id, conversion.id, shares.id];
    const current = snapshot(input, later);
    expect(current.transactions.map(({ id }) => id)).toEqual(expected);
    expect(
      snapshot([...input].reverse(), later).transactions.map(({ id }) => id),
    ).toEqual(expected);
    expect(current.resultParentBySecurityId(shares.security_id)).toEqual(
      conversion,
    );
    expect(snapshot(input).securityById(shares.security_id)).toBeUndefined();
  });

  it("accepts a future-round SAFE result when its selected right also names a known class", () => {
    const instrument = safe("mixed-safe");
    const fixedTrigger = instrument.conversion_triggers[0]!;
    const mixedTrigger = {
      ...fixedTrigger,
      trigger_id: "mixed-right",
      conversion_right: {
        ...fixedTrigger.conversion_right,
        converts_to_future_round: true,
      },
    };
    const roundClass = {
      ...stockClass,
      id: "round-preferred",
      class_type: "PREFERRED",
      board_approval_date: later,
    };
    const existing = { ...original, quantity: "90" };
    const shares = {
      ...converted,
      stock_class_id: roundClass.id,
      quantity: "10",
    };
    const conversion = {
      ...convert,
      security_id: instrument.security_id,
      trigger_id: mixedTrigger.trigger_id,
      capitalization_definition: capitalization(
        existing.security_id,
        shares.security_id,
      ),
    };
    const records = [...base, roundClass, existing, shares];
    const issuance = {
      ...instrument,
      conversion_triggers: [fixedTrigger, mixedTrigger],
    };
    expect(
      snapshot(
        [...records, issuance, conversion],
        later,
      ).resultParentBySecurityId(shares.security_id),
    ).toEqual(conversion);

    const fixedConversion = {
      ...conversion,
      trigger_id: fixedTrigger.trigger_id,
    };
    const selectedFixed = {
      ...fixedTrigger,
      conversion_right: {
        ...fixedTrigger.conversion_right,
        converts_to_future_round: false,
      },
    };
    for (const trigger of [fixedTrigger, selectedFixed]) {
      expect(
        buildOcfIndex(
          [
            ...records,
            { ...issuance, conversion_triggers: [trigger, mixedTrigger] },
            fixedConversion,
          ],
          later,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
    }
  });

  it("accepts recorded output shares from simultaneous SAFE conversions", () => {
    const first = { ...safe("first-safe", true), date: later };
    const second = { ...safe("second-safe", true), date: later };
    const firstShares = { ...converted, id: "y-first-shares", quantity: "10" };
    const secondShares = {
      ...firstShares,
      id: "z-second-shares",
      security_id: "second-shares",
    };
    // After both $10 conversions, each output is 10 of 100 shares.
    const existing = {
      ...stock("zz-existing", "existing", holder.id, later),
      quantity: "80",
    };
    const sharedBasis = capitalization(
      existing.security_id,
      firstShares.security_id,
      secondShares.security_id,
    );
    const firstConversion = {
      ...convert,
      id: "a-convert-first",
      security_id: first.security_id,
      capitalization_definition: sharedBasis,
    };
    const secondConversion = {
      ...firstConversion,
      id: "b-convert-second",
      security_id: second.security_id,
      resulting_security_ids: [secondShares.security_id],
    };
    const records = [
      ...base,
      firstShares,
      secondShares,
      first,
      second,
      existing,
    ];
    const input = [...records, firstConversion, secondConversion];
    const expected = [
      first.id,
      second.id,
      existing.id,
      firstConversion.id,
      secondConversion.id,
      firstShares.id,
      secondShares.id,
    ];
    expect(snapshot(input, later).transactions.map(({ id }) => id)).toEqual(
      expected,
    );
    expect(
      snapshot([...input].reverse(), later).transactions.map(({ id }) => id),
    ).toEqual(expected);
    expect(
      snapshot(
        [
          ...base,
          firstShares,
          secondShares,
          { ...safe(first.security_id), date: later },
          second,
          existing,
          firstConversion,
          secondConversion,
        ],
        later,
      ).transactions.map(({ id }) => id),
    ).toEqual([
      first.id,
      second.id,
      existing.id,
      secondConversion.id,
      secondShares.id,
      firstConversion.id,
      firstShares.id,
    ]);
  });

  it("rejects a conversion ancestry cycle even with its output in the capitalization", () => {
    const first = { ...safe("first-safe", true), date: later };
    const second = { ...safe("second-safe", true), date: later };
    const secondShares = stock(
      "second-issue",
      "second-shares",
      holder.id,
      later,
    );
    const firstConversion = {
      ...convert,
      security_id: first.security_id,
      balance_security_id: second.security_id,
      capitalization_definition: capitalization(
        converted.security_id,
        secondShares.security_id,
      ),
    };
    const secondConversion = {
      ...firstConversion,
      id: "second-convert",
      security_id: second.security_id,
      balance_security_id: first.security_id,
      resulting_security_ids: [secondShares.security_id],
    };
    expect(
      buildOcfIndex(
        [
          ...base,
          first,
          second,
          converted,
          secondShares,
          firstConversion,
          secondConversion,
        ],
        later,
      ),
    ).toMatchObject({ code: "cyclic_relationship" });
  });

  it("checks stock conversion results against the source class's fixed rights", () => {
    const right = {
      type: "STOCK_CLASS_CONVERSION_RIGHT",
      converts_to_stock_class_id: stockClass.id,
      converts_to_future_round: false,
      conversion_mechanism: {
        type: "RATIO_CONVERSION",
        ratio: { numerator: "1", denominator: "1" },
        rounding_type: "FLOOR",
        conversion_price: money,
      },
    };
    const preferred = {
      ...stockClass,
      id: "preferred",
      class_type: "PREFERRED",
      conversion_rights: [right],
    };
    const otherClass = { ...stockClass, id: "other-class" };
    const preferredStock = { ...original, stock_class_id: preferred.id };
    const remainder = { ...balance, stock_class_id: preferred.id };
    const result = stock("converted-stock", "converted-stock-security");
    const otherResult = { ...result, stock_class_id: otherClass.id };
    const conversion = {
      object_type: "TX_STOCK_CONVERSION",
      id: "stock-conversion",
      date: day,
      security_id: preferredStock.security_id,
      balance_security_id: remainder.security_id,
      resulting_security_ids: [result.security_id],
      quantity_converted: "1",
    };
    const input = [...base, otherClass, preferredStock, remainder, conversion];
    expect(
      snapshot([...input, preferred, result]).transactions.map(({ id }) => id),
    ).toEqual([preferredStock.id, conversion.id, remainder.id, result.id]);
    expect(
      buildOcfIndex([...input, preferred, otherResult], day),
    ).toMatchObject({ code: "inconsistent_edge" });
    for (const rights of [
      [right, { ...right, converts_to_stock_class_id: otherClass.id }],
      [right, { ...right, converts_to_future_round: true }],
      [],
    ]) {
      expect(
        snapshot([
          ...input,
          { ...preferred, conversion_rights: rights },
          otherResult,
        ]).resultParentBySecurityId(otherResult.security_id),
      ).toEqual(conversion);
    }
  });

  it("requires a typed same-class split before reissuance", () => {
    const split = {
      object_type: "TX_STOCK_CLASS_SPLIT",
      id: "split",
      date: day,
      stock_class_id: stockClass.id,
      split_ratio: { numerator: "2", denominator: "1" },
    };
    const reissue = {
      object_type: "TX_STOCK_REISSUANCE",
      id: "reissue",
      date: day,
      security_id: original.security_id,
      resulting_security_ids: [balance.security_id],
      split_transaction_id: split.id,
    };
    expect(
      snapshot([...base, balance, reissue, original, split]).transactions.map(
        ({ id }) => id,
      ),
    ).toEqual([split.id, original.id, reissue.id, balance.id]);
    expect(
      buildOcfIndex(
        [...base, balance, reissue, original, { ...split, date: later }],
        day,
      ),
    ).toMatchObject({ code: "invalid_date_order" });
    expect(
      buildOcfIndex(
        [
          ...base,
          balance,
          { ...reissue, split_transaction_id: original.id },
          original,
        ],
        day,
      ),
    ).toMatchObject({ code: "wrong_reference_type" });
    const otherClass = { ...stockClass, id: "other-class" };
    expect(
      buildOcfIndex(
        [
          ...base,
          otherClass,
          balance,
          reissue,
          original,
          { ...split, stock_class_id: otherClass.id },
        ],
        day,
      ),
    ).toMatchObject({ code: "inconsistent_edge" });
  });

  it("applies same-day cancellation before a ready return-to-pool", () => {
    const returnToPool = {
      ...cancel,
      object_type: "TX_STOCK_PLAN_RETURN_TO_POOL",
      id: "0-return-to-pool",
      security_id: original.security_id,
      stock_plan_id: plan.id,
    };
    const input = [
      ...base,
      returnToPool,
      { ...cancel, security_id: original.security_id },
      original,
    ];
    expect(snapshot(input).transactions.map(({ id }) => id)).toEqual([
      original.id,
      cancel.id,
      returnToPool.id,
    ]);
  });

  it("orders a plan-backed award cancellation before its same-day return to a different pool", () => {
    const cancellation = {
      ...cancel,
      object_type: "TX_PLAN_SECURITY_CANCELLATION",
      security_id: grant.security_id,
    };
    const returnToPool = {
      ...cancel,
      object_type: "TX_STOCK_PLAN_RETURN_TO_POOL",
      id: "0-return-award",
      security_id: grant.security_id,
      stock_plan_id: otherPlan.id,
    };
    const records = [...base, terms, otherPlan, returnToPool, cancellation];
    expect(
      snapshot([...records, grant]).transactions.map(({ id }) => id),
    ).toEqual([grant.id, cancellation.id, returnToPool.id]);
    expect(buildOcfIndex([...records, planlessAward], day)).toMatchObject({
      code: "wrong_reference_type",
    });
  });

  it.each([
    ["stock", { ...original, stock_plan_id: plan.id }, cancel],
    [
      "award",
      grant,
      { ...cancel, object_type: "TX_PLAN_SECURITY_CANCELLATION" },
    ],
  ])("preserves the plan on a %s balance", (_kind, source, cancellation) => {
    const remainder = {
      ...source,
      id: "remainder-issue",
      security_id: "remainder",
    };
    const partial = {
      ...cancellation,
      security_id: source.security_id,
      balance_security_id: remainder.security_id,
    };
    const records = [...base, terms, otherPlan, source, partial];
    expect(
      snapshot([...records, remainder]).resultParentBySecurityId(
        remainder.security_id,
      ),
    ).toEqual(partial);
    expect(
      buildOcfIndex(
        [...records, { ...remainder, stock_plan_id: otherPlan.id }],
        day,
      ),
    ).toMatchObject({
      code: "inconsistent_edge",
    });

    const { stock_plan_id, ...implicitRemainder } = remainder;
    const secondBalance = {
      ...implicitRemainder,
      stock_plan_id,
      id: "second-issue",
      security_id: "second-balance",
    };
    const secondPartial = {
      ...partial,
      id: "second-cancel",
      security_id: remainder.security_id,
      balance_security_id: secondBalance.security_id,
    };
    const chain = [...records, implicitRemainder, secondPartial];
    expect(
      snapshot([...chain, secondBalance]).securityById(remainder.security_id)
        ?.issuance,
    ).toEqual(implicitRemainder);
    expect(
      buildOcfIndex(
        [...chain, { ...secondBalance, stock_plan_id: otherPlan.id }],
        day,
      ),
    ).toMatchObject({
      code: "inconsistent_edge",
    });
    const returnToPool = {
      object_type: "TX_STOCK_PLAN_RETURN_TO_POOL",
      id: "0-return-remainder",
      date: day,
      security_id: remainder.security_id,
      reason_text: "Synthetic return",
      quantity: "1",
      stock_plan_id: otherPlan.id,
    };
    expect(
      snapshot([...chain, returnToPool, secondBalance]).transactions.map(
        ({ id }) => id,
      ),
    ).toEqual([
      source.id,
      partial.id,
      remainder.id,
      secondPartial.id,
      secondBalance.id,
      returnToPool.id,
    ]);
  });

  it.each([
    ["stock", original, cancel],
    [
      "award",
      planlessAward,
      { ...cancel, object_type: "TX_PLAN_SECURITY_CANCELLATION" },
    ],
  ])(
    "preserves the absence of a plan on a %s balance",
    (_kind, source, cancellation) => {
      const remainder = {
        ...source,
        id: "remainder-issue",
        security_id: "remainder",
      };
      const partial = {
        ...cancellation,
        security_id: source.security_id,
        balance_security_id: remainder.security_id,
      };
      const records = [...base, terms, source, partial];
      expect(
        snapshot([...records, remainder]).resultParentBySecurityId(
          remainder.security_id,
        ),
      ).toEqual(partial);
      expect(
        buildOcfIndex(
          [...records, { ...remainder, stock_plan_id: plan.id }],
          day,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
    },
  );

  it.each([
    {
      object_type: "TX_PLAN_SECURITY_EXERCISE",
      date: later,
      quantity: "12",
      resulting_security_ids: release.resulting_security_ids,
    },
    {
      object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
      date: later,
      quantity: "12",
      resulting_security_ids: release.resulting_security_ids,
    },
    release,
    { ...release, object_type: "TX_EQUITY_COMPENSATION_RELEASE" },
  ])(
    "preserves direct and inherited plans and class eligibility on $object_type results",
    (settlement) => {
      const { stock_class_id: allowedClass, ...classlessAward } = planlessAward;
      const planlessGrant = {
        ...classlessAward,
        quantity: "13",
        ...(settlement.object_type.endsWith("_EXERCISE")
          ? { compensation_type: "OPTION_NSO", exercise_price: money }
          : {}),
      };
      const classlessGrant = { ...planlessGrant, stock_plan_id: plan.id };
      const ineligibleClass = {
        ...stockClass,
        id: "preferred",
        class_type: "PREFERRED",
      };
      const settled = {
        ...stock("settled-issue", "settled", holder.id, later),
        stock_class_id: allowedClass,
        quantity: "12",
      };
      const ineligibleStock = {
        ...settled,
        stock_class_id: ineligibleClass.id,
      };
      const samePlanStock = { ...settled, stock_plan_id: plan.id };
      const otherPlanStock = { ...settled, stock_plan_id: otherPlan.id };
      const records = [...base, terms, ineligibleClass, otherPlan];
      const direct = {
        ...settlement,
        id: "settlement",
        security_id: classlessGrant.security_id,
      };
      const directRecords = [...records, classlessGrant, direct];
      expect(
        snapshot([...directRecords, settled], later).resultParentBySecurityId(
          settled.security_id,
        ),
      ).toEqual(direct);
      expect(
        buildOcfIndex([...directRecords, ineligibleStock], day),
      ).toMatchObject({
        code: "inconsistent_edge",
      });
      expect(
        snapshot([...directRecords, samePlanStock], later).securityById(
          settled.security_id,
        )?.issuance,
      ).toEqual(samePlanStock);
      expect(
        buildOcfIndex([...directRecords, otherPlanStock], later),
      ).toMatchObject({ code: "inconsistent_edge" });

      const remainder = {
        ...planlessGrant,
        id: "remainder-issue",
        security_id: "remainder",
        quantity: "12",
      };
      const partial = {
        ...cancel,
        object_type: "TX_PLAN_SECURITY_CANCELLATION",
        security_id: classlessGrant.security_id,
        balance_security_id: remainder.security_id,
      };
      const inherited = { ...direct, security_id: remainder.security_id };
      const inheritedRecords = [...records, partial, remainder, inherited];
      expect(
        snapshot(
          [...inheritedRecords, classlessGrant, settled],
          later,
        ).securityById(remainder.security_id)?.issuance,
      ).toEqual(remainder);
      expect(
        buildOcfIndex(
          [...inheritedRecords, classlessGrant, ineligibleStock],
          day,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
      expect(
        buildOcfIndex(
          [...inheritedRecords, classlessGrant, otherPlanStock],
          later,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
      expect(
        buildOcfIndex(
          [...inheritedRecords, planlessGrant, samePlanStock],
          later,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
      expect(
        snapshot(
          [...inheritedRecords, planlessGrant, ineligibleStock],
          later,
        ).resultParentBySecurityId(ineligibleStock.security_id),
      ).toEqual(inherited);

      const stockBalance = {
        ...stock("stock-balance", "stock-remainder", holder.id, later),
        stock_plan_id: plan.id,
        quantity: "11",
      };
      const stockCancellation = {
        ...cancel,
        id: "stock-cancellation",
        date: later,
        security_id: settled.security_id,
        balance_security_id: stockBalance.security_id,
      };
      const downstream = [
        ...inheritedRecords,
        classlessGrant,
        settled,
        stockCancellation,
      ];
      const checked = snapshot([...downstream, stockBalance], later);
      expect(checked.securityById(settled.security_id)?.issuance).toEqual(
        settled,
      );
      expect(
        checked.resultParentBySecurityId(stockBalance.security_id),
      ).toEqual(stockCancellation);
      expect(
        buildOcfIndex(
          [...downstream, { ...stockBalance, stock_plan_id: otherPlan.id }],
          later,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
    },
  );

  it.each([
    "TX_EQUITY_COMPENSATION_TRANSFER",
    "TX_PLAN_SECURITY_TRANSFER",
    "TX_EQUITY_COMPENSATION_CANCELLATION",
    "TX_PLAN_SECURITY_CANCELLATION",
  ])("compares effective award classes on %s", (object_type) => {
    const { stock_class_id, stock_plan_id, ...award } = grant;
    const { stock_class_ids, ...planFields } = plan;
    const preferred = {
      ...stockClass,
      id: "preferred",
      class_type: "PREFERRED",
    };
    const recipient = object_type.endsWith("_TRANSFER");
    const successor = {
      ...award,
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      id: "successor-issuance",
      security_id: "successor-award",
      stakeholder_id: recipient ? buyer.id : holder.id,
      quantity: recipient ? "4" : "8",
    };
    const operation = {
      object_type,
      id: "award-operation",
      date: day,
      security_id: grant.security_id,
      quantity: "4",
      ...(recipient
        ? { resulting_security_ids: [successor.security_id] }
        : {
            balance_security_id: successor.security_id,
            reason_text: "Synthetic cancellation",
          }),
    };
    const history = [
      issuer,
      holder,
      buyer,
      stockClass,
      preferred,
      otherPlan,
      terms,
      operation,
    ];
    const explicit = { ...successor, stock_class_id };
    const implicitGrant = { ...award, stock_plan_id };

    for (const soleClassPlan of [plan, { ...planFields, stock_class_id }]) {
      const records = [...history, soleClassPlan];
      for (const [source, child] of [
        [grant, successor],
        [implicitGrant, { ...explicit, stock_plan_id }],
      ]) {
        const checked = snapshot([...records, source, child]);
        expect(checked.securityById(child.security_id)?.issuance).toEqual(
          child,
        );
        expect(checked.resultParentBySecurityId(child.security_id)).toEqual(
          operation,
        );
      }
      expect(
        buildOcfIndex(
          [...records, grant, { ...successor, stock_plan_id: otherPlan.id }],
          day,
        ),
      ).toMatchObject({ code: "inconsistent_edge" });
      expect(
        buildOcfIndex(
          [...records, grant, { ...successor, stock_plan_id: "missing" }],
          day,
        ),
      ).toMatchObject({ code: "missing_reference" });
    }

    const multiClassPlan = {
      ...planFields,
      stock_class_ids: [...stock_class_ids, preferred.id],
    };
    const multi = [...history, multiClassPlan];
    for (const [source, child] of [
      [grant, explicit],
      [implicitGrant, successor],
      [planlessAward, explicit],
      [award, successor],
    ]) {
      expect(
        snapshot([...multi, source, child]).securityById(child.security_id)
          ?.issuance,
      ).toEqual(child);
    }
    for (const [source, child] of [
      [grant, successor],
      [grant, { ...successor, stock_class_id: preferred.id }],
      [implicitGrant, explicit],
      [planlessAward, successor],
      [award, explicit],
      [planlessAward, { ...explicit, stock_plan_id }],
    ]) {
      expect(buildOcfIndex([...multi, source, child], day)).toMatchObject({
        code: "inconsistent_edge",
      });
    }
    const unrelated = stock(
      "unrelated-stock",
      successor.security_id,
      successor.stakeholder_id,
    );
    expect(buildOcfIndex([...multi, grant, unrelated], day)).toMatchObject({
      code: "wrong_reference_type",
    });
  });

  it.each([
    {
      firstType: "TX_EQUITY_COMPENSATION_TRANSFER",
      secondType: "TX_PLAN_SECURITY_TRANSFER",
      settlement: {
        object_type: "TX_PLAN_SECURITY_EXERCISE",
        date: later,
      },
      awardTerms: { compensation_type: "OPTION_NSO", exercise_price: money },
    },
    {
      firstType: "TX_PLAN_SECURITY_TRANSFER",
      secondType: "TX_EQUITY_COMPENSATION_TRANSFER",
      settlement: { ...release, object_type: "TX_EQUITY_COMPENSATION_RELEASE" },
      awardTerms: { compensation_type: "RSU" },
    },
  ])(
    "carries the plan through both transfer aliases before $settlement.object_type",
    ({ firstType, secondType, settlement, awardTerms }) => {
      const { stock_class_id: common, ...classlessAward } = planlessAward;
      const source = { ...classlessAward, ...awardTerms, quantity: "9" };
      const recipient = { ...holder, id: "second-recipient" };
      const firstResult = {
        ...source,
        object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
        id: "c-first-result",
        security_id: "first-award",
        stakeholder_id: buyer.id,
        quantity: "3",
      };
      const secondResult = {
        ...firstResult,
        id: "d-second-result",
        security_id: "second-award",
        stakeholder_id: recipient.id,
      };
      const remainder = {
        ...firstResult,
        id: "e-transfer-balance",
        security_id: "transfer-balance",
        stakeholder_id: holder.id,
      };
      const partial = {
        object_type: firstType,
        id: "y-partial-transfer",
        date: day,
        security_id: source.security_id,
        resulting_security_ids: [
          firstResult.security_id,
          secondResult.security_id,
        ],
        balance_security_id: remainder.security_id,
        quantity: "6",
      };
      const finalResult = {
        ...secondResult,
        object_type: "TX_PLAN_SECURITY_ISSUANCE",
        id: "a-final-result",
        security_id: "final-award",
      };
      const fullTransfer = {
        object_type: secondType,
        id: "b-onward-transfer",
        date: day,
        security_id: firstResult.security_id,
        resulting_security_ids: [finalResult.security_id],
        quantity: "3",
      };
      const preferred = {
        ...stockClass,
        id: "preferred",
        class_type: "PREFERRED",
      };
      const records = [...base, terms, preferred, recipient, otherPlan];
      const backedSource = { ...source, stock_plan_id: plan.id };
      const transferResults = [
        firstResult,
        secondResult,
        remainder,
        finalResult,
      ];
      const transfers = [fullTransfer, partial];

      for (const result of transferResults) {
        const siblings = transferResults.filter((award) => award !== result);
        const history = [...records, ...transfers, ...siblings];
        const namedPlan = { ...result, stock_plan_id: plan.id };
        expect(
          snapshot([...history, backedSource, namedPlan]).securityById(
            result.security_id,
          )?.issuance,
        ).toEqual(namedPlan);
        expect(
          buildOcfIndex(
            [
              ...history,
              backedSource,
              { ...result, stock_plan_id: otherPlan.id },
            ],
            day,
          ),
        ).toMatchObject({ code: "inconsistent_edge" });
        expect(
          buildOcfIndex([...history, source, namedPlan], day),
        ).toMatchObject({ code: "inconsistent_edge" });
      }

      const history = [...records, ...transfers, ...transferResults];
      for (const result of [finalResult, secondResult, remainder]) {
        const settled = {
          ...stock("settled-issue", "settled", result.stakeholder_id, later),
          stock_class_id: common,
          quantity: "3",
        };
        const operation = {
          ...settlement,
          id: "settle-award",
          quantity: "3",
          security_id: result.security_id,
          resulting_security_ids: [settled.security_id],
        };
        const ineligible = { ...settled, stock_class_id: preferred.id };
        const beforeSettlement = [...history, operation];
        const checked = snapshot(
          [...beforeSettlement, backedSource, settled],
          later,
        );
        expect(checked.securityById(result.security_id)?.issuance).toEqual(
          result,
        );
        expect(checked.resultParentBySecurityId(settled.security_id)).toEqual(
          operation,
        );
        expect(
          buildOcfIndex([...beforeSettlement, backedSource, ineligible], later),
        ).toMatchObject({ code: "inconsistent_edge" });
        expect(
          buildOcfIndex(
            [
              ...beforeSettlement,
              backedSource,
              { ...settled, stock_plan_id: otherPlan.id },
            ],
            later,
          ),
        ).toMatchObject({ code: "inconsistent_edge" });
        expect(
          snapshot(
            [...beforeSettlement, source, ineligible],
            later,
          ).securityById(settled.security_id)?.issuance,
        ).toEqual(ineligible);
        expect(
          buildOcfIndex(
            [
              ...beforeSettlement,
              source,
              { ...settled, stock_plan_id: plan.id },
            ],
            later,
          ),
        ).toMatchObject({ code: "inconsistent_edge" });
      }
    },
  );

  it("checks named vesting events against a v2 template on the same grant", () => {
    const template = {
      object_type: "VESTING_TERMS",
      id: "template",
      statements: [
        { order: 1, percentage: "1", event_condition: { event_id: "gate" } },
      ],
    };
    const { vesting_terms_id: legacyTerms, ...grantFields } = grant;
    const v2 = {
      ...grantFields,
      vesting_template_id: template.id,
      vesting_start_date: day,
    };
    const namedEvent = {
      object_type: "TX_VESTING_EVENT",
      id: "named-event",
      date: day,
      security_id: grant.security_id,
      event_id: "gate",
    };
    expect(
      snapshot([...base, v2, template, namedEvent]).transactions.map(
        ({ id }) => id,
      ),
    ).toEqual([grant.id, namedEvent.id]);
    expect(
      buildOcfIndex(
        [...base, template, { ...v2, vesting_template_id: legacyTerms }, terms],
        day,
      ),
    ).toMatchObject({ code: "wrong_reference_type" });
    expect(
      buildOcfIndex([...base, terms, grant, namedEvent], day),
    ).toMatchObject({ code: "wrong_reference_type" });
    expect(
      buildOcfIndex(
        [...base, v2, template, { ...namedEvent, event_id: "missing" }],
        day,
      ),
    ).toMatchObject({ code: "missing_reference" });
  });

  it.each([
    { records: [{ ...holder, id: issuer.id }], code: "duplicate_object_id" },
    { records: [{ ...issuer, id: "other-issuer" }], code: "issuer_count" },
    { records: [{ ...original, id: "" }], code: "invalid_identifier" },
    {
      records: [{ ...original, security_id: holder.id }],
      code: "identifier_collision",
    },
    {
      records: [original, { ...original, id: "distinct-transaction" }],
      code: "duplicate_security_id",
    },
    {
      records: [{ ...original, stakeholder_id: holder.issuer_assigned_id }],
      code: "missing_reference",
    },
    {
      records: [{ ...original, stock_class_id: plan.id }],
      code: "wrong_reference_type",
    },
    {
      records: [{ ...original, stock_legend_ids: ["missing"] }],
      code: "missing_reference",
    },
    {
      records: [{ ...original, stock_plan_id: "missing" }],
      code: "missing_reference",
    },
    {
      records: [{ ...valuation, stock_class_id: holder.id }],
      code: "wrong_reference_type",
    },
    {
      records: [
        original,
        { ...financing, issuance_ids: [original.security_id] },
      ],
      code: "wrong_reference_type",
    },
    {
      records: [
        original,
        { ...financing, issuance_ids: [original.id, original.id] },
      ],
      code: "duplicate_edge",
    },
    {
      records: [
        {
          ...document,
          related_objects: [{ object_type: "VALUATION", object_id: holder.id }],
        },
      ],
      code: "wrong_reference_type",
    },
    {
      records: [original, { ...cancel, security_id: original.id }],
      code: "wrong_reference_type",
    },
    {
      records: [terms, grant, { ...cancel, security_id: grant.security_id }],
      code: "wrong_reference_type",
    },
    {
      records: [
        original,
        balance,
        { ...transfer, resulting_security_ids: ["missing"] },
      ],
      code: "missing_reference",
    },
    {
      records: [
        original,
        transferred,
        balance,
        { ...transfer, balance_security_id: transferred.security_id },
      ],
      code: "inconsistent_edge",
    },
    {
      records: [
        original,
        transferred,
        { ...balance, stakeholder_id: buyer.id },
        transfer,
      ],
      code: "inconsistent_edge",
    },
    {
      records: [
        original,
        transferred,
        balance,
        transfer,
        { ...transfer, id: "second-parent" },
      ],
      code: "inconsistent_edge",
    },
    {
      records: [original, transferred, { ...balance, date: later }, transfer],
      code: "invalid_date_order",
    },
    {
      records: [
        { ...original, date: later },
        { ...cancel, security_id: original.security_id },
      ],
      code: "invalid_date_order",
    },
    {
      records: [original, { ...cancel, object_type: "TX_NEW_KIND" }],
      code: "unsupported_transaction",
    },
    {
      records: [
        original,
        {
          object_type: "TX_STOCK_RETRACTION",
          id: "retract",
          reason_text: "Synthetic retraction",
          security_id: original.security_id,
          date: day,
        },
      ],
      code: "unsupported_transaction",
    },
    { records: [{ ...original, quantity: 10 }], code: "invalid_schema" },
  ])("denies invalid ledger case %# ($code)", ({ records, code }) => {
    expect(buildOcfIndex([...base, ...records], day)).toMatchObject({
      ok: false,
      code,
    });
  });

  it("rejects longer security cycles and mixed declared results", () => {
    const inverse = {
      ...transfer,
      id: "return-transfer",
      security_id: transferred.security_id,
      resulting_security_ids: [original.security_id],
    };
    expect(
      buildOcfIndex(
        [
          ...base,
          original,
          transferred,
          balance,
          transfer,
          stock("other-balance", "other-balance-security", buyer.id),
          {
            ...inverse,
            balance_security_id: "other-balance-security",
          },
        ],
        day,
      ),
    ).toMatchObject({ code: "cyclic_relationship" });
    expect(
      buildOcfIndex(
        [
          ...base,
          convertible,
          converted,
          {
            ...convert,
            resulting_security_ids: [
              converted.security_id,
              converted.security_id,
            ],
          },
        ],
        later,
      ),
    ).toMatchObject({ code: "duplicate_edge" });
  });

  it("checks the vesting DAG and condition trigger types", () => {
    const [first, second] = terms.vesting_conditions;
    expect(
      buildOcfIndex([...base, { ...terms, vesting_conditions: [first] }], day),
    ).toMatchObject({ code: "missing_reference" });
    expect(
      buildOcfIndex(
        [
          ...base,
          {
            ...terms,
            vesting_conditions: [
              first,
              { ...second, next_condition_ids: [first.id] },
            ],
          },
        ],
        day,
      ),
    ).toMatchObject({ code: "cyclic_relationship" });
    expect(
      buildOcfIndex(
        [...base, terms, grant, { ...event, vesting_condition_id: first.id }],
        day,
      ),
    ).toMatchObject({ code: "wrong_reference_type" });
  });

  it("orders recorded vesting prerequisites across an intervening condition on the same security", () => {
    const final = { ...event, vesting_condition_id: "final" };
    const first = { ...event, id: "z-first" };
    const parallel = {
      ...event,
      id: "y-parallel",
      vesting_condition_id: "parallel",
    };
    const [, eventCondition] = terms.vesting_conditions;
    const graph = {
      ...terms,
      vesting_conditions: [
        { ...eventCondition, id: "final" },
        {
          ...eventCondition,
          id: "intervening",
          trigger: {
            type: "VESTING_SCHEDULE_RELATIVE",
            relative_to_condition_id: "event",
            period: { length: 0, type: "DAYS", occurrences: 1 },
          },
          next_condition_ids: ["final"],
        },
        { ...eventCondition, id: "parallel", next_condition_ids: ["final"] },
        eventCondition,
      ],
    };
    const otherGrant = {
      ...grant,
      id: "0-other-grant",
      security_id: "other-grant",
    };
    const otherFinal = {
      ...final,
      id: "other-final",
      security_id: otherGrant.security_id,
    };
    const records = [...base, graph, grant, parallel, otherGrant, otherFinal];
    const sameDay = [...records, final, first];
    const expected = [
      otherGrant.id,
      otherFinal.id,
      grant.id,
      parallel.id,
      first.id,
      final.id,
    ];
    expect(snapshot(sameDay).transactions.map(({ id }) => id)).toEqual(
      expected,
    );
    expect(
      snapshot([...sameDay].reverse()).transactions.map(({ id }) => id),
    ).toEqual(expected);
    expect(
      buildOcfIndex([...records, final, { ...first, date: later }], day),
    ).toMatchObject({
      code: "invalid_date_order",
    });
    const history = [...records, first, { ...final, date: later }];
    expect(snapshot(history).transactions.map(({ id }) => id)).toEqual(
      expected.slice(0, -1),
    );
    expect(snapshot(history, later).transactions.map(({ id }) => id)).toEqual(
      expected,
    );
  });

  it("bounds repeated expansion of vesting terms shared by many securities", () => {
    const [, eventCondition] = terms.vesting_conditions;
    const graph = {
      ...terms,
      vesting_conditions: Array.from({ length: 501 }, (_, index) => ({
        ...eventCondition,
        id: `condition-${index}`,
        next_condition_ids: index < 500 ? [`condition-${index + 1}`] : [],
      })),
    };
    const groups = Array.from({ length: 100 }, (_, index) => {
      const security_id = `grant-${index}`;
      return [
        { ...grant, security_id, id: `${security_id}-issue` },
        {
          ...event,
          security_id,
          id: `${security_id}-first`,
          vesting_condition_id: "condition-0",
        },
        {
          ...event,
          security_id,
          id: `${security_id}-last`,
          vesting_condition_id: "condition-500",
        },
      ];
    });
    expect(
      snapshot([...base, graph, ...groups.slice(0, 99).flat()]).transactions,
    ).toHaveLength(297);
    expect(
      buildOcfIndex([...base, graph, ...groups.flat()], day),
    ).toMatchObject({ code: "input_limit" });
  });

  it("enforces inclusive civil dates, full-input safety and aggregate bounds", () => {
    expect(snapshot(base, "2024-02-28").issuer).toBeUndefined();
    expect(snapshot(base, "2024-02-29").issuer).toEqual(issuer);
    expect(buildOcfIndex(base, "2023-02-29")).toMatchObject({
      code: "invalid_cutoff",
    });
    expect(
      buildOcfIndex([...base, { ...original, date: "2024-03-01\n" }], day),
    ).toMatchObject({ code: "invalid_schema" });
    expect(
      buildOcfIndex([...base, { ...original, date: "2024-02-28" }], day),
    ).toMatchObject({ code: "invalid_date_order" });
    expect(buildOcfIndex({}, day)).toMatchObject({
      code: "invalid_collection",
    });
    expect(buildOcfIndex([], day)).toMatchObject({ code: "issuer_count" });
    const malicious: unknown[] = [];
    Object.defineProperty(malicious, "0", {
      enumerable: true,
      get() {
        throw new Error("getter called");
      },
    });
    expect(buildOcfIndex(malicious, day)).toMatchObject({
      code: "unsafe_input",
    });
    const tooMuchText = Array.from({ length: 260 }, (_, index) => ({
      ...holder,
      id: String(index),
      comments: ["a".repeat(16_384)],
    }));
    expect(buildOcfIndex([...base, ...tooMuchText], day)).toMatchObject({
      code: "input_limit",
    });
  });
});
