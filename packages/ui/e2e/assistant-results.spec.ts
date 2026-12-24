import { expect, test, type Page } from "@playwright/test";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hostile = '<img src=x onerror="alert(1)"> javascript:alert(1)';

const fixture = (result: string) => `/assistant-results.html?result=${result}`;

async function expectCitation(page: Page, locator: object) {
  const output = page.locator("#citation");
  const expected = JSON.stringify(locator);
  await expect(output).toHaveText(expected);
  expect(await output.textContent()).toBe(expected);
}

test("renders exact ledger fractions, basis and replay references", async ({
  page,
}) => {
  await page.goto(fixture("ledger"));
  const result = page.getByRole("article", { name: "Capitalization answer" });
  await expect(result.getByText("Cited answer")).toBeVisible();
  await expect(
    result.getByText("9,007,199,254,740,993/7 common-equivalent shares"),
  ).toBeVisible();
  await expect(result.getByText(hostile, { exact: true })).toBeVisible();
  await expect(result.getByText("14 Jan 2027")).toBeVisible();
  await expect(result.getByText("9223372036854775807")).toBeVisible();
  await expect(
    result.getByText("Answer source · Stock issuance", { exact: true }),
  ).toBeVisible();
  await expect(
    result.getByText("Replay source · Stock repurchase", { exact: true }),
  ).toBeVisible();
  await expect(result.locator("a, img, script")).toHaveCount(0);

  const line = result.getByRole("button", {
    name: "ID · Example stock issuance · Revision 9007199254740994, line 8",
  });
  await page.keyboard.press("Tab");
  await expect(line).toBeFocused();
  await page.keyboard.press("Enter");
  await expectCitation(page, {
    kind: "ledger_line",
    revision: "9223372036854775807",
    asOf: "2027-01-14",
    rowId: hostile,
    ocfId: "Example stock issuance",
    postedRevision: "9007199254740994",
    position: 8,
  });
});

for (const [name, heading, basisId, label] of [
  [
    "invisibleBasis",
    "Capitalization answer",
    "\u00a0",
    "ID code points (U+00A0)",
  ],
  [
    "invisibleBasisDraft",
    "Record summary",
    "\u00a0",
    "ID code points (U+00A0)",
  ],
  [
    "literalBasis",
    "Capitalization answer",
    "ID code points (U+00A0)",
    "ID · ID code points (U+00A0)",
  ],
  [
    "mixedBasisDraft",
    "Record summary",
    "A\u200bB",
    "ID code points (U+0041 U+200B U+0042)",
  ],
  [
    "spacedBasis",
    "Capitalization answer",
    " A  B ",
    "ID code points (U+0020 U+0041 U+0020 U+0020 U+0042 U+0020)",
  ],
]) {
  test(`identifies the exact ledger basis in ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${fixture(name)}&readonly`);
    const result = page.getByRole("article", { name: heading });
    const basis = `Common-equivalent shares · Class ${label}`;
    const line = `${label} · Revision 9007199254740994, line 8`;
    const longId = "o".repeat(256);
    const longLine = `ID · ${longId} · Revision 9007199254740994, line 9`;

    await expect(result.getByText(basis, { exact: true })).toBeVisible();
    await expect(result.getByText(line, { exact: true })).toBeVisible();
    await expect(result.getByText(longLine, { exact: true })).toBeVisible();
    await expect(
      result.getByText("29/2 common-equivalent shares"),
    ).toBeVisible();
    await expect(result.getByRole("button")).toHaveCount(0);
    await expect(result.getByRole("link")).toHaveCount(0);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBe(320);

    await page.goto(fixture(name));
    await expect(result.getByText(basis, { exact: true })).toBeVisible();
    const citation = result.getByRole("button", { name: line, exact: true });
    await page.keyboard.press("Tab");
    await expect(citation).toBeFocused();
    await page.keyboard.press("Enter");
    await expectCitation(page, {
      kind: "ledger_line",
      revision: "9223372036854775807",
      asOf: "2027-01-14",
      rowId: hostile,
      ocfId: basisId,
      postedRevision: "9007199254740994",
      position: 8,
    });
  });
}

const unicodeClassSources = [
  {
    ocfId: "caf\u00e9",
    label: "ID code points (U+0063 U+0061 U+0066 U+00E9)",
    rowId: hostile,
    position: 8,
  },
  {
    ocfId: "cafe\u0301",
    label: "ID code points (U+0063 U+0061 U+0066 U+0065 U+0301)",
    rowId: id(5),
    position: 9,
  },
].map((source) => ({
  ...source,
  name: `${source.label} · Revision 9007199254740994, line ${source.position}`,
}));

for (const [name, heading, basis] of [
  ["unicodeBasis", "Capitalization answer", unicodeClassSources[0]],
  ["unicodeBasisDraft", "Record summary", unicodeClassSources[1]],
] as const) {
  test(`distinguishes canonically equivalent class IDs in ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${fixture(name)}&readonly`);
    const result = page.getByRole("article", { name: heading });
    const basisValue = result.getByText(
      `Common-equivalent shares · Class ${basis.label}`,
      { exact: true },
    );
    await expect(basisValue).toBeVisible();
    for (const { name } of unicodeClassSources) {
      await expect(result.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(result.getByRole("button")).toHaveCount(0);
    await expect(result.getByRole("link")).toHaveCount(0);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(width).toBe(320);

    await page.goto(fixture(name));
    await expect(basisValue).toBeVisible();
    for (const { name, rowId, ocfId, position } of unicodeClassSources) {
      const citation = result.getByRole("button", { name, exact: true });
      await page.keyboard.press("Tab");
      await expect(citation).toBeFocused();
      await page.keyboard.press("Enter");
      await expectCitation(page, {
        kind: "ledger_line",
        revision: "9223372036854775807",
        asOf: "2027-01-14",
        rowId,
        ocfId,
        postedRevision: "9007199254740994",
        position,
      });
    }
  });
}

test("identifies the holder when both its label and ID are invisible", async ({
  page,
}) => {
  await page.goto(`${fixture("invisibleHolder")}&readonly`);
  const result = page.getByRole("article", { name: "Capitalization answer" });
  await expect(result.getByText("Holder", { exact: true })).toBeVisible();
  await expect(
    result.getByText("ID code points (U+2800 U+E0100)", { exact: true }),
  ).toBeVisible();
  await expect(result.getByRole("button")).toHaveCount(0);
});

test("opens the exact sparse span and shows reviewed values", async ({
  page,
}) => {
  await page.goto(fixture("vault"));
  const result = page.getByRole("article", { name: "Document answer" });
  const originals = result.getByRole("heading", { name: "Original excerpts" });
  await expect(originals).toBeVisible();
  const first = result.locator("blockquote").first();
  await expect(first).toContainText(hostile);
  await expect(first).toContainText("USD 1,000.00");
  await expect(result.getByText("USD 1100.25", { exact: true })).toBeVisible();
  await expect(
    result.getByText("Corrected in review", { exact: false }),
  ).toBeVisible();
  await expect(
    result.getByText("Confirmed in review", { exact: false }),
  ).toBeVisible();
  await expect(result.locator("a, img, script, iframe")).toHaveCount(0);

  const versionLabel = `${hostile} · Document version`;
  const sparseLocation = "Page 17 · Offset 30–32";
  const sparseSource = `${versionLabel} ${id(2)} · ${sparseLocation}`;
  const duplicateSource = `${versionLabel} ${id(13)} · ${sparseLocation}`;
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    result.getByRole("button", { name: sparseSource, exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Space");
  await expectCitation(page, {
    kind: "document_span",
    documentId: id(1),
    versionId: id(2),
    page: 17,
    start: 30,
    end: 32,
  });

  await result
    .getByRole("button", { name: duplicateSource, exact: true })
    .press("Enter");
  await expectCitation(page, {
    kind: "document_span",
    documentId: id(12),
    versionId: id(13),
    page: 17,
    start: 30,
    end: 32,
  });

  const reviewed = `${versionLabel} ${id(2)} · Page 1 · Offset 3–15`;
  await result.getByRole("button", { name: reviewed, exact: true }).click();
  await expectCitation(page, {
    kind: "document_span",
    documentId: id(1),
    versionId: id(2),
    page: 1,
    start: 3,
    end: 15,
  });

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${fixture("vault")}&readonly`);
  for (const name of [sparseSource, duplicateSource, reviewed]) {
    await expect(result.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(result.getByRole("button")).toHaveCount(0);
  await expect(result.getByRole("link")).toHaveCount(0);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);
});

test("identifies document versions when stored titles are invisible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${fixture("invisibleTitle")}&readonly`);
  const result = page.getByRole("article", { name: "Document answer" });
  const original = `Document version ${id(2)} · Page 1 · Offset 3–69`;
  const sparse = `Document version ${id(10)} · Page 17 · Offset 30–32`;
  const reviewed = `Document version ${id(2)} · Page 1 · Offset 3–15`;
  for (const [name, title] of [
    [original, "\u00a0"],
    [sparse, "\u200b"],
    [reviewed, "\u00a0"],
  ]) {
    const label = result.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    expect(await label.locator("bdi").first().textContent()).toBe(title);
  }
  await expect(result.getByRole("button")).toHaveCount(0);
  await expect(result.getByRole("link")).toHaveCount(0);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);

  await page.goto(fixture("invisibleTitle"));
  const originalButton = result.getByRole("button", { name: original });
  await expect(originalButton).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(originalButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expectCitation(page, {
    kind: "document_span",
    documentId: id(1),
    versionId: id(2),
    page: 1,
    start: 3,
    end: 69,
  });

  await result.getByRole("button", { name: reviewed }).press("Enter");
  await expectCitation(page, {
    kind: "document_span",
    documentId: id(1),
    versionId: id(2),
    page: 1,
    start: 3,
    end: 15,
  });
});

test("shows obligation status and opens the exact revision", async ({
  page,
}) => {
  await page.goto(fixture("obligations"));
  const result = page.getByRole("article", { name: "Obligations answer" });
  await expect(result.getByText("Open · Due 14 Jan 2027")).toBeVisible();
  await expect(result.getByText("Completed · Due 14 Jan 2027")).toBeVisible();
  await expect(result.locator("a, img, script")).toHaveCount(0);
  const source = `${hostile} · Obligation ${id(6)} · Revision 7`;
  const duplicateSource = `${hostile} · Obligation ${id(14)} · Revision 7`;
  await result.getByRole("button", { name: source, exact: true }).click();
  await expectCitation(page, {
    kind: "obligation",
    obligationId: id(6),
    revision: 7,
  });
  await result
    .getByRole("button", { name: duplicateSource, exact: true })
    .press("Enter");
  await expectCitation(page, {
    kind: "obligation",
    obligationId: id(14),
    revision: 7,
  });

  const invisibleTitleSource = `Obligation ${id(11)} · Revision 3`;
  await result.getByRole("button", { name: invisibleTitleSource }).click();
  await expectCitation(page, {
    kind: "obligation",
    obligationId: id(11),
    revision: 3,
  });

  await page.goto(`${fixture("obligations")}&readonly`);
  for (const name of [source, duplicateSource, invisibleTitleSource]) {
    await expect(result.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(result.getByRole("button")).toHaveCount(0);
  await expect(result.getByRole("link")).toHaveCount(0);

  await page.goto(fixture("empty"));
  await expect(
    page.getByText("No obligations were returned for this request."),
  ).toBeVisible();
  await expect(result.getByRole("button")).toHaveCount(0);
});

test("keeps partial evidence visible and explains gaps", async ({ page }) => {
  await page.goto(fixture("record"));
  const draft = page.getByRole("article", { name: "Record summary" });
  await expect(draft.getByText("Draft", { exact: true })).toBeVisible();
  await expect(draft).toHaveCSS("border-top-style", "dashed");
  await expect(
    draft.getByText("Capitalization evidence is unavailable."),
  ).toBeVisible();
  await expect(
    draft.getByText("The document search returned partial evidence."),
  ).toBeVisible();
  await expect(
    draft.getByRole("heading", { name: "Original excerpts" }),
  ).toBeVisible();

  await page.goto(fixture("ledgerDraft"));
  await expect(
    draft.getByText("Document excerpts are unavailable."),
  ).toBeVisible();
  await expect(
    draft.getByRole("heading", { name: "Ledger evidence" }),
  ).toBeVisible();

  await page.goto(fixture("partial"));
  const incomplete = page.getByRole("article", { name: "Incomplete answer" });
  await expect(
    incomplete.getByText("Incomplete", { exact: true }),
  ).toBeVisible();
  await expect(
    incomplete.getByText(
      "The available records cover only part of the request.",
    ),
  ).toBeVisible();
  await expect(
    incomplete.getByRole("heading", { name: "Reviewed terms" }),
  ).toBeVisible();

  for (const [name, message] of [
    ["missing", "The requested evidence was unavailable."],
    [
      "partialWithoutExcerpts",
      "The available records cover only part of the request.",
    ],
    ["unsupported", "The assistant couldn’t answer this request."],
  ]) {
    await page.goto(fixture(name));
    await expect(incomplete.getByText(message)).toBeVisible();
    await expect(
      incomplete.getByText("No excerpts are available for this answer."),
    ).toBeVisible();
    await expect(incomplete.getByRole("button")).toHaveCount(0);
  }
});

test("requires confirmation to hand off financing assumptions", async ({
  page,
}) => {
  await page.goto(fixture("financing"));
  const result = page.getByRole("article", { name: "Financing assumptions" });
  await expect(result.getByText("Draft", { exact: true })).toBeVisible();
  await expect(
    result.getByText(
      "Confirm these assumptions before continuing to the simulator.",
    ),
  ).toBeVisible();
  await expect(
    result.getByText("USD 9,007,199,254,740,993.000001"),
  ).toBeVisible();
  await expect(result.getByText("5.2500%", { exact: true })).toBeVisible();
  await expect(result.getByText("To be supplied")).toHaveCount(2);
  await expect(result.getByText("pre-money", { exact: true })).toBeVisible();
  await expect(result.getByText("post-money", { exact: true })).toBeVisible();

  const handoff = page.locator("#handoff");
  const trigger = result.getByRole("button", {
    name: "Review simulator handoff",
  });
  const dialog = page.getByRole("alertdialog", {
    name: "Confirm simulator handoff",
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(handoff).toBeEmpty();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(handoff).toBeEmpty();

  await trigger.click();
  await dialog
    .getByRole("button", { name: "Confirm and continue" })
    .press("Enter");
  await expect(handoff).toHaveText(
    JSON.stringify({
      cash: "9007199254740993.000001",
      valuation: null,
      valuationBasis: "pre-money",
      poolKind: "minimum",
      poolValue: "5.2500",
      poolTiming: "post-money",
      leadCash: null,
    }),
  );

  await page.goto(`${fixture("financing")}&readonly`);
  await expect(result.getByRole("button")).toHaveCount(0);
});

test("shows the pending proposal and both exact sources", async ({ page }) => {
  await page.goto(fixture("pending"));
  const proposal = page.getByRole("article", { name: "Close an obligation" });
  await expect(proposal.getByText("Pending approval")).toBeVisible();
  await expect(proposal.getByText(/would close the obligation/u)).toBeVisible();
  await expect(proposal.getByText(/approve it separately/u)).toBeVisible();
  await expect(
    proposal.getByText("2027-01-14 12:34:56.000001 UTC"),
  ).toBeVisible();
  await expect(
    proposal.getByText("2027-01-15 12:34:56.000001 UTC"),
  ).toBeVisible();
  const obligation = `Obligation ${id(6)} · Revision 7`;
  const evidence = `Evidence document version ${id(2)}`;
  await expect(proposal.getByRole("button")).toHaveCount(2);
  await proposal.getByRole("button", { name: obligation, exact: true }).click();
  await expectCitation(page, {
    kind: "obligation",
    obligationId: id(6),
    revision: 7,
  });
  await proposal.getByRole("button", { name: evidence, exact: true }).click();
  await expectCitation(page, {
    kind: "document_version",
    documentId: id(1),
    versionId: id(2),
  });

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${fixture("pending")}&readonly`);
  await expect(proposal.getByText(obligation, { exact: true })).toBeVisible();
  await expect(proposal.getByText(evidence, { exact: true })).toBeVisible();
  await expect(proposal.getByRole("button")).toHaveCount(0);
  await expect(proposal.getByRole("link")).toHaveCount(0);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);
});

test("shows only fixed failure messages", async ({ page }) => {
  for (const [name, message] of [
    ["denied", "You don’t have access to this request or its records."],
    ["cancelled", "The request was cancelled."],
    ["timeout", "The request took too long."],
    ["budget", "The model budget for this request was unavailable."],
    ["unavailable", "The assistant couldn’t complete this request."],
  ]) {
    await page.goto(fixture(name));
    const result = page.getByRole("article", { name: "Request ended" });
    await expect(result.getByText("No answer", { exact: true })).toBeVisible();
    await expect(result.getByText(message)).toBeVisible();
    await expect(result.getByRole("button")).toHaveCount(0);
  }
});

test("wraps maximum-length values in a compact panel", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(fixture("long"));

  const result = page.getByRole("article", { name: "Capitalization answer" });
  const amount = "99" + ",999".repeat(171);
  await expect(
    result.getByText(`${amount} shares`, { exact: true }),
  ).toBeVisible();
  await expect(result.getByText("a".repeat(256))).toBeVisible();
  await expect(result.getByRole("button")).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);
});
