import { describe, expect, it } from "vitest";
import terms from "../test/golden/class-history.json";
import golden from "../test/golden/grant-valuations.json";
import { checkGrantValuations } from "./grant-valuations.ts";
import { replayInstruments } from "./instrument-replay.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";

const [issuer, common, preferred] = terms.records;
const laterClass = {
  ...common,
  id: "later-class",
  board_approval_date: "2025-01-01",
};
const day = "2024-06-15";
const asOf = "2025-12-31";
const price = { amount: "0.125", currency: "USD" };
const plan = {
  object_type: "STOCK_PLAN",
  id: "plan",
  plan_name: "Fictional option plan",
  initial_shares_reserved: "100",
};
const base = [
  { ...issuer, formation_date: "2020-01-01" },
  { ...common, board_approval_date: "2020-01-01" },
  preferred,
  laterClass,
  {
    id: "holder",
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional holder" },
  },
  { ...plan, stock_class_ids: ["common"] },
  { ...plan, id: "legacy-plan", stock_class_id: "common" },
  { ...plan, id: "multi-class", stock_class_ids: ["common", "preferred"] },
  { ...plan, id: "future-class-plan", stock_class_ids: ["later-class"] },
];

function grant(
  id: string,
  date = day,
  target: { stock_class_id?: string; stock_plan_id?: string } = {
    stock_class_id: "common",
  },
) {
  return {
    id,
    date,
    object_type: "TX_PLAN_SECURITY_ISSUANCE",
    security_id: `security-${id}`,
    stakeholder_id: "holder",
    custom_id: id,
    security_law_exemptions: [],
    quantity: "10",
    compensation_type: "OPTION_ISO",
    exercise_price: price,
    expiration_date: null,
    termination_exercise_windows: [],
    ...target,
  };
}

function valuation(
  id: string,
  effective_date: string,
  boardDate: string | null = effective_date,
  stock_class_id = "common",
) {
  return {
    id,
    object_type: "VALUATION",
    valuation_type: "409A",
    stock_class_id,
    effective_date,
    price_per_share: price,
    ...(boardDate === null ? {} : { board_approval_date: boardDate }),
  };
}

function checks(records: readonly object[], cutoff = asOf) {
  const result = buildOcfIndex(records, cutoff);
  if (!result.ok) throw new Error(result.code);
  return checkGrantValuations(result.value);
}

describe("original grant valuation evidence", () => {
  it.each(golden.boundaryCases)(
    "uses the inclusive calendar window $lookbackStart through $grantDate for $effectiveDate",
    ({ grantDate, effectiveDate, lookbackStart, status }) => {
      expect(
        checks([
          ...base,
          valuation("calendar-valuation", effectiveDate),
          grant("calendar-grant", grantDate),
        ]),
      ).toMatchObject([
        {
          grantId: "calendar-grant",
          securityId: "security-calendar-grant",
          grantDate,
          lookbackStart,
          status,
          evidence: {
            valuationId: "calendar-valuation",
            effectiveDate,
            boardApprovalDate: effectiveDate,
          },
        },
      ]);
    },
  );

  it("checks effective and approval dates independently", () => {
    const { effectiveDate, boardApprovalDate, beforeApproval, onApproval } =
      golden.lateApproval;
    expect(
      checks([
        ...base,
        valuation("late", effectiveDate, boardApprovalDate),
        grant("before-effective", "2025-02-28"),
        grant("before-approval", effectiveDate),
        grant("on-approval", boardApprovalDate),
      ]),
    ).toMatchObject([
      { status: "missing", reason: "no-effective-class-409a" },
      {
        status: beforeApproval,
        reason: "board-approval-after-grant",
        evidence: { valuationId: "late", effectiveDate, boardApprovalDate },
      },
      {
        status: onApproval,
        reason: "dated-board-approval",
        evidence: { valuationId: "late", effectiveDate, boardApprovalDate },
      },
    ]);
  });

  it("prefers current evidence to newer unconfirmed records", () => {
    const details = [
      ...base,
      grant("early"),
      grant("later", "2025-06-15"),
      valuation("z-same-date", day, "2024-06-12"),
      valuation("a-same-date", day, "2024-06-14"),
      valuation("0-not-approved-yet", day, "2024-06-16"),
      valuation("later-effective", "2024-07-01", null),
    ];
    const results = checks(details);
    expect(results).toMatchObject([
      {
        grantId: "early",
        status: "current",
        evidence: { valuationId: "a-same-date", sameEffectiveDateCount: 2 },
      },
      {
        grantId: "later",
        status: "current",
        evidence: {
          valuationId: "0-not-approved-yet",
          sameEffectiveDateCount: 3,
        },
      },
    ]);
    expect(checks([...details].reverse())).toEqual(results);
  });

  it("separates stale confirmed evidence from missing board approval", () => {
    const old = valuation("old-approved", "2023-01-01");
    const unconfirmedRecent = {
      ...valuation("recent-unconfirmed", "2024-06-14", null),
      stockholder_approval_date: "2024-06-14",
    };
    const unconfirmedOld = valuation("old-unconfirmed", "2023-01-02", null);
    const records = [...base, grant("grant")];
    expect(checks([...records, old, unconfirmedOld])).toMatchObject([
      {
        status: "stale",
        reason: "outside-lookback",
        evidence: { valuationId: "old-approved" },
      },
    ]);
    expect(checks([...records, old, unconfirmedRecent])).toMatchObject([
      {
        status: "unconfirmed",
        reason: "board-approval-missing",
        evidence: { valuationId: "recent-unconfirmed" },
      },
    ]);
    expect(checks([...records, unconfirmedOld])).toMatchObject([
      {
        status: "unconfirmed",
        reason: "board-approval-missing",
        evidence: { valuationId: "old-unconfirmed" },
      },
    ]);
  });

  it("resolves explicit and sole plan classes at the grant date", () => {
    const details = [
      ...base,
      valuation("409a-common", day),
      valuation("409a-later-class", day, day, "later-class"),
      {
        ...grant("a-explicit", day, {
          stock_class_id: "common",
          stock_plan_id: "multi-class",
        }),
        compensation_type: "OPTION_NSO",
      },
      {
        ...grant("b-legacy", day, { stock_plan_id: "legacy-plan" }),
        object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
        compensation_type: "OPTION",
        option_grant_type: "ISO",
      },
      grant("c-sole", day, { stock_plan_id: "plan" }),
      grant("d-ambiguous", day, { stock_plan_id: "multi-class" }),
      grant("e-unknown", day, {}),
      grant("f-invisible", day, { stock_plan_id: "future-class-plan" }),
      grant("g-wrong-valuation-class", day, { stock_class_id: "preferred" }),
      grant("h-class-visible", "2025-01-01", {
        stock_plan_id: "future-class-plan",
      }),
    ];

    const results = checks(details);
    expect(results).toMatchObject([
      {
        grantId: "a-explicit",
        status: "current",
        stockClassId: "common",
        classSourceId: "a-explicit",
        evidence: { valuationId: "409a-common" },
      },
      {
        grantId: "b-legacy",
        status: "current",
        stockClassId: "common",
        classSourceId: "legacy-plan",
      },
      {
        grantId: "c-sole",
        status: "current",
        stockClassId: "common",
        classSourceId: "plan",
      },
      {
        grantId: "d-ambiguous",
        status: "unconfirmed",
        reason: "ambiguous-plan-class",
        stockClassId: undefined,
        stockPlanId: "multi-class",
      },
      {
        grantId: "e-unknown",
        status: "unconfirmed",
        reason: "unknown-grant-class",
        stockClassId: undefined,
      },
      {
        grantId: "f-invisible",
        status: "unconfirmed",
        reason: "class-not-visible",
        stockClassId: "later-class",
      },
      {
        grantId: "g-wrong-valuation-class",
        status: "missing",
        reason: "no-effective-class-409a",
      },
      {
        grantId: "h-class-visible",
        status: "current",
        evidence: { valuationId: "409a-later-class" },
      },
    ]);
    expect(checks(details, day)).toEqual(results.slice(0, -1));
    expect(checks([...details].reverse())).toEqual(results);
  });

  it("checks cancelled and expired originals and skips successors", () => {
    const planTerms = { stock_plan_id: "plan" };
    const original = grant("original", day, planTerms);
    const cancel = {
      id: "cancel-original",
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      date: "2024-06-16",
      security_id: original.security_id,
      quantity: "4",
      balance_security_id: "security-cancel-balance",
      reason_text: "Fictional partial cancellation.",
    };
    const transfer = {
      id: "transfer-award",
      object_type: "TX_PLAN_SECURITY_TRANSFER",
      date: "2024-06-17",
      security_id: "security-cancel-balance",
      resulting_security_ids: ["security-recipient"],
      balance_security_id: "security-transfer-balance",
      quantity: "2",
    };
    const fullCancellation = {
      id: "cancel-recipient",
      object_type: "TX_PLAN_SECURITY_CANCELLATION",
      date: "2024-06-18",
      security_id: "security-recipient",
      quantity: "2",
      reason_text: "Fictional full cancellation.",
    };
    const instruments = replayInstruments(
      [
        ...base,
        original,
        cancel,
        transfer,
        fullCancellation,
        grant("cancelled"),
        {
          ...fullCancellation,
          id: "cancel-entire-grant",
          date: "2024-06-19",
          security_id: "security-cancelled",
          quantity: "10",
        },
        {
          ...grant("cancel-balance", cancel.date, {}),
          object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
          quantity: "6",
        },
        { ...grant("recipient", transfer.date, {}), quantity: "2" },
        { ...grant("transfer-balance", transfer.date, {}), quantity: "4" },
        { ...grant("expired"), expiration_date: "2024-06-20" },
        { ...grant("rsu"), compensation_type: "RSU" },
      ],
      asOf,
    );
    if (!instruments.ok) throw new Error(instruments.code);
    const { awards, stock } = instruments.value;
    expect(awards.movements.map(({ kind }) => kind)).toEqual([
      "cancellation",
      "transfer",
      "cancellation",
      "cancellation",
    ]);
    expect(awards.expired.map(({ issuance }) => issuance.id)).toEqual([
      "expired",
    ]);
    expect(checkGrantValuations(stock.history.snapshot)).toMatchObject([
      { grantId: "cancelled", status: "missing" },
      { grantId: "expired", status: "missing" },
      { grantId: "original", status: "missing" },
    ]);
  });

  it("omits stock, SARs and grants after the checked cutoff", () => {
    const option = grant("option");
    expect(
      checks(
        [
          ...base,
          option,
          grant("future", "2024-06-16"),
          {
            ...grant("sar"),
            compensation_type: "CSAR",
            base_price: price,
          },
          {
            id: "rsa",
            date: day,
            object_type: "TX_STOCK_ISSUANCE",
            security_id: "security-rsa",
            stakeholder_id: "holder",
            custom_id: "rsa",
            stock_class_id: "common",
            security_law_exemptions: [],
            stock_legend_ids: [],
            quantity: "10",
            share_price: price,
            issuance_type: "RSA",
          },
        ],
        day,
      ),
    ).toMatchObject([{ grantId: "option", status: "missing" }]);
    expect(
      checks([...base, option, valuation("future", "2024-06-16", day)]),
    ).toMatchObject([{ grantId: "option", status: "missing" }]);
  });

  it("denies invalid valuation types and class references", () => {
    expect(
      buildOcfIndex(
        [...base, { ...valuation("wrong-type", day), valuation_type: "OTHER" }],
        asOf,
      ),
    ).toMatchObject({ ok: false, code: "invalid_schema" });
    expect(
      buildOcfIndex(
        [...base, grant("bad", day, { stock_class_id: "absent" })],
        asOf,
      ),
    ).toMatchObject({ ok: false, code: "missing_reference" });
    expect(
      buildOcfIndex(
        [...base, grant("bad", day, { stock_class_id: "later-class" })],
        asOf,
      ),
    ).toMatchObject({ ok: false, code: "invalid_date_order" });
  });
});
