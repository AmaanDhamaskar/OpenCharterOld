import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import {
  stockLegendField,
  type StockChoices,
} from "../../../lib/equity/successor-fields/contract";
import { SuccessorFields } from "./index";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: vi.fn(actual.useState) };
});

const choices: StockChoices = {
  holders: [
    { id: "holder-a", label: "Fictional <holder>" },
    { id: "holder-a\u200f", label: "Fictional <holder>" },
  ],
  classes: [
    { id: "class-a", label: "Fictional class" },
    { id: "class A", label: "Fictional class" },
    { id: "class  A", label: "Fictional class" },
    { id: "class-a\r\n", label: "Fictional class" },
  ],
  legends: [
    { id: "legend-a", label: "Fictional legend" },
    { id: 'legend "%22"\r\nA\u202e', label: "Fictional legend" },
  ],
  plans: [],
  vestingTerms: [],
};

function render(
  includeResult: boolean,
  allowBalance: boolean,
  includeBalance = false,
) {
  return renderToStaticMarkup(
    <form>
      <SuccessorFields
        eventDate="2024-02-29"
        choices={choices}
        includeResult={includeResult}
        allowBalance={allowBalance}
        initialIncludeBalance={includeBalance}
      />
    </form>,
  );
}

it("renders native labelled controls, the date and escaped distinct identities", () => {
  const html = render(true, false);
  expect(html).toContain("<legend>Resulting stock</legend>");
  expect(html).toContain("Event date 2024-02-29");
  expect(html).toMatch(
    /<label[^>]*>Issuance object ID<input[^>]*name="stock\.result\.id"[^>]*\/><\/label>/,
  );
  expect(html).toMatch(
    /<label[^>]*>Holder<select[^>]*name="stock\.result\.stakeholder_id"[^>]*required/,
  );
  expect(html).toContain("&quot;holder-a&quot; · Fictional &lt;holder&gt;");
  expect(html).toContain(
    "&quot;holder-a\\u{200f}&quot; · Fictional &lt;holder&gt;",
  );
  expect(html).toContain("&quot;class-a&quot; · Fictional class");
  expect(html).toContain("&quot;class\\u{20}A&quot; · Fictional class");
  expect(html).toContain("&quot;class\\u{20}\\u{20}A&quot; · Fictional class");
  expect(html).toContain("&quot;class-a\\r\\n&quot; · Fictional class");
  expect(html).toMatch(
    /<label[^>]*>Share quantity<input[^>]*inputMode="decimal"/i,
  );
  expect(html).toMatch(
    /<button[^>]*type="button"[^>]*>Add exemption<\/button>/,
  );
  expect(html).not.toContain('name="stock.result.date"');
  expect(html).not.toContain("Enter a retained stock balance");
});

it("labels multiline exemptions and renders multipart-safe legends", () => {
  vi.mocked(useState)
    .mockImplementationOnce(() => [false, vi.fn()])
    .mockImplementationOnce(() => [1, vi.fn()]);

  const html = render(true, false);
  for (const { id } of choices.legends) {
    expect(html).toContain(
      'type="checkbox" name="' + stockLegendField("result", id) + '"',
    );
  }
  expect(html).toMatch(
    /<label[^>]*>Description<textarea[^>]*name="stock\.result\.exemption\.0\.description"[^>]*required[^>]*><\/textarea><\/label>/,
  );
});

it("renders the optional balance independently of the result", () => {
  expect(render(true, true)).toContain("Enter a retained stock balance");
  expect(render(true, true)).not.toContain("stock.balance.id");

  const html = render(true, true, true);
  expect(html).toContain("<legend>Balance stock</legend>");
  expect(html).toMatch(
    /class="flex items-center gap-2"><input[^>]*type="checkbox"[^>]*checked=""/,
  );
  for (const slot of ["result", "balance"]) {
    for (const key of [
      "id",
      "security_id",
      "custom_id",
      "quantity",
      "price",
      "currency",
      "stakeholder_id",
      "stock_class_id",
    ])
      expect(html).toContain('name="stock.' + slot + "." + key + '"');
  }
  expect(html.match(/Event date 2024-02-29/g)).toHaveLength(2);

  expect(render(false, true, true)).not.toContain("stock.result.id");
  expect(render(false, true, true)).toContain("stock.balance.id");
});
