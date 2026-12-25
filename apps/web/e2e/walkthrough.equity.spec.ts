import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  buildCapTable,
  decodeOcfPackage,
  type OcfPackage,
  type OcfPackageFileInput,
} from "@opencharter/equity/server";
import lumen from "../../../packages/equity/test/golden/lumen-labs-cap-totals.json";
import { expectAssistantReply } from "./assistant-response.fixture";
import { expect, signIn, test } from "./auth.fixture";
import { readStoredOcfArchive } from "./ocf-archive-fixture";

const fixtureDirectory = "packages/equity/test/fixtures/lumen-labs-ocf";

function checkedPackage(files: readonly OcfPackageFileInput[]) {
  // Checks every file and object against the pinned offline OCF schemas.
  const result = decodeOcfPackage(files);
  if (!result.ok)
    throw new Error(`Invalid walkthrough package: ${result.code}`);
  expect(result.value.manifest.ocf_version).toBe("1.2.1");
  expect(result.value.files.length + 1).toBe(files.length);
  return result.value;
}

function byId(objects: OcfPackage["objects"]) {
  // Keep all payload fields and nested array order, including decimal strings.
  return Object.fromEntries(objects.map((object) => [object.id, object]));
}

function capTable(objects: OcfPackage["objects"]) {
  const result = buildCapTable(
    objects,
    lumen.asOf,
    "include-available-reserves",
  );
  if (!result.ok) throw new Error(`Could not replay Lumen: ${result.code}`);
  return result.value;
}

function workflow(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Equity sections" })
    .getByRole("link", { name, exact: true });
}

async function submitImport(
  page: Page,
  files: readonly OcfPackageFileInput[],
  manifestName: string,
) {
  await page.goto("/equity");
  await expect(
    page.getByText("No equity records", { exact: true }),
  ).toBeVisible();
  await workflow(page, "Import OCF").press("Enter");
  await expect(page).toHaveURL("/equity/import");

  const selections = files.map(({ name, bytes }) => ({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(bytes),
  }));
  const manifest = selections.find(({ name }) => name === manifestName);
  if (!manifest) throw new Error("The walkthrough manifest is missing.");
  await page.getByLabel("Manifest JSON file").setInputFiles(manifest);
  await page
    .getByLabel("Sibling JSON files")
    .setInputFiles(selections.filter(({ name }) => name !== manifestName));
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const recorded = page.getByText(/Import proposal recorded/u);
  await expect(recorded).toBeVisible({ timeout: 45_000 });
  const requestId = await recorded.locator("span").textContent();
  if (!requestId || !/^[a-f0-9-]{36}$/u.test(requestId))
    throw new Error("The import request was missing its ID.");
  return requestId;
}

async function approveImport(page: Page, requestId: string) {
  await page.goto("/equity");
  await workflow(page, "Review postings").press("Enter");
  await expect(page).toHaveURL("/equity/review");
  await page
    .getByRole("button", { name: `Review request ${requestId}`, exact: true })
    .press("Enter");
  const review = page.getByRole("region", { name: "Posting review result" });
  await expect(
    review.getByRole("heading", { name: "Ledger consequences" }),
  ).toBeVisible();
  await page.getByRole("radio", { name: /Approve and post/u }).check();
  await page.getByRole("button", { name: "Confirm decision" }).press("Enter");
  await expect(
    page.getByText("Posting confirmed. Ledger revision 1.", { exact: true }),
  ).toBeVisible({ timeout: 40_000 });
}

test.use({ acceptDownloads: true });

test("round-trips Lumen through two approved Equity imports", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(180_000);
  const names = await readdir(fixtureDirectory);
  const input = await Promise.all(
    names.map(async (name) => ({
      name,
      bytes: await readFile(join(fixtureDirectory, name)),
    })),
  );
  const source = checkedPackage(input);
  const { ocf_version, issuer, as_of, generated_at, comments } =
    source.manifest;
  const metadata = { ocf_version, issuer, as_of, generated_at, comments };
  const expectedObjects = byId(source.objects);
  const expectedCap = capTable(source.objects);
  expect(as_of).toBe(lumen.asOf);
  expect(expectedCap.fullyDiluted.total).toMatchObject({
    kind: "complete",
    equivalent: lumen.fullyDilutedShares,
  });
  for (const [axis, expected] of [
    [expectedCap.outstanding.byClass, lumen.outstandingByClass],
    [expectedCap.outstanding.byHolder, lumen.commonByHolder],
  ] as const) {
    expect(
      Object.fromEntries(axis.map(({ id, shares }) => [id, shares])),
    ).toEqual(expected);
  }
  expect(expectedCap.plans).toMatchObject({
    ok: true,
    value: [
      { authorized: lumen.plan.authorized, available: lumen.plan.available },
    ],
  });

  const original = await createCompany("Fictional Lumen Equity Import");
  const destination = await createCompany("Fictional Lumen Equity Reimport");
  const originalAdmin = await createUser({
    companyId: original,
    role: "admin",
    workspaceScopes: [],
  });
  const destinationAdmin = await createUser({
    companyId: destination,
    role: "admin",
    workspaceScopes: [],
  });

  function postedObjects(companyId: string): OcfPackage["objects"] {
    return JSON.parse(
      authEnvironment.query(`
        select coalesce(jsonb_agg(payload order by ocf_id), '[]'::jsonb)
        from public.ocf_objects where company_id = '${companyId}';
      `),
    ) as OcfPackage["objects"];
  }

  function postingCount(companyId: string) {
    return authEnvironment.query(`
      select count(*) from public.equity_postings where company_id = '${companyId}';
    `);
  }

  await signIn(page, originalAdmin);
  expect(postedObjects(original)).toEqual([]);
  const agent = page.getByRole("button", { name: "Agent", exact: true });
  const assistant = page.getByRole("region", { name: "Agent panel" });
  const workspace = assistant.getByRole("combobox", { name: "Workspace" });
  const request = assistant.getByRole("combobox", { name: "Request" });
  await agent.click();
  await workspace.click();
  await page
    .getByRole("option", { name: "Company record", exact: true })
    .click();
  await request.click();
  await expect(page.getByRole("option")).toHaveText([
    "Find document evidence",
    "Draft a record summary",
  ]);
  await page
    .getByRole("option", { name: "Find document evidence", exact: true })
    .click();
  await workspace.click();
  await page.getByRole("option", { name: "Equity", exact: true }).click();
  await request.click();
  await page
    .getByRole("option", { name: "How many shares are outstanding?" })
    .click();
  await expect(
    assistant.getByRole("button", { name: "Send request" }),
  ).toBeEnabled();
  await assistant.getByRole("button", { name: "Close assistant" }).click();

  const firstRequest = await submitImport(page, input, source.manifestName);
  expect(postingCount(original)).toBe("0");
  expect(postedObjects(original)).toEqual([]);
  await approveImport(page, firstRequest);
  const originalObjects = postedObjects(original);
  expect(byId(originalObjects)).toEqual(expectedObjects);
  expect(capTable(originalObjects)).toEqual(expectedCap);

  await agent.click();
  await workspace.click();
  await page.getByRole("option", { name: "Equity", exact: true }).click();
  await request.click();
  await page
    .getByRole("option", { name: "How many shares are outstanding?" })
    .click();
  const submitted = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/agent",
  );
  await assistant.getByRole("button", { name: "Send request" }).click();
  await expectAssistantReply(await submitted, "ledger_answer", () =>
    authEnvironment.query(`
      select coalesce(string_agg(r.task || '=' || r.status || ', journal=' || (
        select count(*) from opencharter_private.agent_run_events as e
        where e.company_id = r.company_id and e.run_id = r.id
      )::text, '; ' order by r.task, r.status), 'no registered run')
      from opencharter_private.agent_runs as r
      where r.company_id = '${original}' and r.actor_id = '${originalAdmin.id}';
    `),
  );
  await expect(assistant.getByRole("status")).toHaveText(
    "Capitalization answer ready.",
    { timeout: 35_000 },
  );
  const answer = assistant.getByRole("article", {
    name: "Capitalization answer",
  });
  await expect(answer).toContainText("9,250,000 shares", { timeout: 35_000 });
  const ocfId = "lumen-tx-issue-founder-a-balance";
  const posting = JSON.parse(
    authEnvironment.query(`
      select jsonb_build_object('id', id, 'position', position, 'payload', payload)
      from public.ocf_objects
      where company_id = '${original}' and ocf_id = '${ocfId}';
    `),
  ) as { id: string; position: number; payload: unknown };
  const citation = answer.getByRole("button", {
    name: new RegExp(`${ocfId} · Revision 1, line ${posting.position}`, "u"),
  });
  await citation.press("Enter");
  const sourceRecord = page.getByRole("dialog", { name: "Assistant source" });
  await expect(
    sourceRecord.getByText(posting.id, { exact: true }),
  ).toBeVisible();
  const payload = await sourceRecord
    .getByLabel("Posted OCF record")
    .textContent();
  expect(JSON.parse(payload ?? "null") as unknown).toEqual(posting.payload);
  await sourceRecord.getByRole("button", { name: "Back to assistant" }).click();
  await expect(citation).toBeFocused();
  await assistant.getByRole("button", { name: "Close assistant" }).click();

  await page.goto(`/equity?asOf=${lumen.asOf}`);
  await workflow(page, "Equity downloads").press("Enter");
  await expect(page).toHaveURL("/equity/download");
  const pendingDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download OCF package" })
    .press("Enter");
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe("equity-ocf.zip");
  const path = await download.path();
  let archive: Buffer;
  try {
    archive = await readFile(path);
  } finally {
    await download.delete();
  }
  await expect(readFile(path)).rejects.toHaveProperty("code", "ENOENT");
  const entries = readStoredOcfArchive(archive);
  const exported = checkedPackage(entries);
  expect(exported.manifest).toMatchObject(metadata);
  expect(byId(exported.objects)).toEqual(expectedObjects);
  expect(capTable(exported.objects)).toEqual(expectedCap);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, destinationAdmin);
  const secondRequest = await submitImport(
    page,
    entries,
    exported.manifestName,
  );
  expect(secondRequest).not.toBe(firstRequest);
  expect(postingCount(destination)).toBe("0");
  expect(postedObjects(destination)).toEqual([]);
  await approveImport(page, secondRequest);
  const destinationObjects = postedObjects(destination);
  expect(byId(destinationObjects)).toEqual(expectedObjects);
  expect(capTable(destinationObjects)).toEqual(expectedCap);
  expect(postingCount(destination)).toBe("1");
  expect(postingCount(original)).toBe("1");
  expect(postedObjects(original)).toEqual(originalObjects);
});
