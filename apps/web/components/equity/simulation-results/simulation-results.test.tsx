import {
  SCENARIO_ENGINE_VERSION,
  simulateScenario,
  type SimulationInputs,
} from "@opencharter/equity/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import seriesA from "../../../../../packages/equity/test/golden/safe-published-series-a.json";
import { SimulationResults } from "./index";

vi.mock("server-only", () => ({}));

function render(inputs: SimulationInputs) {
  const outcome = simulateScenario({
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs,
  });
  if (!outcome.ok) throw new Error(outcome.message);
  return renderToStaticMarkup(<SimulationResults result={outcome.value} />);
}

function table(html: string, caption: string) {
  const start = html.indexOf(`<caption>${caption}</caption>`);
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf("</table>", start));
}

function row(html: string, label: string) {
  const value = html
    .split("<tr>")
    .find((entry) => entry.startsWith(`<th scope="row"><bdi>${label}</bdi>`));
  if (!value) throw new Error(`Missing row for ${label}`);
  return value.split("</tr>")[0];
}

function totalChange(html: string, before: string, after: string) {
  const prefix =
    '<tfoot><tr><th scope="row">Fully diluted total</th>' +
    `<td><bdi>${before}</bdi></td><td><bdi>${after}</bdi></td><td>`;
  expect(html).toContain(prefix);
  return html.split(prefix)[1].split("</td>")[0];
}

function expectSeriesATotals(
  html: string,
  after: string,
  cashShares: string,
  poolShares: string,
) {
  expect(html).toContain(
    "Fully diluted shares after SAFE conversion <bdi>11764705</bdi>",
  );
  for (const caption of ["Ownership by holder", "Ownership by class"]) {
    const change = totalChange(table(html, caption), "10000000", after);
    expect(change).toContain(
      "SAFE conversion <bdi>safe-a</bdi> issued <bdi>588235</bdi> shares",
    );
    expect(change).toContain(
      "SAFE conversion <bdi>safe-b</bdi> issued <bdi>1176470</bdi> shares",
    );
    expect(change).toContain(`Cash shares issued <bdi>${cashShares}</bdi>`);
    expect(change).toContain(`Pool shares added <bdi>${poolShares}</bdi>`);
  }
}

function published(increaseShares: string): SimulationInputs {
  const { capitalization: cap, currency, financing, safes } = seriesA.inputs;
  return {
    currency,
    baseline: {
      kind: "hypothetical",
      basisClassId: "common",
      fullyDilutedShares: "10000000",
      holders: [
        { id: "founders", shares: cap.commonShares },
        { id: "granted-options", shares: cap.grantedOptions },
        { id: "promised-options", shares: cap.promisedOptions },
      ],
      classes: [
        { id: "common", shares: cap.commonShares },
        { id: "option-plan", shares: "750000" },
      ],
      availablePool: {
        holderId: "available-options",
        classId: "option-plan",
        shares: cap.availableOptions,
      },
      grantedShares: cap.grantedOptions,
      outstanding: [
        {
          classId: "common",
          shares: cap.commonShares,
          reportingShares: cap.commonShares,
        },
      ],
    },
    financing: {
      kind: "safes",
      pool: { kind: "fixed", timing: "pre-money", increaseShares },
      round: {
        classId: "round-preferred",
        valuation: {
          basis: "pre-money",
          amount: financing.preMoneyValuationUsd,
        },
        baseCash: financing.newCashTargetUsd,
        checks: [{ holderId: "lead", cash: financing.leadCashTargetUsd }],
        participation: {
          mode: "included",
          holderIds: [financing.proRataParticipant],
        },
        remainderHolderId: "other-new",
      },
      includeSafeConversions: true,
      rounding: "floor",
      tieBreak: "cap",
      instruments: Object.entries(safes).map(([id, safe]) => ({
        currency,
        holderId: id,
        capClassId: id + "-preferred",
        safe: {
          id,
          purchaseAmount: safe.purchaseUsd,
          terms: {
            cap: {
              basis: "post-money",
              valuation: safe.postMoneyCapUsd,
              poolIncreaseIncludedShares: "0",
            },
            discountRate: null,
          },
          mfn: null,
        },
      })),
    },
  };
}

it("renders exact T03 Series A prices and ownership", () => {
  const html = render(published(seriesA.inputs.financing.poolIncreaseShares));
  expect(html).toContain("Hypothetical simulation results");
  expect(html).toContain(">3000000/2691941 USD<");
  expect(html).toContain(">13459705<");
  expect(html).toContain(">1000000/2691941 USD<");
  const holders = table(html, "Ownership by holder");
  const classes = table(html, "Ownership by class");
  // 588,235 + 1,176,470 + 4,486,568 + 1,695,000 = 7,946,273 new shares.
  expectSeriesATotals(html, "17946273", "4486568", "1695000");
  const founder = row(holders, "founders");
  expect(founder).toContain(">92.5000%<");
  expect(founder).toContain(">51.5427%<");
  expect(founder).toContain(">925000000/17946273%<");
  expect(founder).toContain(">-40.9573 pp<");
  expect(row(holders, "safe-b")).toContain(">1625126<");
  expect(row(classes, "option-plan")).toContain(">2445000<");
  expect(holders).toMatch(
    /Available option pool.*>100000<.*>1795000<.*>\+1695000</,
  );
  const conversions = table(html, "SAFE conversions");
  expect(row(conversions, "safe-a")).toMatch(
    />800000\/2352941 USD<.*>588235<.*>1\/4</,
  );
  expect(row(conversions, "safe-b")).toMatch(
    />1600000\/2352941 USD<.*>1176470<.*>1\/2</,
  );
  expect(html).toContain("<summary>Inspect cash allocations</summary>");
  const cash = table(html, "Cash allocations by holder");
  expect(row(cash, "lead")).toContain(">3589254<");
  expect(row(cash, "safe-b")).toMatch(/Pro rata within round.*>448656</);
  expect(html).toContain("Pro rata within the base round.");
  expect(row(cash, "other-new")).toContain(">448658<");
  expect(html).not.toContain("Exit waterfall");
});

it("reprices Series A when its fixed pool increase changes", () => {
  // Both conversions still total 1,764,705 shares. Adding 1,800,000 pool
  // shares to the conversion capitalization gives 13,564,705 pricing shares.
  // At $15M pre-money, $5M buys floor(13,564,705 / 3) cash shares.
  const html = render(published("1800000"));
  expect(html).toContain(">3000000/2712941 USD<");
  expect(html).toContain(">13564705<");
  expect(table(html, "Ownership by holder")).toContain(">1900000<");
  const classes = table(html, "Ownership by class");
  expect(row(classes, "round-preferred")).toContain(">4521568<");
  // 588,235 + 1,176,470 + 4,521,568 + 1,800,000 = 8,086,273 new shares.
  expectSeriesATotals(html, "18086273", "4521568", "1800000");
  expect(html).toContain(">925000000/18086273%<");
  expect(html).not.toContain(">17946273<");
});

const opening = {
  kind: "hypothetical",
  basisClassId: "common",
  fullyDilutedShares: "100",
  holders: [
    { id: "founder", shares: "90", label: '<img src=x onerror="alert(1)">' },
  ],
  classes: [
    { id: "common", shares: "90", label: "<script>example</script>" },
    { id: "pool", shares: "10" },
  ],
  availablePool: { holderId: "reserve", classId: "pool", shares: "10" },
  grantedShares: "0",
  outstanding: [{ classId: "common", shares: "90", reportingShares: "90" }],
} satisfies SimulationInputs["baseline"];

const pool = {
  kind: "fixed",
  timing: "pre-money",
  increaseShares: "0",
} as const;
const round = {
  classId: "preferred",
  valuation: { basis: "pre-money" as const, amount: "1000" },
  baseCash: "100",
  checks: [],
  remainderHolderId: "buyer",
};

it("renders exact exit payouts and escapes labels", () => {
  const html = render({
    currency: "USD",
    baseline: opening,
    financing: { kind: "priced", pool, round },
    exit: {
      proceeds: { amount: "100.05", currency: "USD" },
      payoutScale: 2,
      classes: [
        { classId: "common", kind: "common" },
        {
          classId: "preferred",
          kind: "preferred",
          preferred: {
            seniority: "1",
            preferenceMultiple: "1",
            election: "retain",
            conversionAllowed: false,
            participation: "participating",
          },
        },
      ],
    },
  });
  expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  expect(html).toContain("&lt;script&gt;example&lt;/script&gt;");
  expect(html).not.toMatch(/<(?:img|script)\b/u);
  expect(html).toContain(">10.00000000 USD<");
  expect(html).not.toMatch(/Pro rata (?:within|above) the base round\./);
  expect(html).not.toContain("Participating holdings use");
  const change = totalChange(table(html, "Ownership by holder"), "100", "110");
  expect(change).toContain("Cash shares issued <bdi>10</bdi>");
  expect(change).toContain("Pool shares added <bdi>0</bdi>");
  expect(change).not.toContain("conversion");
  expect(html).not.toContain("SAFE conversions");
  expect(html).not.toContain("Note conversions");
  const payouts = table(html, "Exit payouts by class");
  expect(row(payouts, "common")).toMatch(/>0\.04 USD<.*>9\/200 USD</);
  expect(row(payouts, "preferred")).toMatch(/>100\.00 USD<.*>20001\/200 USD</);
  expect(payouts).not.toContain(">pool<");
  expect(html).toMatch(/Rounding residual <bdi>1\/100 USD</);
});

it("shows note interest, price and exact residuals", () => {
  const html = render({
    currency: "USD",
    baseline: opening,
    financing: {
      kind: "notes",
      pool,
      round,
      pricingBasis: "independent-of-notes",
      conversionDate: "2026-01-01",
      notes: [
        {
          noteId: "synthetic-note",
          holderId: "note-holder",
          classId: "note-preferred",
          terms: {
            principal: { amount: "105", currency: "USD" },
            annualRate: "0.1",
            accrualStart: "2025-01-01",
            dayCount: { convention: "ACTUAL_365" },
            accrual: { method: "SIMPLE" },
            interestTreatment: "convert",
            cap: null,
            discountRate: null,
            priceChoice: "round",
            shareRounding: "floor",
          },
        },
      ],
    },
  });
  const notes = row(table(html, "Note conversions"), "synthetic-note");
  for (const value of [
    "231/2 USD",
    "21/2 USD",
    "10 USD",
    "11",
    "231/20",
    "11/20 shares",
    "11/2 USD",
  ]) {
    expect(notes).toContain(`>${value}<`);
  }
  const change = totalChange(table(html, "Ownership by class"), "100", "121");
  expect(change).toContain(
    "Note conversion <bdi>synthetic-note</bdi> issued <bdi>11</bdi> shares",
  );
  expect(html).toContain("independent of note shares");
  expect(html).not.toContain("Exit waterfall");
});
