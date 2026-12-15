import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeOcfPackage } from "@opencharter/equity/server";
import { expect, signIn, test } from "./auth.fixture";

const path = "/equity/download";
const endpoint = "/api/equity/download";
const issuer = {
  object_type: "ISSUER",
  id: "fictional-download-issuer",
  legal_name: "Fictional Download Company",
  formation_date: "2020-01-01",
  country_of_formation: "US",
};
const stockClass = {
  object_type: "STOCK_CLASS",
  id: "fictional-download-common",
  name: 'Fictional "Common", Class',
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: "100.000",
  board_approval_date: "2020-01-01",
  votes_per_share: "1",
  seniority: "1",
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "fictional-download-holder",
  name: { legal_name: " =SUM(1,2)" },
  stakeholder_type: "INSTITUTION",
};
const issuance = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fictional-download-issuance",
  date: "2020-01-02",
  security_id: "fictional-download-certificate",
  custom_id: "C-1",
  stakeholder_id: holder.id,
  stock_class_id: stockClass.id,
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "10.000",
  stock_legend_ids: [],
  security_law_exemptions: [],
};
const objects = [issuer, stockClass, holder, issuance];

function verifyOcf(buffer: Buffer) {
  const entries = [];
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameSize = buffer.readUInt16LE(offset + 26);
    const extraSize = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString("ascii", offset + 30, offset + 30 + nameSize);
    const start = offset + 30 + nameSize + extraSize;
    entries.push({ name, bytes: buffer.subarray(start, start + size) });
    offset = start + size;
  }
  expect(entries.map(({ name }) => name)).toEqual([
    "ocf-manifest.json",
    "stock-classes-1.json",
    "transactions-1.json",
    "stakeholders-1.json",
  ]);
  const decoded = decodeOcfPackage(entries);
  expect(decoded.ok, "the downloaded package reimports").toBe(true);
  if (!decoded.ok) return;
  expect(decoded.value.manifest.ocf_version).toBe("1.2.1");
  const expected = new Map(objects.map((item) => [item.id, item]));
  const matches = decoded.value.objects.every((item) =>
    isDeepStrictEqual(item, expected.get(item.id)),
  );
  expect(
    matches && decoded.value.objects.length === expected.size,
    "all posted objects and exact string quantities round trip",
  ).toBe(true);
}

test("audits keyboard downloads and denies a revoked grant", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Download Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const user = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });

  // Post only fictional data in the disposable fixture before opening the page.
  authEnvironment.query(`
    do $$
    declare
      grant_row public.memberships;
      proposal jsonb;
      decision jsonb;
      batch jsonb := '${JSON.stringify(objects)}'::jsonb;
    begin
      select * into strict grant_row from public.memberships
      where company_id = '${companyId}' and user_id = '${admin.id}';
      perform set_config('request.jwt.claims',
        jsonb_build_object('sub', grant_row.user_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
      set local role service_role;
      proposal := public.record_equity_proposal(
        grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
        '${randomUUID()}', 'post_native', 0, batch, '[]', null
      );
      set local role authenticated;
      decision := public.record_equity_decision(
        grant_row.company_id, (proposal ->> 'request_id')::uuid,
        proposal ->> 'review_sha256', 'approve', grant_row.id, grant_row.updated_at
      );
      set local role service_role;
      perform public.commit_equity_posting(
        grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
        (proposal ->> 'request_id')::uuid, (decision ->> 'decision_id')::uuid,
        0, 'post_native', proposal ->> 'review_sha256', proposal ->> 'batch_sha256', batch
      );
      reset role;
    end;
    $$;
  `);

  function auditCount() {
    return authEnvironment.query(`
      select count(*) from public.audit_log where company_id = '${companyId}'
        and action = 'equity.export.authorized';
    `);
  }

  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, user);
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Equity downloads" }),
  ).toBeVisible();
  await expect(page.getByText("Ledger revision 1")).toBeVisible();
  expect(auditCount()).toBe("0");

  const ocfButton = page.getByRole("button", { name: "Download OCF package" });
  const csvButton = page.getByRole("button", {
    name: "Download Outstanding shares CSV",
  });
  const workspace = page.getByRole("main");
  const downloadStatus = workspace.getByRole("status");
  for (const { button, name } of [
    { button: ocfButton, name: "equity-ocf.zip" },
    { button: csvButton, name: "equity.csv" },
  ]) {
    const pendingResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === endpoint &&
        response.request().method() === "POST",
    );
    const pendingDownload = page.waitForEvent("download");
    await button.press("Enter");
    const response = await pendingResponse;
    expect(response.status(), "attachment response status").toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(response.headers()["x-equity-revision"]).toBe("1");
    expect(response.headers()["content-disposition"]).toBe(
      `attachment; filename="${name}"`,
    );
    const download = await pendingDownload;
    expect(download.suggestedFilename()).toBe(name);
    await expect(downloadStatus).toHaveText(
      "Download started for ledger revision 1.",
    );
    await expect(button).toBeFocused();
    const bytes = await response.body();
    if (name.endsWith(".zip")) {
      verifyOcf(bytes);
    } else {
      const formulaCell = `"id:fictional-download-holder","' =SUM(1,2)","10"\r\n`;
      expect(
        bytes.toString().endsWith(formulaCell),
        "formula-safe CSV cell and exact shares",
      ).toBe(true);
    }
  }

  expect(auditCount()).toBe("2");
  expect(
    authEnvironment.query(`
      select count(*) = 2 and count(distinct details ->> 'format') = 2
      from public.audit_log where company_id = '${companyId}' and created_by = '${user.id}'
        and action = 'equity.export.authorized'
        and resource_type = 'equity_ledger' and resource_id = '${companyId}'
        and details ->> 'ledger_revision' = '1'
        and details ->> 'format' in ('ocf', 'csv');
    `),
    "each explicit request leaves a committed audit for the exact actor, format and revision",
  ).toBe("t");

  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{compliance}'
    where company_id = '${companyId}' and user_id = '${user.id}';
  `);
  const denied = page.waitForResponse(
    (response) => new URL(response.url()).pathname === endpoint,
  );
  await csvButton.press("Enter");
  const rejected = await denied;
  expect(rejected.status()).toBe(403);
  expect(rejected.headers()["content-disposition"]).toBeUndefined();
  await expect(workspace.getByRole("alert")).toHaveText(
    "Your current access does not allow Equity downloads.",
  );
  expect(auditCount()).toBe("2");

  await page.reload();
  await expect(downloadStatus).toHaveText(
    "Your current access does not allow Equity downloads.",
  );
  await expect(csvButton).toHaveCount(0);
});
