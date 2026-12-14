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
const grant = {
  object_type: "TX_PLAN_SECURITY_ISSUANCE",
  date: day,
  id: "z-grant",
  security_id: "grant",
  custom_id: "grant-label",
  stakeholder_id: holder.id,
  stock_plan_id: plan.id,
  stock_class_id: stockClass.id,
  vesting_terms_id: terms.id,
  compensation_type: "RSU",
  expiration_date: "2034-03-01",
  quantity: "12.00",
  security_law_exemptions: [],
  termination_exercise_windows: [],
};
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

function snapshot(input: unknown, cutoff = day) {
  const result = buildOcfIndex(input, cutoff);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

describe("OCF reference and replay index", () => {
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
