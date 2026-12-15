import { buildCapTable } from "@opencharter/equity/server";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import manifest from "../../../../../packages/equity/test/fixtures/lumen-labs-ocf/manifest.json";
import classHistory from "../../../../../packages/equity/test/golden/class-history.json";
import { CapTableViews } from "./index";

vi.mock("server-only", () => ({}));

const cutoff = "2024-03-01";
const [issuer, common, preferred] = classHistory.records;

function render(records: unknown, date = cutoff) {
  const result = buildCapTable(records, date, "include-available-reserves");
  if (!result.ok) throw new Error(result.code);
  return renderToStaticMarkup(<CapTableViews table={result.value} />);
}

function table(html: string, caption: string) {
  const start = html.indexOf(`<caption>${caption}</caption>`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = html.indexOf("</table>", start);
  return html.slice(start, end);
}

function totals(html: string, caption: string) {
  const content = table(html, caption);
  return content.slice(content.indexOf("<tfoot>"));
}

function rowsWithLabel(html: string, caption: string, label: string) {
  return table(html, caption)
    .split(/<tr(?:\s[^>]*)?>/)
    .filter((row) => row.split("</th>", 1)[0].includes(`<bdi>${label}</bdi>`));
}

function holder(id: string, name = id) {
  return {
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: name },
  };
}

function stock(
  id: string,
  holderId: string,
  classId: string,
  quantity: string,
) {
  return {
    id: `issue-${id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: id,
    custom_id: "private-synthetic-certificate",
    stakeholder_id: holderId,
    stock_class_id: classId,
    date: cutoff,
    quantity,
    share_price: { amount: "1", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

it("renders Lumen’s independently reconciled totals and denominators on both axes", () => {
  const fixture = new URL(
    "../../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  const records = [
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
      const json = readFileSync(new URL(`${name}.json`, fixture), "utf8");
      return (JSON.parse(json) as { items: unknown[] }).items;
    }),
  ];
  const html = render(records, "2025-12-31");
  expect(html).toMatch(/<time datetime="2025-12-31">2025-12-31<\/time>/i);
  for (const axis of ["holder", "class"]) {
    // 9,250,000 common issuances plus 106,000 later retired preferred shares.
    expect(totals(html, `Gross issued by ${axis}`)).toContain(">9356000<");
    expect(totals(html, `Outstanding by ${axis}`)).toContain(">9250000<");
    expect(totals(html, `As-converted by ${axis}`)).toContain(">9250000<");
    // Outstanding stock plus 300,000 options and 450,000 available shares.
    expect(totals(html, `Fully diluted by ${axis}`)).toContain(">10000000<");
  }
  // The founder’s gross 5,525,000 and outstanding 5,325,000 each use the
  // 9,250,000 common-class denominator. Dilution uses 10,000,000 instead.
  expect(table(html, "Gross issued by holder")).toContain(">2210/37%<");
  expect(table(html, "Outstanding by class")).toContain(">2130/37%<");
  expect(table(html, "Fully diluted by holder")).toContain(">213/4%<");
  expect(table(html, "Fully diluted by holder")).toContain(">9/2%<");
  expect(table(html, "Fully diluted by class")).toContain(">100%<");
  expect(table(html, "Outstanding by class")).toMatch(
    /Bridge Preferred<\/bdi>.*?>0<\/td>/,
  );
  const reserves = table(html, "Plan reserves and unresolved positions");
  expect(reserves).toContain("Available plan reserve");
  expect(reserves).toContain(">450000<");
  const unpriced = table(
    html,
    "Unpriced convertibles excluded from share totals",
  );
  expect(unpriced).toContain(">200000 USD<");
  expect(unpriced).toContain(">800000 USD<");
  expect(html).not.toContain("Synthetic demo issuer.");
  expect(html).not.toContain("C-001");
  expect(html).not.toContain("25000000");
});

it("uses exact fractional equivalents and escapes duplicate holder and class labels", () => {
  const hostile = '<img src=x onerror="alert(1)"> & fictional';
  const html = render([
    issuer,
    { ...common, name: hostile },
    { ...preferred, name: hostile },
    holder("first-holder", hostile),
    holder("second-holder", hostile),
    stock("first-lot", "first-holder", "common", "10"),
    stock("second-lot", "second-holder", "preferred", "3"),
  ]);
  const normalized = table(html, "As-converted by holder");
  // 10 common plus 3 preferred at 3/2 common each gives 29/2 equivalents.
  expect(normalized).toContain(">9/2<");
  expect(normalized).toContain(">900/29%<");
  expect(normalized).toContain(">2000/29%<");
  expect(totals(html, "As-converted by holder")).toContain(">29/2<");
  expect(totals(html, "As-converted by class")).toContain(">29/2<");
  expect(normalized).toContain(">first-holder<");
  expect(normalized).toContain(">second-holder<");
  const native = table(html, "Outstanding by class");
  expect(native).toMatch(/>common<\/bdi>.*?>10<\/td>/);
  expect(native).toMatch(/>preferred<\/bdi>.*?>3<\/td>/);
  expect(html).toContain(
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; fictional",
  );
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("private-synthetic-certificate");
  expect(html).toContain(
    'role="region" aria-label="As-converted by holder" tabindex="0"',
  );
  expect(html).toContain('scope="col"');
  expect(html).toContain('scope="row"');
  expect(html).toContain('scope="rowgroup"');
  expect(normalized).toContain('aria-hidden="true"');
  expect(normalized).toContain('viewBox="0 0 2900 4"');
  expect(normalized).toContain('<rect width="900" height="4"');
  expect(html).not.toContain('style="');
});

it("withholds incomplete dilution totals while retaining known quantities and reasons", () => {
  const shares = "9007199254740993";
  const html = render([
    issuer,
    common,
    preferred,
    holder("fictional-holder"),
    stock("odd-lot", "fictional-holder", "common", shares),
    {
      id: "issue-unknown-warrant",
      object_type: "TX_WARRANT_ISSUANCE",
      security_id: "unknown-warrant",
      custom_id: "unknown-warrant",
      stakeholder_id: "fictional-holder",
      date: cutoff,
      security_law_exemptions: [],
      exercise_triggers: [],
      purchase_price: { amount: "1", currency: "USD" },
    },
    {
      id: "unallocated",
      object_type: "STOCK_PLAN",
      plan_name: "Fictional unallocated reserve",
      stock_class_ids: ["preferred", "common"],
      initial_shares_reserved: "5",
    },
  ]);
  expect(totals(html, "As-converted by holder")).toContain(`>${shares}<`);
  for (const axis of ["holder", "class"]) {
    const body = table(html, `Fully diluted by ${axis}`);
    expect(body).toContain("Unavailable");
    expect(body).not.toMatch(/>\d+(?:\/\d+)?%</);
    const footer = totals(html, `Fully diluted by ${axis}`);
    expect(footer).toContain(">Unavailable<");
    expect(footer).toContain(">Known subtotal<");
    expect(footer).toContain(`>${shares}<`);
  }
  const details = table(html, "Plan reserves and unresolved positions");
  expect(details).toContain(">Unknown<");
  expect(details).toContain(">unknown-warrant<");
  expect(details).toContain(">Unresolved stock class<");
  expect(details).toContain(">Available plan reserve<");
  expect(details).toContain(">5<");
  expect(details).toContain("Missing share quantity");
});

it("keeps holder amounts across incompatible reporting classes", () => {
  const html = render([
    issuer,
    { ...common, name: "Common A" },
    { ...common, id: "common-b", name: "Common B", default_id_prefix: "B-" },
    preferred,
    holder("mixed-holder"),
    holder("other-holder"),
    stock("mixed-preferred", "mixed-holder", "preferred", "3"),
    stock("mixed-common", "mixed-holder", "common-b", "2"),
    stock("other-preferred", "other-holder", "preferred", "4"),
    stock("other-common", "other-holder", "common-b", "7"),
  ]);

  for (const caption of ["As-converted by holder", "Fully diluted by holder"]) {
    const [mixed] = rowsWithLabel(html, caption, "mixed-holder");
    expect(mixed).toMatch(
      />9\/2<\/bdi><span[^>]*><bdi>Common A<\/bdi> equivalents/,
    );
    expect(mixed).toMatch(
      />2<\/bdi><span[^>]*><bdi>Common B<\/bdi> equivalents/,
    );
    expect(mixed).toContain(">common</bdi>");
    expect(mixed).toContain(">common-b</bdi>");
    expect(mixed).not.toMatch(/>[67]<\/bdi>/);
    expect(mixed).toContain(">Subtotal unavailable<");

    const [other] = rowsWithLabel(html, caption, "other-holder");
    expect(other).toMatch(
      />6<\/bdi><span[^>]*><bdi>Common A<\/bdi> equivalents/,
    );
    expect(other).toMatch(
      />7<\/bdi><span[^>]*><bdi>Common B<\/bdi> equivalents/,
    );
    expect(other).toContain(">Subtotal unavailable<");

    for (const row of [mixed, other]) {
      expect(row).toMatch(/>Unavailable<\/span><\/td><\/tr>/);
    }
    expect(totals(html, caption)).toContain(">Unavailable<");
    expect(table(html, caption)).not.toMatch(/>\d+(?:\/\d+)?%</);
  }
});

it("distinguishes record names from the synthetic labels on each axis", () => {
  const html = render([
    issuer,
    { ...common, name: "Unresolved stock class" },
    preferred,
    holder("reserve-named-holder", "Available plan reserve"),
    stock("holder-lot", "reserve-named-holder", "common", "3"),
    {
      id: "unallocated",
      object_type: "STOCK_PLAN",
      plan_name: "Fictional unallocated reserve",
      stock_class_ids: ["preferred", "common"],
      initial_shares_reserved: "5",
    },
  ]);

  const holders = rowsWithLabel(
    html,
    "Fully diluted by holder",
    "Available plan reserve",
  );
  expect(holders).toHaveLength(2);
  expect(holders[0]).toContain(">reserve-named-holder</bdi>");
  expect(holders[1]).toContain(">Available plan reserve</bdi></th>");

  const classes = rowsWithLabel(
    html,
    "Fully diluted by class",
    "Unresolved stock class",
  );
  expect(classes).toHaveLength(2);
  expect(classes[0]).toContain(">common</bdi>");
  expect(classes[1]).toContain(">Unresolved stock class</bdi></th>");
});

it("distinguishes normalized names, blank names and whitespace in IDs", () => {
  const singleSpaceId = "reserve holder";
  const doubleSpaceId = "reserve  holder";
  const literalEscapeId = "reserve\\u0020holder";
  const html = render([
    issuer,
    { ...common, name: " Class  A\t" },
    { ...preferred, name: "Class\nA" },
    { ...common, id: "blank-class", name: " \t ", default_id_prefix: "B-" },
    holder(singleSpaceId, " Available  plan reserve\t"),
    holder(doubleSpaceId, "Available plan\nreserve"),
    holder(literalEscapeId, "Available plan reserve"),
    holder("blank-holder", ""),
    holder("named-holder", "Unnamed  holder"),
    stock("first-reserve-lot", singleSpaceId, "common", "3"),
    stock("second-reserve-lot", doubleSpaceId, "preferred", "2"),
    stock("third-reserve-lot", literalEscapeId, "common", "1"),
    stock("blank-lot", "blank-holder", "blank-class", "1"),
    stock("named-lot", "named-holder", "blank-class", "1"),
    {
      id: "unallocated",
      object_type: "STOCK_PLAN",
      plan_name: "Fictional unallocated reserve",
      stock_class_ids: ["preferred", "common"],
      initial_shares_reserved: "5",
    },
  ]);

  const holderCaption = "Fully diluted by holder";
  const holders = rowsWithLabel(html, holderCaption, "Available plan reserve");
  expect(holders).toHaveLength(4);
  const holderRows = holders.join("");
  expect(holderRows).toContain(">reserve\\u0020holder</bdi>");
  expect(holderRows).toContain(">reserve\\u0020\\u0020holder</bdi>");
  expect(holderRows).toContain(">reserve\\\\u0020holder</bdi>");
  expect(holderRows).toContain(">Available plan reserve</bdi></th>");
  const unnamed = rowsWithLabel(html, holderCaption, "Unnamed holder");
  expect(unnamed).toHaveLength(2);
  expect(unnamed.join("")).toContain(">blank-holder</bdi>");
  expect(unnamed.join("")).toContain(">named-holder</bdi>");

  const classCaption = "Outstanding by class";
  const classes = rowsWithLabel(html, classCaption, "Class A");
  expect(classes).toHaveLength(2);
  expect(classes.join("")).toContain(">common</bdi>");
  expect(classes.join("")).toContain(">preferred</bdi>");
  const [blankClass] = rowsWithLabel(html, classCaption, "Unnamed stock class");
  expect(blankClass).toContain(">blank-class</bdi>");
});

it("renders normalized names with reversible holder and stock class IDs", () => {
  const rows = [
    {
      name: "Caf\u00e9",
      visibleName: "Café",
      idSuffix: "Caf\u00e9",
      visibleSuffix: "Caf\\u00e9",
    },
    {
      name: "Cafe\u0301",
      visibleName: "Café",
      idSuffix: "Cafe\u0301",
      visibleSuffix: "Cafe\\u0301",
    },
    {
      name: "Literal escape",
      visibleName: "Literal escape",
      idSuffix: "Caf\\u00e9",
      visibleSuffix: "Caf\\\\u00e9",
    },
    {
      name: "Invisible code units",
      visibleName: "Invisible code units",
      idSuffix: "hidden\u200b\u202e\u0007\u00a0\u{1f680}",
      visibleSuffix: "hidden\\u200b\\u202e\\u0007\\u00a0\\ud83d\\ude80",
    },
  ];
  const html = render([
    issuer,
    ...rows.flatMap(({ name, idSuffix }, index) => {
      const holderId = "holder-" + idSuffix;
      const classId = "class-" + idSuffix;
      return [
        holder(holderId, name),
        {
          ...common,
          id: classId,
          name,
          default_id_prefix: "C" + index + "-",
        },
        stock("unicode-" + index, holderId, classId, String(index + 1)),
      ];
    }),
  ]);

  for (const [view, scope] of [
    ["Gross issued", "rowgroup"],
    ["Outstanding", "rowgroup"],
    ["As-converted", "row"],
    ["Fully diluted", "row"],
  ]) {
    for (const axis of ["holder", "class"]) {
      const caption = view + " by " + axis;
      const groupedRows = (label: string) =>
        rowsWithLabel(html, caption, label).filter((row) =>
          row.startsWith(`<th scope="${scope}"`),
        );

      expect(groupedRows("Café")).toHaveLength(2);
      expect(groupedRows("Cafe\u0301")).toHaveLength(0);

      for (const { visibleName, visibleSuffix } of rows) {
        const id = axis + "-" + visibleSuffix;
        const matches = groupedRows(visibleName).filter(
          (row) =>
            row.split("</th>", 1)[0].includes('dir="ltr">' + id + "</bdi>"),
        );
        expect(matches).toHaveLength(1);
      }
    }
  }
});

it("distinguishes a valid empty cutoff from an unavailable table", () => {
  const empty = render([issuer]);
  expect(empty).toContain("No stock recorded as of this date.");
  expect(empty).toContain("No positions recorded as of this date.");
  expect(totals(empty, "Fully diluted by holder")).toContain(">0<");
  expect(empty).not.toContain(">0%<");

  const rejected = buildCapTable([], cutoff, "include-available-reserves");
  expect(rejected.ok).toBe(false);
  const unavailable = renderToStaticMarkup(<CapTableViews table={null} />);
  expect(unavailable).toContain(">Cap table unavailable.<");
  expect(unavailable).not.toContain("<table");
  expect(unavailable).not.toContain("issuer_count");
});
