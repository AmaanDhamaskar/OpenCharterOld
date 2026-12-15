import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ConvertibleFields } from "./index";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: vi.fn(actual.useState) };
});

const classChoices = [
  { id: "stock-a", label: "Fictional preferred" },
  { id: "stock-b", label: "Fictional preferred" },
];

function expectLabel(html: string, label: string, name: string, tag: string) {
  const id = [...html.matchAll(/<label for="([^"]+)">([^<]+)<\/label>/gu)].find(
    ([, , text]) => text === label,
  )?.[1];
  expect(id).toBeDefined();
  const controls = html.match(new RegExp("<" + tag + "\\b[^>]*>", "gu"));
  expect(
    controls?.some(
      (control) =>
        control.includes('id="' + id + '"') &&
        control.includes('name="convertible.' + name + '"'),
    ),
  ).toBe(true);
}

it("labels native SAFE fields and distinguishes equal class labels", () => {
  const html = renderToStaticMarkup(
    <ConvertibleFields kind="safe" classChoices={classChoices} />,
  );
  expect(html).toContain("<legend>SAFE terms</legend>");
  expectLabel(html, "Investment amount", "amount", "input");
  expectLabel(html, "Currency (three uppercase letters)", "currency", "input");
  expectLabel(html, "Seniority (1 is highest)", "seniority", "input");
  expectLabel(html, "Number of conversion rights", "rights", "select");
  expectLabel(html, "Conversion trigger", "right.0.trigger", "select");
  expectLabel(html, "Conversion target", "right.0.target", "select");
  expectLabel(
    html,
    "Trigger description (optional)",
    "right.0.description",
    "textarea",
  );
  expectLabel(
    html,
    "Capitalization definition (optional)",
    "right.0.capitalization",
    "textarea",
  );
  expectLabel(html, "Most favored nation (MFN)", "right.0.mfn", "select");
  expectLabel(
    html,
    "SAFE cap timing (required with a cap)",
    "right.0.timing",
    "select",
  );
  expectLabel(
    html,
    "Valuation cap in investment currency (optional)",
    "right.0.cap",
    "input",
  );
  expectLabel(
    html,
    "Conversion discount as a decimal fraction (optional)",
    "right.0.discount",
    "input",
  );
  expect(html).toContain('value="future">Future-round stock</option>');
  for (const id of ["stock-a", "stock-b"]) {
    const escaped = "&quot;" + id + "&quot;";
    expect(html).toContain('value="class:' + escaped + '"');
    expect(html).toContain("Fictional preferred · " + escaped + "</option>");
  }
  expect(html).toContain('<option value="" selected="">Select</option>');
  expect(html).not.toContain('name="convertible.right.0.dayCount"');
  expect(html).not.toMatch(/<form\b|href=|type="submit"/u);
});

it.each(["AUTOMATIC_ON_CONDITION", "ELECTIVE_ON_CONDITION"])(
  "labels the multiline trigger condition for %s",
  (trigger) => {
    vi.mocked(useState)
      .mockImplementationOnce(() => ["1", vi.fn()])
      .mockImplementationOnce(() => [trigger, vi.fn()]);

    const html = renderToStaticMarkup(
      <ConvertibleFields kind="safe" classChoices={classChoices} />,
    );
    expectLabel(html, "Trigger condition", "right.0.condition", "textarea");
  },
);

it("labels note accrual choices and leaves the schedule unselected", () => {
  const html = renderToStaticMarkup(
    <ConvertibleFields kind="note" classChoices={[]} />,
  );
  expect(html).toContain("<legend>Convertible note terms</legend>");
  expect(html).toContain("<legend>Note interest</legend>");
  expectLabel(html, "Principal amount", "amount", "input");
  expectLabel(html, "Day count convention", "right.0.dayCount", "select");
  expectLabel(html, "Interest payout", "right.0.payout", "select");
  expectLabel(html, "Interest accrual period", "right.0.accrual", "select");
  expectLabel(html, "Interest compounding", "right.0.compounding", "select");
  expectLabel(
    html,
    "Number of interest rate periods",
    "right.0.periods",
    "select",
  );
  expect(html).toContain('value="ACTUAL_365">Actual/365</option>');
  expect(html).toContain('value="ACTUAL_360">Actual/360</option>');
  expect(html).toContain('value="0">No rate periods</option>');
  expect(html).not.toContain('value="0" selected');
  expect(html).not.toContain('name="convertible.right.0.timing"');
});

it("escapes class identities in both the option labels and values", () => {
  const html = renderToStaticMarkup(
    <ConvertibleFields
      kind="safe"
      classChoices={[
        { id: "Class A", label: "Fictional preferred" },
        { id: "Class  A", label: "Fictional preferred" },
        { id: "Class\r\n\u0000A", label: "Fictional preferred" },
      ]}
    />,
  );
  for (const identity of [
    "Class\\u0020A",
    "Class\\u0020\\u0020A",
    "Class\\r\\n\\u0000A",
  ]) {
    const escaped = "&quot;" + identity + "&quot;";
    expect(html).toContain('value="class:' + escaped + '"');
    expect(html).toContain("Fictional preferred · " + escaped + "</option>");
  }
});
