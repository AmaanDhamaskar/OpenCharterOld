import { expect, test, type Page } from "@playwright/test";
import type { AssistantSubmission } from "../../../apps/web/components/agent";

declare global {
  var assistantFixture: {
    requests(): {
      input: AssistantSubmission;
      aborted: boolean;
      reads: number;
      cancelled: boolean;
    }[];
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

async function chooseDocument(page: Page, question = "What does the agreement say?") {
  await choose(page, "Workspace", "Company record");
  await choose(page, "Request", "Find document evidence");
  await page.getByRole("textbox", { name: "Question" }).fill(question);
}

function requests(page: Page) {
  return page.evaluate(() => globalThis.assistantFixture.requests());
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

test("shows verified progress and exact document evidence with keyboard navigation", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await expect(page.getByRole("button", { name: "Send request" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Workspace" }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Workspace" })).toContainText(
    "Company record",
  );
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox", { name: "Request" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const question = page.getByRole("textbox", { name: "Question" });
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute("maxlength", "512");
  const submittedQuestion = "<b>Which clause applies?</b>";
  await question.fill(submittedQuestion);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Cancel request" })).toBeFocused();
  const status = page.getByRole("status");
  await expect(status).toHaveText("Sending request.");
  const [call] = await requests(page);
  expect(call.input).toEqual({
    workspace: "record",
    command: { task: "vault_read", output: "answer", question: submittedQuestion },
  });

  for (const [step, message] of [
    ["accepted", "Request accepted."],
    ["working", "Checking the records."],
    ["verifying", "Verifying the response."],
  ] as const) {
    await page.evaluate((step) => globalThis.assistantFixture.progress(0, step), step);
    await expect(status).toHaveText(message);
  }
  await page.evaluate(() => {
    globalThis.assistantFixture.result(0, "document");
    globalThis.assistantFixture.close(0);
  });

  await expect(status).toHaveText("Document answer ready.");
  const answer = page.getByRole("article", { name: "Document answer" });
  await expect(answer).toContainText('<img src=x onerror="alert(1)"> javascript:alert(1)');
  await expect(answer.locator("img, script, a")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send request" })).toBeFocused();
  await page.keyboard.press("Tab");
  const citation = answer.getByRole("button", { name: /Fictional services agreement/ });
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

test("cancels a final already buffered by the reader while it is waiting for EOF", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await chooseDocument(page);
  await page.getByRole("button", { name: "Send request" }).click();
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(1);
  await page.evaluate(() => globalThis.assistantFixture.progress(0, "accepted"));
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(2);
  await page.evaluate(() => globalThis.assistantFixture.result(0, "document"));
  // With a zero high water mark, pull three means the reader parsed the final
  // and is requesting another chunk. The fixture has withheld clean EOF.
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(3);
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel request" }).click();

  await expect(page.getByRole("status")).toHaveText("Request cancelled.");
  await expect(page.getByRole("button", { name: "Send request" })).toBeFocused();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    aborted: true,
    cancelled: true,
  });
  await expect(page.getByRole("article")).toHaveCount(0);

  await page.getByRole("button", { name: "Retry request" }).click();
  await expect(page.getByRole("button", { name: "Cancel request" })).toBeFocused();
  const [first, retry] = await requests(page);
  expect(retry.input).toEqual(first.input);
  await finish(page, 1, "missing");
  await expect(page.getByRole("status")).toHaveText("The answer is incomplete.");
  const incomplete = page.getByRole("article", { name: "Incomplete answer" });
  await expect(incomplete).toContainText("No excerpts are available");
  await expect(incomplete.getByRole("button")).toHaveCount(0);
});

test("discards interleaved bodies across workspace and identity changes", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html?deferred");
  await chooseDocument(page, "First session question");
  await page.getByRole("button", { name: "Send request" }).click();
  await choose(page, "Workspace", "Equity");
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveCount(0);
  expect((await requests(page))[0].aborted).toBe(true);
  await choose(page, "Request", "Outstanding shares");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.evaluate(() => globalThis.assistantFixture.deliver(1));
  await finish(page, 1, "ledger");
  await expect(page.getByRole("article", { name: "Capitalization answer" })).toContainText(
    "1,250,000",
  );

  await page.evaluate(() => {
    const mock = globalThis.assistantFixture;
    mock.progress(0, "accepted");
    mock.result(0, "document");
    mock.deliver(0);
  });
  await expect.poll(async () => (await requests(page))[0].cancelled).toBe(true);
  await expect(page.getByRole("status")).toHaveText("Capitalization answer ready.");
  await expect(page.getByText("Fictional services agreement")).toHaveCount(0);

  await page.getByRole("button", { name: "Switch identity" }).click();
  await expect(page.getByRole("combobox", { name: "Workspace" })).toContainText(
    "Choose a workspace",
  );
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("clears an active question and a buffered final on an identity change", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await chooseDocument(page, "Previous identity question");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(1);
  await page.evaluate(() => globalThis.assistantFixture.progress(0, "accepted"));
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(2);
  await page.evaluate(() => globalThis.assistantFixture.result(0, "document"));
  await expect.poll(async () => (await requests(page))[0]?.reads).toBe(3);

  await page.getByRole("button", { name: "Switch identity" }).click();
  await expect.poll(async () => (await requests(page))[0]).toMatchObject({
    aborted: true,
    cancelled: true,
  });
  await expect(page.getByRole("status")).toBeEmpty();
  await expect(page.getByRole("article")).toHaveCount(0);
  await choose(page, "Workspace", "Company record");
  await choose(page, "Request", "Find document evidence");
  await expect(page.getByRole("textbox", { name: "Question" })).toHaveValue("");
});

test("redacts malformed output, allows retry, and reports denied access", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Compliance");
  await choose(page, "Request", "Review the annual report obligation");
  const question = page.getByRole("textbox", { name: "Question" });
  await question.fill("   ");
  await expect(page.getByRole("button", { name: "Send request" })).toBeDisabled();
  await question.fill("What is the annual report deadline?");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.evaluate(() => globalThis.assistantFixture.malformed(0));
  await expect(page.getByRole("status")).toHaveText("The response could not be verified.");
  await expect(page.getByText("fake error")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);

  await page.getByRole("button", { name: "Retry request" }).click();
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
  await expect(page.getByRole("status")).toHaveText("Access denied.");
  await expect(page.getByRole("article", { name: "Request ended" })).toContainText(
    "You don’t have access",
  );
  await expect(page.getByRole("button", { name: "Retry request" })).toHaveCount(0);
});

test("bounds the time waiting for a transport and cancels a late body", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/assistant-panel.html?deferred");
  await chooseDocument(page);
  await page.getByRole("button", { name: "Send request" }).click();
  await page.clock.fastForward(60_001);
  await expect(page.getByRole("status")).toHaveText("The request timed out.");
  expect((await requests(page))[0].aborted).toBe(true);
  await page.evaluate(() => globalThis.assistantFixture.deliver(0));
  await expect.poll(async () => (await requests(page))[0].cancelled).toBe(true);
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("keeps a draft readable in compact layout and confirms simulator handoff", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Equity");
  await choose(page, "Request", "Draft financing assumptions");
  await page.getByRole("textbox", { name: "Question" }).fill("Draft a round for USD 1,200,000");
  await page.getByRole("button", { name: "Send request" }).click();
  await finish(page, 0, "draft");
  await expect(page.getByRole("status")).toHaveText("Financing draft ready.");
  const draft = page.getByRole("article", { name: "Financing assumptions" });
  await expect(draft).toHaveClass(/oc-draft/u);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const handoff = page.getByRole("button", { name: "Review simulator handoff" });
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

test("submits a closure proposal only after reviewing the selected effect", async ({
  page,
}) => {
  await page.goto("/assistant-panel.html");
  await choose(page, "Workspace", "Compliance");
  await choose(page, "Request", "Propose closing the annual report obligation");
  const review = page.getByRole("button", { name: "Review proposal" });
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Confirm closure proposal" });
  await expect(dialog).toContainText("Annual report · revision 7");
  await expect(dialog).toContainText("Fictional filing receipt · version 2");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  expect(await requests(page)).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  expect(await requests(page)).toHaveLength(0);

  await review.click();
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
  await expect(page.getByRole("status")).toHaveText("Proposal pending approval.");
  await expect(page.getByRole("article", { name: "Close an obligation" })).toContainText(
    "approvals inbox",
  );
  await expect(page.getByRole("button", { name: /^(approve|execute)$/iu })).toHaveCount(0);
});
