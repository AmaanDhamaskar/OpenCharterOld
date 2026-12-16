import { randomUUID } from "node:crypto";
import { createServer, request as requestHttp } from "node:http";
import type { Page, Request } from "@playwright/test";
import { expect, signIn, test, type AuthFixtureUser } from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

const equity = "/equity";
const holdings = "/holdings";
const capTable = 'section[aria-label="Cap table views"]';
const stock = 'table[aria-label="Stock"]';

test.use({
  launchOptions: {
    args: ["--enable-bfcache"],
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  },
});

const historyTest = test.extend<{
  company: { id: string; admin: AuthFixtureUser };
}>({
  company: async ({ authEnvironment, createCompany, createUser }, use) => {
    const id = await createCompany("Fictional Equity History");
    const admin = await createUser({
      companyId: id,
      role: "admin",
      workspaceScopes: [],
    });
    authEnvironment.query(`
      do $$
      declare
        grant_row public.memberships;
        proposal jsonb;
        decision jsonb;
        batch jsonb := '${JSON.stringify(dashboardFixture.objects)}'::jsonb;
      begin
        select * into strict grant_row from public.memberships
        where company_id = '${id}' and user_id = '${admin.id}';
        perform set_config('request.jwt.claims',
          jsonb_build_object('sub', grant_row.user_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
        set local role service_role;
        proposal := public.record_equity_proposal(
          grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
          '${randomUUID()}', 'post_native', 0, batch, '[]'::jsonb, null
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
    await use({ id, admin });
  },
});

function workspaceLink(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("link", { name, exact: true });
}

function isOpen(request: Request, path: string) {
  return (
    request.method() === "POST" &&
    new URL(request.url()).pathname === path &&
    "next-action" in request.headers()
  );
}

historyTest(
  "The Equity dashboard rechecks access when Next restores it from browser history",
  async ({
    page,
    browser,
    baseURL,
    authEnvironment,
    company,
    createCompany,
    createUser,
  }) => {
    test.setTimeout(90_000);
    const member = await createUser({
      companyId: company.id,
      role: "member",
      workspaceScopes: ["record", "equity"],
    });
    await signIn(page, member);
    await workspaceLink(page, "Equity").press("Enter");
    const table = page.getByRole("table", { name: "Gross issued by holder" });
    await expect(table).toBeVisible();
    const evidence = page.locator("#transaction-evidence-2");
    await page.evaluate(() => {
      window.history.replaceState(
        window.history.state,
        "",
        "#transaction-evidence-2",
      );
      document.documentElement.dataset.equityHistory = "same-document";
    });
    await workspaceLink(page, "Inbox").press("Enter");
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(table).toHaveCount(0);

    await page.evaluate((selector) => {
      new MutationObserver(() => {
        if (document.querySelector(selector)) {
          document.documentElement.dataset.restoredCapTable = "present";
        }
      }).observe(document.body, { childList: true, subtree: true });
    }, capTable);

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const dashboardUrl = (url: URL) => url.pathname === equity;
    await page.route(dashboardUrl, async (route) => {
      if (isOpen(route.request(), equity)) await held;
      await route.continue();
    });
    try {
      const read = page.waitForRequest((request) => isOpen(request, equity));
      await page.goBack();
      await read;
      await expect(page).toHaveURL(/\/equity#transaction-evidence-2$/u);
      await expect(page.getByText("Opening Equity…")).toBeVisible();
      await expect(table).toHaveCount(0);
      await expect(evidence).toHaveCount(0);
      expect(
        await page.locator("html").getAttribute("data-restored-cap-table"),
      ).toBeNull();
    } finally {
      release();
    }
    await expect(table).toBeVisible();
    await expect(evidence).toBeFocused();
    await expect(evidence).toBeInViewport();
    await page.unroute(dashboardUrl);
    await page.goBack();
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(table).toHaveCount(0);

    authEnvironment.query(`
      update public.memberships set workspace_scopes = '{record}'
      where company_id = '${company.id}' and user_id = '${member.id}';
    `);
    await page.evaluate(() => {
      delete document.documentElement.dataset.restoredCapTable;
    });
    await page.goForward();
    await expect(page).toHaveURL(/\/equity#transaction-evidence-2$/u);
    await expect(
      page.getByText(/The Equity ledger is unavailable|Page unavailable/),
    ).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-equity-history",
      "same-document",
    );
    expect(
      await page.locator("html").getAttribute("data-restored-cap-table"),
    ).toBeNull();
    const foreignCompany = await createCompany("Fictional Alternate History");
    const alternate = await createUser({
      companyId: foreignCompany,
      role: "admin",
      workspaceScopes: [],
    });
    const alternatePage = await browser.newPage({ baseURL });
    try {
      await signIn(alternatePage, alternate);
      await page.goBack();
      await expect(page).toHaveURL(/\/inbox$/u);
      await page.context().clearCookies();
      await page.context().addCookies(await alternatePage.context().cookies());
      await page.goForward();
      await expect(page).toHaveURL(/\/equity#transaction-evidence-2$/u);
      await expect(
        page.getByText(/The Equity ledger is unavailable|No equity records/),
      ).toBeVisible();
      await expect(table).toHaveCount(0);
      if (
        await page.getByText("No equity records", { exact: true }).isVisible()
      ) {
        await expect(
          page.getByText("Fictional Alternate History", { exact: true }),
        ).toBeVisible();
      }
    } finally {
      await alternatePage.close();
    }
  },
);

historyTest(
  "Equity Back and Forward open the committed as-of query",
  async ({ page, company }) => {
    await signIn(page, company.admin);
    await workspaceLink(page, "Equity").press("Enter");
    const date = page.getByLabel("As-of date (UTC)");
    const laterEvidence = page.locator("#transaction-evidence-2");
    await expect(laterEvidence).toBeVisible();
    const today = await date.inputValue();

    const earlier = dashboardFixture.issuanceA.date;
    await page.evaluate(
      (date) => window.history.pushState(null, "", `?asOf=${date}`),
      earlier,
    );
    await expect(date).toHaveValue(earlier);
    await expect(laterEvidence).toHaveCount(0);

    const dashboardUrl = (url: URL) => url.pathname === equity;
    for (const forward of [false, true]) {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(dashboardUrl, async (route) => {
        if (isOpen(route.request(), equity)) await held;
        await route.continue();
      });
      try {
        const read = page.waitForRequest((request) => isOpen(request, equity));
        await (forward ? page.goForward() : page.goBack());
        expect(new URL((await read).url()).search).toBe(
          forward ? `?asOf=${earlier}` : "",
        );
        await expect(page.getByText("Opening Equity…")).toBeVisible();
        await expect(page.locator(capTable)).toHaveCount(0);
      } finally {
        release();
      }
      await expect(date).toHaveValue(forward ? earlier : today);
      await expect(laterEvidence).toHaveCount(forward ? 0 : 1);
      await page.unroute(dashboardUrl);
    }
  },
);

historyTest(
  "Keyboard evidence links regain focus on fragment Back and Forward",
  async ({ page, company }) => {
    await signIn(page, company.admin);
    await workspaceLink(page, "Equity").press("Enter");
    const first = page.locator("#transaction-evidence-1");
    const second = page.locator("#transaction-evidence-2");
    await expect(second).toBeVisible();

    for (const target of [first, second]) {
      const id = await target.getAttribute("id");
      await page
        .locator(`a[href="#${id}"]`)
        .first()
        .evaluate((link: HTMLElement) => link.focus({ preventScroll: true }));
      await page.keyboard.press("Enter");
      await expect(target).toBeFocused();
    }

    await page.goBack();
    await expect(page).toHaveURL(/#transaction-evidence-1$/u);
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await page.goForward();
    await expect(page).toHaveURL(/#transaction-evidence-2$/u);
    await expect(second).toBeFocused();
    await expect(second).toBeInViewport();
  },
);

historyTest(
  "A same-URL history jump rechecks scope across separate Equity visits",
  async ({ page, authEnvironment, company, createUser }) => {
    const member = await createUser({
      companyId: company.id,
      role: "member",
      workspaceScopes: ["record", "equity"],
    });
    await signIn(page, member);
    const table = page.locator(capTable);
    await workspaceLink(page, "Equity").press("Enter");
    await expect(table).toBeVisible();
    await workspaceLink(page, "Inbox").press("Enter");
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(table).toHaveCount(0);
    await workspaceLink(page, "Equity").press("Enter");
    await expect(page).toHaveURL(/\/equity$/u);
    await expect(table).toBeVisible();

    authEnvironment.query(`
      update public.memberships set workspace_scopes = '{record}'
      where company_id = '${company.id}' and user_id = '${member.id}';
    `);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === equity,
      async (route) => {
        if (isOpen(route.request(), equity)) await held;
        await route.continue();
      },
    );

    try {
      const read = page.waitForRequest((request) => isOpen(request, equity));
      await page.evaluate(() => window.history.go(-2));
      await read;
      await expect(page).toHaveURL(/\/equity$/u);
      await expect(page.getByText("Opening Equity…")).toBeVisible();
      await expect(table).toHaveCount(0);
    } finally {
      release();
    }
    await expect(
      page.getByText(/The Equity ledger is unavailable/),
    ).toBeVisible();
    await expect(table).toHaveCount(0);
  },
);

historyTest(
  "An authorized Equity response from a departed visit cannot populate history",
  async ({ page, authEnvironment, company, createUser }) => {
    const member = await createUser({
      companyId: company.id,
      role: "member",
      workspaceScopes: ["record", "equity"],
    });
    await signIn(page, member);
    const table = page.locator(capTable);
    await workspaceLink(page, "Equity").press("Enter");
    await expect(table).toBeVisible();
    await workspaceLink(page, "Inbox").press("Enter");
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(table).toHaveCount(0);

    let markAuthorized: (authorized: boolean) => void = () => {};
    const authorized = new Promise<boolean>((resolve) => {
      markAuthorized = resolve;
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let opened = false;
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Fetch.enable", {
      patterns: [
        {
          urlPattern: new URL(equity, page.url()).href,
          requestStage: "Response",
        },
      ],
    });
    devtools.on("Fetch.requestPaused", async (event) => {
      const { requestId, request, responseStatusCode } = event;
      if (request.method === "POST" && !opened) {
        opened = true;
        // Pause the browser's response after the live server authorizes it.
        const { body, base64Encoded } = await devtools.send(
          "Fetch.getResponseBody",
          { requestId },
        );
        const content = base64Encoded
          ? Buffer.from(body, "base64").toString("utf8")
          : body;
        markAuthorized(
          responseStatusCode === 200 && content.includes("Ledger revision"),
        );
        await held;
      }
      await devtools.send("Fetch.continueResponse", { requestId });
    });

    try {
      await workspaceLink(page, "Equity").press("Enter");
      expect(await authorized).toBe(true);
      await expect(page.getByText("Opening Equity…")).toBeVisible();
      await page.evaluate((selector) => {
        new MutationObserver((records) => {
          if (
            records.some(({ addedNodes }) =>
              Array.from(addedNodes).some(
                (node) =>
                  node instanceof Element &&
                  (node.matches(selector) || node.querySelector(selector)),
              ),
            )
          ) {
            document.documentElement.dataset.lateCapTable = "present";
          }
        }).observe(document.body, { childList: true, subtree: true });
      }, capTable);
      authEnvironment.query(`
        update public.memberships set workspace_scopes = '{record}'
        where company_id = '${company.id}' and user_id = '${member.id}';
      `);
      const deniedRead = page.waitForRequest((request) =>
        isOpen(request, equity),
      );
      await page.evaluate(() => {
        window.addEventListener(
          "popstate",
          () => {
            document.documentElement.dataset.historyJump = "complete";
          },
          { once: true },
        );
        window.history.go(-2);
      });
      await expect(page.locator("html")).toHaveAttribute(
        "data-history-jump",
        "complete",
      );
      release();
      await deniedRead;
      await expect(
        page.getByText(/The Equity ledger is unavailable/),
      ).toBeVisible();
      await expect(table).toHaveCount(0);
      expect(
        await page.locator("html").getAttribute("data-late-cap-table"),
      ).toBeNull();
    } finally {
      release();
    }
  },
);

async function checkPersistedHoldings(
  page: Page,
  upstream: URL,
  allowFixtureCaching: boolean,
) {
  let holdOpen = false;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // A loopback proxy keeps DevTools request interception off the restored page.
  // When needed, admit only the disposable shell to the back/forward cache.
  const fixture = createServer((incoming, outgoing) => {
    const path = incoming.url ?? "/";
    if (path === "/history-away") {
      outgoing.writeHead(200, { "content-type": "text/html" });
      outgoing.end("<!doctype html><title>History fixture</title>");
      return;
    }
    const relaxCache =
      allowFixtureCaching && path === holdings && incoming.method === "GET";
    function forward() {
      const request = requestHttp(
        {
          hostname: upstream.hostname,
          port: upstream.port,
          path,
          method: incoming.method,
          headers: incoming.headers,
        },
        (response) => {
          const headers = { ...response.headers };
          if (relaxCache) headers["cache-control"] = "private, max-age=0";
          outgoing.writeHead(response.statusCode ?? 502, headers);
          response.pipe(outgoing);
        },
      );
      request.on("error", () => outgoing.destroy());
      incoming.pipe(request);
    }
    if (holdOpen && path === holdings && incoming.method === "POST") {
      void held.then(forward);
    } else {
      forward();
    }
  });
  await new Promise<void>((resolve, reject) => {
    fixture.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = fixture.address();
    if (!address || typeof address === "string") {
      throw new Error("The holdings fixture needs a loopback port.");
    }
    const reasons = new Set<string>();
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Page.enable");
    devtools.on("Page.backForwardCacheNotUsed", (event) => {
      for (const { reason } of event.notRestoredExplanations) {
        reasons.add(reason);
      }
    });

    const holdingsUrl = `http://127.0.0.1:${address.port}${holdings}`;
    await page.goto(holdingsUrl);
    const positions = page.locator(stock);
    await expect(
      positions.getByRole("cell", { name: "60", exact: true }),
    ).toBeVisible();
    await page.evaluate((selector) => {
      window.addEventListener("pageshow", (event) => {
        if (!event.persisted) return;
        const html = document.documentElement;
        html.dataset.holdingsAtRestore = document.querySelector(selector)
          ? "present"
          : "absent";
        new MutationObserver((records) => {
          if (
            records.some(({ addedNodes }) =>
              Array.from(addedNodes).some(
                (node) =>
                  node instanceof Element &&
                  (node.matches(selector) || node.querySelector(selector)),
              ),
            )
          ) {
            html.dataset.holdingsReappeared = "true";
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
    }, stock);
    await page.goto(`http://localhost:${address.port}/history-away`);

    const history = await devtools.send("Page.getNavigationHistory");
    const previous = history.entries[history.currentIndex - 1];
    if (previous?.url !== holdingsUrl) {
      throw new Error("The previous history entry must be the holdings page.");
    }

    holdOpen = true;
    const waits = new AbortController();
    const waitOptions = { signal: waits.signal, timeout: test.info().timeout };
    try {
      // Chromium can discard the departing script context during Back.
      // A persisted document reports pageshow without a new load event.
      await Promise.all([
        page.waitForEvent("framenavigated", {
          ...waitOptions,
          predicate: (frame) =>
            frame === page.mainFrame() && frame.url() === holdingsUrl,
        }),
        page.waitForRequest(
          (request) =>
            request.url() === holdingsUrl && isOpen(request, holdings),
          waitOptions,
        ),
        devtools.send("Page.navigateToHistoryEntry", { entryId: previous.id }),
      ]);
    } finally {
      waits.abort();
    }
    const html = page.locator("html");
    await expect(
      html,
      `Chromium cache diagnostics: ${[...reasons].join(", ") || "none"}`,
    ).toHaveAttribute("data-holdings-at-restore", "absent");
    await expect(page.getByText("Opening holdings…")).toBeVisible();
    await expect(positions).toHaveCount(0);
    expect(await html.getAttribute("data-holdings-reappeared")).toBeNull();
    release();
    await expect(
      positions.getByRole("cell", { name: "60", exact: true }),
    ).toBeVisible();
  } finally {
    release();
    await new Promise<void>((resolve, reject) => {
      fixture.close((error) => (error ? reject(error) : resolve()));
      fixture.closeAllConnections();
    });
  }
}

historyTest(
  "My holdings rechecks the current account and mapping on document Back and Forward",
  async ({ page, browser, baseURL, company, createUser }) => {
    test.setTimeout(120_000);
    const first = await createUser({
      companyId: company.id,
      role: "member",
      workspaceScopes: [],
    });
    const second = await createUser({
      companyId: company.id,
      role: "member",
      workspaceScopes: [],
    });
    await signIn(page, second);
    const secondCookies = await page.context().cookies();
    const admin = await browser.newPage({ baseURL });
    try {
      await signIn(admin, company.admin);

      async function decide(
        email: string,
        holder?: typeof dashboardFixture.holderA,
      ) {
        await admin.goto("/equity/holder-access");
        await admin.getByLabel("Recipient membership ID or email").fill(email);
        await admin.getByRole("button", { name: "Look up recipient" }).click();
        if (holder) {
          await admin
            .getByRole("combobox", { name: "Posted stakeholder" })
            .selectOption({
              label: `${holder.name.legal_name} (${holder.id})`,
            });
          await admin
            .getByRole("button", { name: "Review assignment" })
            .click();
        }
        await admin.getByRole("checkbox", { name: /I approve/ }).check();
        await admin
          .getByRole("button", {
            name: holder ? "Assign holder access" : "Revoke holder access",
          })
          .click();
        await expect(admin.getByRole("main").getByRole("status")).toHaveText(
          holder ? "Holder access assigned." : "Holder access revoked.",
        );
      }

      await decide(first.email, dashboardFixture.holderA);
      await decide(second.email, dashboardFixture.holderB);

      await page.context().clearCookies();
      await signIn(page, first);
      const firstRead = page.waitForResponse((response) =>
        isOpen(response.request(), holdings),
      );
      const firstDocument = await page.goto(holdings);
      expect(firstDocument?.headers()["cache-control"]).toContain("no-store");
      expect((await firstRead).headers()["cache-control"]).toContain(
        "no-store",
      );
      const positions = page.locator(stock);
      await expect(
        positions.getByRole("cell", { name: "60", exact: true }),
      ).toBeVisible();
      await page.evaluate((selector) => {
        document.documentElement.dataset.holdingsDocument = "original";
        window.addEventListener("pagehide", () => {
          sessionStorage.setItem(
            "holdings-on-hide",
            document.querySelector(selector) ? "present" : "absent",
          );
        });
        window.addEventListener("pageshow", (event) => {
          if (event.persisted) {
            document.documentElement.dataset.holdingsAtRestore =
              document.querySelector(selector) ? "present" : "absent";
          }
        });
      }, stock);
      await page.goto("/inbox");
      expect(
        await page.evaluate(() => sessionStorage.getItem("holdings-on-hide")),
      ).toBe("absent");

      const backRead = page.waitForRequest((request) =>
        isOpen(request, holdings),
      );
      await page.evaluate(() => window.history.back());
      await backRead;
      await expect(
        positions.getByRole("cell", { name: "60", exact: true }),
      ).toBeVisible();
      const html = page.locator("html");
      const original =
        (await html.getAttribute("data-holdings-document")) === "original";
      if (original) {
        await expect(html).toHaveAttribute(
          "data-holdings-at-restore",
          "absent",
        );
      }

      if (baseURL !== "http://127.0.0.1:3400") {
        throw new Error("The holdings fixture requires the local auth runner.");
      }
      const harness = await browser.newPage({
        baseURL,
        storageState: await page.context().storageState(),
      });
      try {
        await checkPersistedHoldings(harness, new URL(baseURL), !original);
      } finally {
        await harness.close();
      }

      await page.evaluate(() => window.history.back());
      await expect(page).toHaveURL(/\/inbox$/u);

      await page.context().clearCookies();
      await page.context().addCookies(secondCookies);
      const forwardRead = page.waitForRequest((request) =>
        isOpen(request, holdings),
      );
      await page.evaluate(() => window.history.forward());
      await forwardRead;
      await expect(
        positions.getByRole("cell", { name: "20", exact: true }),
      ).toBeVisible();
      await expect(
        positions.getByRole("cell", { name: "60", exact: true }),
      ).toHaveCount(0);
      await page.evaluate(() => window.history.forward());
      await expect(page).toHaveURL(/\/inbox$/u);

      await decide(second.email);
      const deniedRead = page.waitForRequest((request) =>
        isOpen(request, holdings),
      );
      await page.evaluate(() => window.history.back());
      await deniedRead;
      await expect(
        page.getByText(
          "Holder access is unavailable for your account in the current company.",
        ),
      ).toBeVisible();
      await expect(positions).toHaveCount(0);
    } finally {
      await admin.close();
    }
  },
);
