import { expect, test, type Page } from "@playwright/test";

declare global {
  var assistantFixture: {
    requests(): {
      input: unknown;
      aborted: boolean;
      reads: number;
      cancelled: boolean;
    }[];
    resetCount(): number;
    sourceRequests(): { body: unknown; aborted: boolean }[];
    beginSource(): void;
    finishSource(): void;
    sourceResult(): Promise<unknown>;
    deliver(index: number): void;
    progress(index: number, step: "accepted" | "working" | "verifying"): void;
    result(index: number, name: string): void;
    malformed(index: number): void;
    close(index: number): void;
  };
}

async function choose(page: Page, field: string, option: string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function chooseDocument(
  page: Page,
  question = "What does the agreement say?",
) {
  await choose(page, "Workspace", "Company record");
  await choose(page, "Request", "Find document evidence");
  await questionField(page).fill(question);
}

function action(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function status(page: Page) {
  return page.getByRole("status");
}

function questionField(page: Page) {
  return page.getByRole("textbox", { name: "Question" });
}

function requests(page: Page) {
  return page.evaluate(() => globalThis.assistantFixture.requests());
}

async function wasCancelled(page: Page) {
  const [call] = await requests(page);
  return call?.aborted && call.cancelled;
}

async function finish(page: Page, index: number, name: string) {
  await page.evaluate(
    ({ index, name }) => {
      const mock = globalThis.assistantFixture;
      if (name !== "denied") mock.progress(index, "accepted");
      mock.result(index, name);
      mock.close(index);
    },
    { index, name },
  );
}

test("announces progress and opens exact evidence by keyboard", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await expect(action(page, "Send request")).toBeDisabled();
  await page.getByRole("combobox", { name: "Workspace" }).focus();
  await page.keyboard.press("ArrowDown");
  const recordChoice = page.getByRole("option", { name: "Company record" });
  await expect(recordChoice).toBeFocused();
  await page.keyboard.press("Enter");
  const workspace = page.getByRole("combobox", { name: "Workspace" });
  await expect(workspace).toContainText("Company record");
  await expect(workspace).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox", { name: "Request" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const documentChoice = page.getByRole("option", {
    name: "Find document evidence",
  });
  await expect(documentChoice).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Request" })).toBeFocused();
  await page.keyboard.press("Tab");
  const question = questionField(page);
  await expect(question).toBeFocused();
  const submittedQuestion = "<b>Which clause applies?</b>";
  await question.fill(submittedQuestion);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(action(page, "Cancel request")).toBeFocused();
  const progress = status(page);
  await expect(progress).toHaveText("Sending request.");
  const [call] = await requests(page);
  expect(call.input).toEqual({
    workspace: "record",
    command: {
      task: "vault_read",
      output: "answer",
      question: submittedQuestion,
    },
  });

  for (const [step, message] of [
    ["accepted", "Request accepted."],
    ["working", "Checking the records."],
    ["verifying", "Verifying the response."],
  ] as const) {
    await page.evaluate(
      (step) => globalThis.assistantFixture.progress(0, step),
      step,
    );
    await expect(progress).toHaveText(message);
  }
  await page.evaluate(() => {
    globalThis.assistantFixture.result(0, "document");
    globalThis.assistantFixture.close(0);
  });

  await expect(progress).toHaveText("Document answer ready.");
  const answer = page.getByRole("article", { name: "Document answer" });
  await expect(answer).toContainText(
    '<img src=x onerror="alert(1)"> javascript:alert(1)',
  );
  await expect(answer.locator("img, script, a")).toHaveCount(0);
  await expect(action(page, "Send request")).toBeFocused();
  await page.keyboard.press("Tab");
  const citation = answer.getByRole("button", {
    name: /Fictional services agreement/,
  });
  await expect(citation).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#citation")).toHaveText(
    JSON.stringify({
      kind: "document_span",
      documentId: "00000000-0000-4000-8000-000000000001",
      versionId: "00000000-0000-4000-8000-000000000002",
      page: 2,
      start: 11,
      end: 11 + '<img src=x onerror="alert(1)"> javascript:alert(1)'.length,
    }),
  );
});

for (const { workspace, request, task, limit } of [
  {
    workspace: "Company record",
    request: "Find document evidence",
    task: "vault_read",
    limit: 512,
  },
  {
    workspace: "Equity",
    request: "Draft financing assumptions",
    task: "equity_simulation",
    limit: 600,
  },
  {
    workspace: "Compliance",
    request: "Review the annual report obligation",
    task: "compliance_obligations",
    limit: 512,
  },
]) {
  test(`keeps the full question at the ${task} Unicode limit`, async ({
    page,
  }) => {
    await page.goto("/assistant-panel.html");
    await choose(page, "Workspace", workspace);
    await choose(page, "Request", request);
    const question = questionField(page);
    const send = action(page, "Send request");
    const atLimit = "🧪".repeat(limit - 1) + "?";
    const overLimit = atLimit + "🧪";

    await question.fill(overLimit);
    await expect(question).toHaveValue(overLimit);
    await expect(question).toHaveAttribute("aria-invalid", "true");
    const feedback = page.getByText(`Use at most ${limit} Unicode characters.`);
    await expect(feedback).toBeVisible();
    await expect(feedback).toHaveAttribute("aria-live", "polite");
    await expect(question).toHaveAttribute(
      "aria-describedby",
      (await feedback.getAttribute("id")) ?? "",
    );
    await expect(send).toBeDisabled();
    expect(await requests(page)).toHaveLength(0);

    await question.fill(atLimit);
    await expect(question).toHaveValue(atLimit);
    await expect(question).not.toHaveAttribute("aria-invalid");
    await expect(feedback).toHaveCount(0);
    await send.click();
    expect((await requests(page))[0].input).toMatchObject({
      command: { task, question: atLimit },
    });
  });
}

test("cancels a buffered result while awaiting EOF", async ({ page }) => {
  await page.goto("/assistant-panel.html");
  await chooseDocument(page);
  await action(page, "Send request").click();
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(1);
  await page.evaluate(() => {
    globalThis.assistantFixture.progress(0, "accepted");
  });
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(2);
  await page.evaluate(() => globalThis.assistantFixture.result(0, "document"));
  // With a zero high water mark, pull three means the reader parsed the final
  // and is requesting another chunk. The fixture has withheld clean EOF.
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(3);
  await expect(page.getByRole("article")).toHaveCount(0);
  await action(page, "Cancel request").click();

  await expect(status(page)).toHaveText("Request cancelled.");
  await expect(action(page, "Send request")).toBeFocused();
  await expect.poll(() => wasCancelled(page)).toBe(true);
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(await requests(page)).toHaveLength(1);

  await action(page, "Retry request").click();
  await expect(action(page, "Cancel request")).toBeFocused();
  const [first, retry] = await requests(page);
  expect(retry.input).toEqual(first.input);
  await finish(page, 1, "missing");
  await expect(status(page)).toHaveText("The answer is incomplete.");
  const incomplete = page.getByRole("article", { name: "Incomplete answer" });
  await expect(incomplete).toContainText("No excerpts are available");
  await expect(incomplete.getByRole("button")).toHaveCount(0);
});

test("discards a response from the previous workspace", async ({ page }) => {
  await page.goto("/assistant-panel.html?deferred");
  await chooseDocument(page, "First session question");
  await action(page, "Send request").click();
  await choose(page, "Workspace", "Equity");
  await expect(questionField(page)).toHaveCount(0);
  expect((await requests(page))[0].aborted).toBe(true);
  await choose(page, "Request", "Outstanding shares");
  await action(page, "Send request").click();
  await page.evaluate(() => globalThis.assistantFixture.deliver(1));
  await finish(page, 1, "ledger");
  const capitalization = page.getByRole("article", {
    name: "Capitalization answer",
  });
  await expect(capitalization).toContainText("1,250,000");

  await page.evaluate(() => {
    const mock = globalThis.assistantFixture;
    mock.progress(0, "accepted");
    mock.result(0, "document");
    mock.deliver(0);
  });
  await expect.poll(() => wasCancelled(page)).toBe(true);
  await expect(status(page)).toHaveText("Capitalization answer ready.");
  await expect(page.getByText("Fictional services agreement")).toHaveCount(0);

  await page.getByRole("button", { name: "Switch identity" }).click();
  await expect(page.getByRole("combobox", { name: "Workspace" })).toContainText(
    "Choose a workspace",
  );
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("clears the question and buffered result on identity change", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await chooseDocument(page, "Previous identity question");
  await action(page, "Send request").click();
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(1);
  await page.evaluate(() => {
    globalThis.assistantFixture.progress(0, "accepted");
  });
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(2);
  await page.evaluate(() => globalThis.assistantFixture.result(0, "document"));
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(3);

  await page.getByRole("button", { name: "Switch identity" }).click();
  await expect.poll(() => wasCancelled(page)).toBe(true);
  await expect(status(page)).toBeEmpty();
  await expect(page.getByRole("article")).toHaveCount(0);
  await choose(page, "Workspace", "Company record");
  await choose(page, "Request", "Find document evidence");
  await expect(questionField(page)).toHaveValue("");
});

for (const change of ["editing the question", "switching identity"]) {
  test(`clears the source reference when ${change}`, async ({ page }) => {
    await page.goto("/assistant-panel.html?browser");
    await chooseDocument(page);
    await action(page, "Send request").click();
    await finish(page, 0, "document");
    await expect(status(page)).toHaveText("Document answer ready.");

    const sourceRequests = () =>
      page.evaluate(() => globalThis.assistantFixture.sourceRequests());
    await page.evaluate(() => globalThis.assistantFixture.beginSource());
    const quote = '<img src=x onerror="alert(1)"> javascript:alert(1)';
    expect(await sourceRequests()).toEqual([
      {
        body: {
          reference: "a".repeat(43),
          locator: {
            kind: "document_span",
            documentId: "00000000-0000-4000-8000-000000000001",
            versionId: "00000000-0000-4000-8000-000000000002",
            page: 2,
            start: 11,
            end: 11 + quote.length,
          },
        },
        aborted: false,
      },
    ]);

    if (change === "editing the question") {
      await questionField(page).fill("What else does the agreement say?");
    } else {
      await action(page, "Switch identity").click();
    }
    await expect(status(page)).toBeEmpty();
    await expect(page.getByRole("article")).toHaveCount(0);
    expect(await sourceRequests()).toEqual([
      expect.objectContaining({ aborted: true }),
    ]);

    await page.evaluate(() => globalThis.assistantFixture.finishSource());
    expect(
      await page.evaluate(() => globalThis.assistantFixture.sourceResult()),
    ).toBeNull();
    await page.evaluate(() => globalThis.assistantFixture.beginSource());
    expect(await sourceRequests()).toHaveLength(1);
    expect(
      await page.evaluate(() => globalThis.assistantFixture.sourceResult()),
    ).toBeNull();
  });
}

test("resets the browser transport when cancelling before EOF", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html?browser");
  await chooseDocument(page);
  await action(page, "Send request").click();
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(1);
  await page.evaluate(() =>
    globalThis.assistantFixture.progress(0, "accepted"),
  );
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(2);
  await page.evaluate(() => globalThis.assistantFixture.result(0, "document"));
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(3);

  const resetCount = () =>
    page.evaluate(() => globalThis.assistantFixture.resetCount());
  const beforeCancel = await resetCount();
  await action(page, "Cancel request").click();
  await expect(status(page)).toHaveText("Request cancelled.");
  expect(await resetCount()).toBe(beforeCancel + 1);
  await expect.poll(() => wasCancelled(page)).toBe(true);
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.evaluate(() => globalThis.assistantFixture.beginSource());
  expect(
    await page.evaluate(() => globalThis.assistantFixture.sourceRequests()),
  ).toHaveLength(0);
  expect(
    await page.evaluate(() => globalThis.assistantFixture.sourceResult()),
  ).toBeNull();
});

test("redacts malformed output and announces access denial", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Compliance");
  await choose(page, "Request", "Review the annual report obligation");
  const question = questionField(page);
  await question.fill("   ");
  await expect(question).toHaveAttribute("aria-invalid", "true");
  const feedback = page.getByText("Enter a question.", { exact: true });
  await expect(feedback).toBeVisible();
  await expect(question).toHaveAttribute(
    "aria-describedby",
    (await feedback.getAttribute("id")) ?? "",
  );
  await expect(action(page, "Send request")).toBeDisabled();
  expect(await requests(page)).toHaveLength(0);
  await question.fill("What is the annual report deadline?");
  await action(page, "Send request").click();
  await page.evaluate(() => globalThis.assistantFixture.malformed(0));
  await expect(status(page)).toHaveText("The response could not be verified.");
  await expect(page.getByText("fake error")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);

  await action(page, "Retry request").click();
  expect((await requests(page))[1].input).toEqual({
    workspace: "compliance",
    command: {
      task: "compliance_obligations",
      question: "What is the annual report deadline?",
    },
    complianceSelection: {
      kind: "exact",
      obligationId: "00000000-0000-4000-8000-000000000003",
      revision: 7,
      status: "open",
    },
  });
  await finish(page, 1, "denied");
  await expect(status(page)).toHaveText("Access denied.");
  const denied = page.getByRole("article", { name: "Request ended" });
  await expect(denied).toContainText("You don’t have access");
  await expect(action(page, "Retry request")).toHaveCount(0);
});

test("expires the transport and cancels any late body", async ({ page }) => {
  await page.clock.install();
  await page.goto("/assistant-panel.html?deferred");
  await chooseDocument(page);
  await action(page, "Send request").click();
  await page.clock.fastForward(60_001);
  await expect(status(page)).toHaveText("The request timed out.");
  expect((await requests(page))[0].aborted).toBe(true);
  await page.evaluate(() => globalThis.assistantFixture.deliver(0));
  await expect.poll(() => wasCancelled(page)).toBe(true);
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("keeps a compact draft readable before simulator handoff", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Equity");
  await choose(page, "Request", "Draft financing assumptions");
  await questionField(page).fill("Draft a round for USD 1,200,000");
  await action(page, "Send request").click();
  await finish(page, 0, "draft");
  await expect(status(page)).toHaveText("Financing draft ready.");
  const draft = page.getByRole("article", { name: "Financing assumptions" });
  await expect(draft).toHaveClass(/oc-draft/u);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);
  const handoff = action(page, "Review simulator handoff");
  await expect(handoff).toHaveCSS("transition-duration", "0s");
  await handoff.click();
  const dialog = page.getByRole("alertdialog", {
    name: "Confirm simulator handoff",
  });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(page.locator("#handoff")).toBeEmpty();
  await dialog.getByRole("button", { name: "Confirm and continue" }).click();
  await expect(page.locator("#handoff")).toContainText('"cash":"1200000"');
  await expect(handoff).toBeFocused();
});

test("confirms exact closure targets when their display labels match", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Compliance");
  await choose(
    page,
    "Request",
    "Propose closing the other annual report obligation",
  );
  const review = page.getByRole("button", { name: "Review proposal" });
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Confirm closure proposal" });
  await expect(dialog).toContainText("Annual report");
  await expect(dialog).toContainText(
    "Obligation ID 00000000-0000-4000-8000-000000000006",
  );
  await expect(dialog).toContainText("Obligation revision 7");
  await expect(dialog).toContainText("Fictional filing receipt");
  await expect(dialog).toContainText(
    "Evidence document ID 00000000-0000-4000-8000-000000000007",
  );
  await expect(dialog).toContainText(
    "Evidence version ID 00000000-0000-4000-8000-000000000008",
  );
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  expect(await requests(page)).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  expect(await requests(page)).toHaveLength(0);

  await choose(page, "Request", "Propose closing the annual report obligation");
  await review.click();
  await expect(dialog).toContainText("Annual report");
  await expect(dialog).toContainText(
    "Obligation ID 00000000-0000-4000-8000-000000000003",
  );
  await expect(dialog).toContainText("Obligation revision 7");
  await expect(dialog).toContainText("Fictional filing receipt");
  await expect(dialog).toContainText(
    "Evidence document ID 00000000-0000-4000-8000-000000000001",
  );
  await expect(dialog).toContainText(
    "Evidence version ID 00000000-0000-4000-8000-000000000002",
  );
  await dialog.getByRole("button", { name: "Submit proposal" }).click();
  expect((await requests(page))[0].input).toEqual({
    workspace: "compliance",
    command: {
      task: "compliance_close",
      obligationId: "00000000-0000-4000-8000-000000000003",
      obligationRevision: 7,
      evidence: {
        document_id: "00000000-0000-4000-8000-000000000001",
        document_version_id: "00000000-0000-4000-8000-000000000002",
      },
    },
  });
  await finish(page, 0, "pending");
  await expect(status(page)).toHaveText("Proposal pending approval.");
  const pending = page.getByRole("article", { name: "Close an obligation" });
  await expect(pending).toContainText("approvals inbox");
  await expect(
    page.getByRole("button", { name: /^(approve|execute)$/iu }),
  ).toHaveCount(0);
});
