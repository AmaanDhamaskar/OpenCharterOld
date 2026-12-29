// SPDX-License-Identifier: AGPL-3.0-or-later

import { chromium, expect, test, type Page } from "@playwright/test";
import {
  installBroker,
  makeInvitation,
  openLanding,
  origin,
  unavailable,
} from "./signing-guest-shell.fixture.ts";

test.use({
  serviceWorkers: "block",
  trace: "off",
  screenshot: "off",
  video: "off",
});

let previousCopyPrompt: string | undefined;
test.beforeAll(() => {
  previousCopyPrompt = process.env.PLAYWRIGHT_NO_COPY_PROMPT;
  process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
});
test.afterAll(() => {
  if (previousCopyPrompt === undefined) {
    delete process.env.PLAYWRIGHT_NO_COPY_PROMPT;
  } else {
    process.env.PLAYWRIGHT_NO_COPY_PROMPT = previousCopyPrompt;
  }
});

function holdReply() {
  let release!: () => void;
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release };
}

async function actionEnabled(page: Page) {
  return page.evaluate(
    () => document.querySelector("button")?.disabled === false,
  );
}

async function assertStatus(page: Page, text: string) {
  await expect
    .poll(() =>
      page.evaluate(
        (expected) =>
          document.querySelector('[role="status"]')?.textContent === expected,
        text,
      ),
    )
    .toBe(true);
}

async function arm(page: Page) {
  expect(await actionEnabled(page)).toBe(true);
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => {
      const button = document.querySelector("button");
      return (
        document.activeElement === button &&
        button?.matches(":focus-visible") &&
        getComputedStyle(button).outlineStyle === "solid"
      );
    }),
  ).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const replace = history.replaceState.bind(history);
    history.replaceState = (...args: Parameters<History["replaceState"]>) => {
      const beforeAssets = !document.querySelector("link, style, main");
      replace(...args);
      if (beforeAssets && !location.hash && history.state === null) {
        document.documentElement.dataset.earlyClear = "yes";
      }
    };

    const send = window.fetch.bind(window);
    window.fetch = (target, options) => {
      const flagsOk =
        !location.hash &&
        options?.method === "POST" &&
        options.mode === "cors" &&
        options.credentials === "same-origin" &&
        options.redirect === "error" &&
        options.cache === "no-store" &&
        options.referrerPolicy === "no-referrer";
      const fields = document.documentElement.dataset;
      fields.optionsOk = String(flagsOk && fields.optionsOk !== "false");
      options?.signal?.addEventListener("abort", () => {
        fields.aborted = "yes";
      });
      return send(target, options);
    };
  });
});

test("clears the fragment and submits one signer request", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("final-confirmation");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { step: "start", until: gate.until },
  });
  try {
    await openLanding(page, "/s", invitation);
    const cleared = await page.evaluate(() => {
      const early = document.documentElement.dataset.earlyClear === "yes";
      return (
        location.pathname === "/s" &&
        !location.hash &&
        history.state === null &&
        early &&
        document.scripts.length === 0 &&
        localStorage.length === 0 &&
        sessionStorage.length === 0
      );
    });
    expect(cleared).toBe(true);
    expect((await context.cookies()).length).toBe(0);

    await page.evaluate(() => document.querySelector("button")?.click());
    expect(events.starts + events.redeems + events.unexpected).toBe(0);
    await arm(page);
    await page.keyboard.press("Space");
    await assertStatus(page, "Requesting a verification code…");
    await page.keyboard.press("Enter");
  } finally {
    gate.release();
  }

  await assertStatus(page, "Verification request accepted.");
  expect(await actionEnabled(page)).toBe(false);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.startValid && events.redeemValid).toBe(true);
  expect(events.unexpected).toBe(0);
  const privatePost = await page.evaluate(() => {
    const valid = document.documentElement.dataset.optionsOk === "true";
    return valid && !document.cookie;
  });
  expect(privatePost).toBe(true);
});

test.describe("compact viewer landing", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 640 },
    colorScheme: "dark",
    reducedMotion: "reduce",
  });

  test("submits the viewer family by touch", async ({ context, page }) => {
    const invitation = makeInvitation("view");
    const events = await installBroker(context, {
      family: "viewer",
      invitation,
    });
    await openLanding(page, "/v", invitation);
    expect(
      await page.evaluate(() => {
        const button = document.querySelector("button");
        if (!button) return false;
        return (
          button.getBoundingClientRect().height >= 44 &&
          getComputedStyle(button).transitionDuration === "0s" &&
          document.documentElement.scrollWidth <= innerWidth &&
          !location.hash
        );
      }),
    ).toBe(true);
    expect(events.starts + events.redeems + events.unexpected).toBe(0);
    const center = await page.evaluate(() => {
      const bounds = document.querySelector("button")?.getBoundingClientRect();
      return bounds
        ? [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2]
        : [0, 0];
    });
    await page.touchscreen.tap(center[0], center[1]);
    await assertStatus(page, "Verification request accepted.");
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(1);
    expect(events.startValid && events.redeemValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
});

test("keeps invalid fragments inert", async ({ context, page }) => {
  const events = await installBroker(context);
  for (const fragment of ["", "malformed", "x".repeat(512)]) {
    await openLanding(page, "/exit");
    await openLanding(page, "/s", fragment);
    await assertStatus(page, unavailable);
    expect(await actionEnabled(page)).toBe(false);
    expect(await page.evaluate(() => !location.hash)).toBe(true);
  }
  expect(events.starts + events.redeems + events.unexpected).toBe(0);
});

test("denies failed history replacement", async ({ context, page }) => {
  const events = await installBroker(context);
  await page.addInitScript(() => {
    history.replaceState = () => {
      throw new Error("Synthetic history replacement failure.");
    };
  });
  await openLanding(page, "/s", makeInvitation("sign"));
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  expect(events.starts + events.redeems + events.unexpected).toBe(0);
});

test.describe("disabled scripting", () => {
  test.use({ javaScriptEnabled: false });

  test("keeps a scriptless visit inert", async ({ context, page }) => {
    const events = await installBroker(context);
    await openLanding(page, "/s", makeInvitation("sign"));
    expect(await actionEnabled(page)).toBe(false);
    expect(events.starts + events.redeems + events.unexpected).toBe(0);
  });
});

const failures = [
  "duplicate",
  "oversized",
  "denied",
  "redirect",
  "lost",
] as const;

for (const start of failures) {
  test(`rejects a ${start} start reply`, async ({ context, page }) => {
    const events = await installBroker(context, { start });
    await openLanding(page, "/s", makeInvitation("sign"));
    await arm(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, unavailable);
    expect(await actionEnabled(page)).toBe(false);
    expect(events.starts).toBe(1);
    expect(events.redeems + events.exits + events.unexpected).toBe(0);
  });
}

for (const redeem of ["crossed", "lost"] as const) {
  test(`ends a ${redeem} redemption`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, { invitation, redeem });
    await openLanding(page, "/s", invitation);
    await arm(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, unavailable);
    expect(await actionEnabled(page)).toBe(false);
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(1);
    expect(events.startValid && events.redeemValid).toBe(true);
  });
}

test("keeps ordinary history traversal and reload inert", async ({
  context,
  page,
}) => {
  const events = await installBroker(context);
  await openLanding(page, "/s", makeInvitation("sign"));
  expect(await actionEnabled(page)).toBe(true);
  await openLanding(page, "/exit");
  await page.goBack();
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  await page.goForward();
  await page.goBack();
  await page.reload();
  await assertStatus(page, unavailable);
  const restored = await page.evaluate(
    () => location.pathname === "/s" && !location.hash,
  );
  expect(restored).toBe(true);
  expect(events.starts + events.redeems + events.unexpected).toBe(0);
});

test("keeps the original landing inert when restored", async () => {
  const browser = await chromium.launch({
    channel: "chromium",
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const events = await installBroker(context);
    await openLanding(page, "/s", makeInvitation("sign"));
    expect(await actionEnabled(page)).toBe(true);
    await page.evaluate(() => {
      window.addEventListener("pageshow", (event) => {
        if (event.isTrusted && event.persisted) {
          document.documentElement.dataset.persisted = "yes";
        }
      });
    });
    await openLanding(page, "/exit");

    // A cached restore skips the load events Playwright's goBack waits for.
    const session = await context.newCDPSession(page);
    await session.send("Runtime.evaluate", { expression: "history.back()" });
    await expect
      .poll(async () => {
        const reply = await session
          .send("Runtime.evaluate", {
            expression: `({
              persisted: document.documentElement?.dataset.persisted === "yes",
              cleared: location.pathname === "/s" && !location.hash &&
                history.state === null,
              disabled: document.querySelector("button")?.disabled === true,
              denied:
                document.querySelector('[role="status"]')?.textContent ===
                ${JSON.stringify(unavailable)}
            })`,
            returnByValue: true,
          })
          .catch(() => undefined);
        return reply?.result.value;
      })
      .toEqual({
        persisted: true,
        cleared: true,
        disabled: true,
        denied: true,
      });
    expect(events.starts + events.redeems + events.unexpected).toBe(0);
  } finally {
    await browser.close();
  }
});

for (const step of ["start", "redeem"] as const) {
  test(`aborts ${step} on document navigation`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      hold: { step, until: gate.until },
    });
    let cancelled = false;
    page.on("requestfailed", (request) => {
      if (request.url() === `${origin}/signing/guest/${step}`) {
        cancelled = request.failure()?.errorText === "net::ERR_ABORTED";
      }
    });

    try {
      await openLanding(page, "/s", invitation);
      await arm(page);
      await page.evaluate(() => {
        window.addEventListener("pagehide", (event) => {
          const aborted = document.documentElement.dataset.aborted === "yes";
          if (event.isTrusted && aborted) {
            // Expose only a test marker to the same-origin exit document.
            sessionStorage.setItem("synthetic-navigation-abort", "yes");
          }
        });
      });
      await page.keyboard.press("Enter");
      await expect
        .poll(() => (step === "start" ? events.starts : events.redeems))
        .toBe(1);
      await openLanding(page, "/exit");
      await expect.poll(() => cancelled).toBe(true);
      expect(
        await page.evaluate(
          () => sessionStorage.getItem("synthetic-navigation-abort") === "yes",
        ),
      ).toBe(true);
    } finally {
      gate.release();
    }
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(step === "start" ? 0 : 1);
    expect(events.unexpected).toBe(0);
  });

  test(`aborts ${step} on visibility teardown`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      hold: { step, until: gate.until },
    });
    try {
      await openLanding(page, "/s", invitation);
      await arm(page);
      await page.keyboard.press("Enter");
      await expect
        .poll(() => (step === "start" ? events.starts : events.redeems))
        .toBe(1);
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await assertStatus(page, unavailable);
    } finally {
      gate.release();
    }
    expect(await actionEnabled(page)).toBe(false);
    const aborted = await page.evaluate(
      () => document.documentElement.dataset.aborted === "yes",
    );
    expect(aborted).toBe(true);
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(step === "start" ? 0 : 1);
  });
}

test("aborts a start at its deadline", async ({ context, page }) => {
  const gate = holdReply();
  const events = await installBroker(context, {
    hold: { step: "start", until: gate.until },
  });
  try {
    await page.clock.install();
    await openLanding(page, "/s", makeInvitation("sign"));
    await arm(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => events.starts).toBe(1);
    await page.clock.fastForward(15_001);
    await assertStatus(page, unavailable);
  } finally {
    gate.release();
  }
  expect(await actionEnabled(page)).toBe(false);
  expect(events.redeems).toBe(0);
});
