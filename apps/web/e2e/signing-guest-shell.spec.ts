// SPDX-License-Identifier: AGPL-3.0-or-later

import { chromium, expect, test, type Page } from "@playwright/test";
import {
  installBroker,
  makeInvitation,
  openLanding,
  origin,
  syntheticCode,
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

const interrupted = "The reply was interrupted. You can continue this request.";
const accepted = "Verification request accepted.";
const checked = "Code verified.";
const opening = "Opening your access notice…";
const opened = "Access notice opened.";
const recording = "Recording electronic consent…";
const recorded = "Electronic consent recorded.";
const unconfirmed =
  "We couldn't confirm electronic consent. Contact the sender.";
const exited = "You exited guest access in this tab.";
const checking = "Checking your code…";
const retryCode = "Check the code from your message and try again.";
const invalidCode = "Enter exactly eight digits.";
const proofMarker = String.raw`g[tc]1\.`;

test("detects synthetic tab and command proof markers", () => {
  const marker = new RegExp(proofMarker);
  expect(marker.test("gt1.synthetic")).toBe(true);
  expect(marker.test("gc1.synthetic")).toBe(true);
  expect(marker.test(String.raw`gc1\x`)).toBe(false);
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
        if (target === "/signing/guest/continue") {
          fields.continuationAborted = "yes";
        }
        if (target === "/signing/guest/verify") {
          fields.verificationAborted = "yes";
        }
        if (target === "/signing/guest/open-notice") {
          fields.noticeAborted = "yes";
        }
        if (target === "/signing/guest/consent") {
          fields.consentAborted = "yes";
        }
        if (target === "/signing/guest/logout") {
          fields.logoutAborted = "yes";
        }
        if (
          target === "/signing/guest/preview" ||
          target === "/signing/guest/download"
        ) {
          fields.documentAborted = "yes";
        }
      });
      const work = send(target, options);
      if (target === "/signing/guest/logout") {
        void work.then(
          (response) => {
            fields.logoutResult = String(response.status);
          },
          () => {
            fields.logoutResult = "lost";
          },
        );
      }
      return work;
    };
  });
});

async function actionCenter(page: Page) {
  return page.evaluate(() => {
    const button = document.querySelector("button");
    if (!button) throw new Error("Missing guest shell action.");
    const bounds = button.getBoundingClientRect();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  });
}

async function tapAction(page: Page) {
  const { x, y } = await actionCenter(page);
  await page.touchscreen.tap(x, y);
}

async function expectContinuation(page: Page) {
  await assertStatus(page, interrupted);
  expect(
    await page.evaluate(() => {
      const button = document.querySelector("button");
      return (
        button?.textContent === "Continue" &&
        button.disabled === false &&
        document.activeElement === button &&
        button.getBoundingClientRect().height >= 44
      );
    }),
  ).toBe(true);
}

function verificationInput(page: Page) {
  return page.getByRole("textbox", { name: "Verification code" });
}

async function fillVerification(page: Page, code = syntheticCode) {
  try {
    await verificationInput(page).fill(code);
  } catch {
    throw new Error("Synthetic code entry failed.");
  }
}

async function pasteVerification(page: Page, code: string) {
  try {
    await page.evaluate((value) => navigator.clipboard.writeText(value), code);
    await verificationInput(page).focus();
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(modifier + "+a");
    await page.keyboard.press(modifier + "+v");
  } catch {
    throw new Error("Synthetic clipboard entry failed.");
  }
}

async function expectCodeEntry(page: Page, message = accepted) {
  await assertStatus(page, message);
  expect(await verificationInput(page).count()).toBe(1);
  expect(
    await page.evaluate(() => {
      const input =
        document.querySelector<HTMLInputElement>("#verification-code");
      const button = document.querySelector("button");
      return (
        input !== null &&
        input.value === "" &&
        input.inputMode === "numeric" &&
        input.autocomplete === "one-time-code" &&
        !input.hasAttribute("maxlength") &&
        document.activeElement === input &&
        input.getBoundingClientRect().height >= 44 &&
        button?.textContent === "Verify code" &&
        button.getBoundingClientRect().height >= 44 &&
        !button.disabled
      );
    }),
  ).toBe(true);
}

async function expectCodeCleared(page: Page) {
  expect(
    await page.evaluate(() => {
      const input =
        document.querySelector<HTMLInputElement>("#verification-code");
      return (
        input?.value === "" && input.disabled && input.autocomplete === "off"
      );
    }),
  ).toBe(true);
}

async function requestVerificationCode(
  page: Page,
  invitation: string,
  path = "/s",
) {
  await openLanding(page, path, invitation);
  await arm(page);
  await page.keyboard.press("Enter");
  await expectCodeEntry(page);
}

function noticeButton(page: Page) {
  return page.getByRole("button", { name: "Show access notice" });
}

function consentButton(page: Page) {
  return page.getByRole("button", { name: "Accept electronic consent" });
}

async function openSignerNotice(page: Page, invitation: string) {
  await requestVerificationCode(page, invitation);
  await fillVerification(page);
  await page.keyboard.press("Enter");
  await assertStatus(page, checked);
  await noticeButton(page).press("Enter");
  await assertStatus(page, opened);
}

function exitButton(page: Page) {
  return page.getByRole("button", { name: "Exit guest access" });
}

async function expectLocalExit(page: Page) {
  await assertStatus(page, exited);
  await expectCodeCleared(page);
  expect(
    await page.evaluate(() => {
      const status = document.querySelector("#status");
      return (
        document.activeElement === status &&
        document.documentElement.dataset.exitRetired === "true" &&
        document.querySelector("#code-entry")?.hasAttribute("hidden") &&
        [...document.querySelectorAll("button")].every(
          (button) => button.disabled && button.hidden,
        ) &&
        !document.cookie &&
        !location.hash &&
        history.state === null
      );
    }),
  ).toBe(true);
}

test("clears the fragment and submits one signer request", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("final-confirmation");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { start: gate.until },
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

  await expectCodeEntry(page);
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
    await tapAction(page);
    await expectCodeEntry(page);
    expect(events.verifications).toBe(0);
    await fillVerification(page);
    await tapAction(page);
    await assertStatus(page, checked);
    await expectCodeCleared(page);
    expect(events.verifications).toBe(1);
    expect(events.verificationsValid).toBe(true);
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

test("ends a crossed redemption", async ({ context, page }) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    redeem: "crossed",
  });
  await openLanding(page, "/s", invitation);
  await arm(page);
  await page.keyboard.press("Enter");
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.startValid && events.redeemValid).toBe(true);
  expect(events.continuations).toBe(0);
});

for (const family of ["signer", "viewer"] as const) {
  for (const input of ["keyboard", "touch"] as const) {
    test.describe(`${family} ${input} continuation`, () => {
      if (input === "touch") {
        test.use({
          hasTouch: true,
          isMobile: true,
          viewport: { width: 360, height: 640 },
        });
      }

      test("recovers two lost replies only on explicit action", async ({
        context,
        page,
      }) => {
        const viewer = family === "viewer";
        const path = viewer ? "/v" : "/s";
        const invitation = makeInvitation(
          viewer ? "view" : "final-confirmation",
        );
        const events = await installBroker(context, {
          family,
          invitation,
          redeem: "lost",
          continuations: ["lost"],
          observeCodeEntry: true,
        });
        const activate = () =>
          input === "touch" ? tapAction(page) : page.keyboard.press("Enter");

        await openLanding(page, path, invitation);
        if (input === "keyboard") {
          await arm(page);
          await page.keyboard.down("Enter");
        } else {
          await activate();
        }
        await expectContinuation(page);
        if (input === "keyboard") {
          // Playwright sets repeat on another down before the key is released.
          await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
          expect(await actionEnabled(page)).toBe(true);
        }
        await page.evaluate(() => document.querySelector("button")?.click());
        expect(events.continuations).toBe(0);

        if (input === "keyboard") {
          await page.keyboard.down("Enter");
        } else {
          await activate();
        }
        await expectContinuation(page);
        if (input === "keyboard") {
          await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
          expect(await actionEnabled(page)).toBe(true);
        }
        expect(events.continuations).toBe(1);
        await activate();
        await expectCodeEntry(page);
        expect(events.starts).toBe(1);
        expect(events.redeems).toBe(1);
        expect(events.continuations).toBe(2);
        expect(events.startValid && events.redeemValid).toBe(true);
        expect(events.continuationsValid).toBe(true);
        expect(events.sequences).toEqual([1, 2]);
        expect(events.unexpected).toBe(0);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.dataset.codeEntryInstalled === "true",
          ),
        ).toBe(true);
        expect(
          await page.evaluate(
            ({ path, proofMarker }) =>
              location.pathname === path &&
              !location.hash &&
              history.state === null &&
              document.scripts.length === 0 &&
              document.querySelector<HTMLInputElement>("input")?.value === "" &&
              !new RegExp(proofMarker).test(document.body.textContent ?? "") &&
              localStorage.length === 0 &&
              sessionStorage.length === 0 &&
              !document.cookie &&
              document.documentElement.dataset.optionsOk === "true",
            { path, proofMarker },
          ),
        ).toBe(true);
        const cookies = await context.cookies();
        expect(cookies.length).toBe(1);
        const [cookie] = cookies;
        expect(cookie.httpOnly && cookie.secure).toBe(true);
        expect(cookie.sameSite === "Strict").toBe(true);

        expect(events.verifications).toBe(0);
        await fillVerification(page);
        await activate();
        await assertStatus(page, checked);
        await expectCodeCleared(page);
        expect(events.verifications).toBe(1);
        expect(events.verificationsValid).toBe(true);
        expect(events.unexpected).toBe(0);
      });
    });
  }
}

for (const input of ["mouse", "touch", "space"] as const) {
  test.describe(`${input} activation across offers`, () => {
    if (input === "touch") {
      test.use({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 360, height: 640 },
      });
    }

    test("requires a fresh activation for each Continue offer", async ({
      context,
      page,
    }) => {
      const invitation = makeInvitation("sign");
      const redeem = holdReply();
      const continuation = holdReply();
      const events = await installBroker(context, {
        invitation,
        redeem: "lost",
        continuations: ["lost"],
        hold: { redeem: redeem.until, continue: continuation.until },
      });
      const session =
        input === "touch" ? await context.newCDPSession(page) : undefined;

      async function press() {
        if (input === "space") {
          await page.keyboard.down("Space");
          return;
        }
        const point = await actionCenter(page);
        if (session) {
          await session.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [point],
          });
        } else {
          await page.mouse.move(point.x, point.y);
          await page.mouse.down();
        }
      }

      async function release() {
        if (input === "space") {
          await page.keyboard.up("Space");
        } else if (session) {
          await session.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        } else {
          await page.mouse.up();
        }
      }

      async function releaseAfterOffer(gate: ReturnType<typeof holdReply>) {
        expect(await actionEnabled(page)).toBe(false);
        await press();
        gate.release();
        await expectContinuation(page);
        await release();
        expect(await actionEnabled(page)).toBe(true);
      }

      try {
        await openLanding(page, "/s", invitation);
        await arm(page);
        await page.keyboard.press("Enter");
        await expect.poll(() => events.redeems).toBe(1);
        await releaseAfterOffer(redeem);
        expect(events.continuations).toBe(0);

        await press();
        await release();
        await expect.poll(() => events.continuations).toBe(1);
        await releaseAfterOffer(continuation);
        expect(events.continuations).toBe(1);

        await press();
        await release();
        await assertStatus(page, accepted);
      } finally {
        redeem.release();
        continuation.release();
      }
      expect(events.starts).toBe(1);
      expect(events.redeems).toBe(1);
      expect(events.continuationsValid).toBe(true);
      expect(events.sequences).toEqual([1, 2]);
      expect(events.unexpected).toBe(0);
    });
  });
}

test("accepts a native non-pointer activation on each offer", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    redeem: "lost",
    continuations: ["lost"],
  });
  const session = await context.newCDPSession(page);
  // Chromium uses Alt for access keys and adds Control on macOS.
  const key = {
    key: "c",
    code: "KeyC",
    windowsVirtualKeyCode: 67,
    modifiers: process.platform === "darwin" ? 3 : 1,
  };
  await openLanding(page, "/s", invitation);
  await arm(page);
  await page.keyboard.press("Enter");
  for (const sequence of [1, 2]) {
    await expectContinuation(page);
    await page.getByRole("button", { name: "Continue" }).evaluate((button) => {
      button.setAttribute("accesskey", "c");
    });
    // This test-only shortcut lets the browser activate the button directly.
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      ...key,
      text: "c",
      unmodifiedText: "c",
    });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    await expect.poll(() => events.continuations).toBe(sequence);
  }
  await assertStatus(page, accepted);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.continuationsValid).toBe(true);
  expect(events.sequences).toEqual([1, 2]);
  expect(events.unexpected).toBe(0);
});

test("keeps invitations for another landing family inert", async ({
  context,
  page,
}) => {
  const events = await installBroker(context);
  await openLanding(page, "/s", makeInvitation("view"));
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  await openLanding(page, "/exit");
  await openLanding(page, "/v", makeInvitation("sign"));
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  expect(events.starts + events.redeems + events.continuations).toBe(0);
});

for (const failure of [
  "duplicate",
  "oversized",
  "wrong-type",
  "denied",
  "old-proof",
  "invalid-challenge",
] as const) {
  test(`rejects a ${failure} continuation reply`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      redeem: "lost",
      continuations: [failure],
    });
    await openLanding(page, "/s", invitation);
    await arm(page);
    await page.keyboard.press("Enter");
    await expectContinuation(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, unavailable);
    expect(await actionEnabled(page)).toBe(false);
    expect(events.continuationsValid).toBe(true);
    expect(events.sequences).toEqual([1]);
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(1);
    expect(events.unexpected).toBe(0);
  });
}

test("rejects a crossed reply when two tabs share the same origin", async ({
  context,
  page,
}) => {
  const invitationByTab = new WeakMap<Page, string>();
  const events = await installBroker(context, {
    invitation: (initiator) => invitationByTab.get(initiator),
    redeem: "lost",
    continuations: (initiator) => (initiator === page ? [] : ["crossed"]),
  });

  async function requestCode(initiator: Page, expected: string) {
    const invitation = makeInvitation("sign");
    invitationByTab.set(initiator, invitation);
    await openLanding(initiator, "/s", invitation);
    await arm(initiator);
    await initiator.keyboard.press("Enter");
    await expectContinuation(initiator);
    await initiator.keyboard.press("Enter");
    await assertStatus(initiator, expected);
    expect(await actionEnabled(initiator)).toBe(expected === accepted);
  }

  await requestCode(page, accepted);
  await requestCode(await context.newPage(), unavailable);
  expect(events.starts).toBe(2);
  expect(events.redeems).toBe(2);
  expect(events.continuations).toBe(2);
  expect(events.continuationsValid).toBe(true);
  expect(events.sequences).toEqual([1, 1]);
  expect((await context.cookies()).length).toBe(2);
  expect(events.unexpected).toBe(0);
});

test("ignores delayed redemption and older continuation replies", async ({
  context,
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    let continuations = 0;
    window.fetch = async (target, options) => {
      const response = await send(target, options);
      const step =
        target === "/signing/guest/redeem"
          ? "redeem"
          : target === "/signing/guest/continue"
            ? `continue${++continuations}`
            : "";
      if (!step) return response;

      // Hold a fully received synthetic reply beyond abort in this document.
      const delayed = new Response(await response.arrayBuffer(), {
        headers: response.headers,
        status: response.status,
      });
      Object.defineProperty(delayed, "url", { value: response.url });
      const fields = document.documentElement.dataset;
      fields[step] = "held";
      await new Promise<void>((release) => {
        window.addEventListener(`synthetic-release-${step}`, () => release(), {
          once: true,
        });
      });
      fields[step] = "released";
      return delayed;
    };
  });

  async function awaitHeld(step: string) {
    await expect
      .poll(() =>
        page.evaluate((step) => document.documentElement.dataset[step], step),
      )
      .toBe("held");
  }

  const invitation = makeInvitation("sign");
  const events = await installBroker(context, { invitation });
  await openLanding(page, "/s", invitation);
  await arm(page);
  await page.keyboard.press("Enter");
  await awaitHeld("redeem");
  await page.clock.fastForward(15_001);
  await expectContinuation(page);

  await page.keyboard.press("Enter");
  await awaitHeld("continue1");
  await page.clock.fastForward(15_001);
  await expectContinuation(page);

  await page.keyboard.press("Enter");
  await awaitHeld("continue2");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("synthetic-release-continue1"));
    window.dispatchEvent(new Event("synthetic-release-redeem"));
  });
  await assertStatus(page, "Continuing your verification request…");
  expect(await actionEnabled(page)).toBe(false);

  await page.evaluate(() => {
    window.dispatchEvent(new Event("synthetic-release-continue2"));
  });
  await assertStatus(page, accepted);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.continuations).toBe(2);
  expect(events.continuationsValid).toBe(true);
  expect(events.sequences).toEqual([1, 2]);
  expect(events.unexpected).toBe(0);
});

test("ends continuation at the document deadline", async ({
  context,
  page,
}) => {
  await page.clock.install();
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    redeem: "lost",
    hold: { continue: gate.until },
  });
  try {
    await openLanding(page, "/s", invitation);
    await arm(page);
    await page.keyboard.press("Enter");
    await expectContinuation(page);
    await page.clock.fastForward(55_000);
    await page.keyboard.press("Enter");
    await expect.poll(() => events.continuations).toBe(1);
    await page.clock.fastForward(5_001);
    await assertStatus(page, unavailable);
    expect(await actionEnabled(page)).toBe(false);
    expect(
      await page.evaluate(
        () => document.documentElement.dataset.continuationAborted === "yes",
      ),
    ).toBe(true);
  } finally {
    gate.release();
  }
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.sequences).toEqual([1]);
  expect(events.unexpected).toBe(0);
});

for (const correction of [0, 10_000]) {
  const deadline = correction === 0 ? "original" : "shortened";
  test(`keeps the ${deadline} shell deadline after clock rollback`, async ({
    context,
    page,
  }) => {
    await page.clock.install();
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      redeem: "lost",
      hold: { continue: gate.until },
    });
    try {
      await openLanding(page, "/s", invitation);
      await arm(page);
      await page.clock.fastForward(290_000 - correction);
      if (correction > 0) {
        const wallTime = await page.evaluate(() => Date.now());
        await page.clock.setSystemTime(wallTime + correction);
      }

      await page.keyboard.press("Enter");
      await expectContinuation(page);
      await page.keyboard.press("Enter");
      await expect.poll(() => events.continuations).toBe(1);

      const wallTime = await page.evaluate(() => Date.now());
      await page.clock.setSystemTime(wallTime - 60_000);
      await page.clock.fastForward(10_001);
      await assertStatus(page, unavailable);
      expect(await actionEnabled(page)).toBe(false);
      expect(
        await page.evaluate(
          () => document.documentElement.dataset.continuationAborted === "yes",
        ),
      ).toBe(true);
    } finally {
      gate.release();
    }
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(1);
    expect(events.sequences).toEqual([1]);
    expect(events.unexpected).toBe(0);
  });
}

test("ends the flow after three lost continuation replies", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    redeem: "lost",
    continuations: ["lost", "lost", "lost"],
  });
  await openLanding(page, "/s", invitation);
  await arm(page);
  await page.keyboard.press("Enter");
  for (let attempt = 1; attempt <= 3; attempt++) {
    await expectContinuation(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => events.continuations).toBe(attempt);
  }
  await assertStatus(page, unavailable);
  expect(await actionEnabled(page)).toBe(false);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.sequences).toEqual([1, 2, 3]);
  expect(events.continuationsValid).toBe(true);
  expect(events.unexpected).toBe(0);
});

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

for (const stage of [
  "landing",
  "code entry",
  "verification",
  "access notice",
  "electronic consent",
  "document preview",
  "field editor",
  "guest exit",
] as const) {
  test(`restores the same neutral landing after ${stage}`, async () => {
    const browser = await chromium.launch({
      channel: "chromium",
      ignoreDefaultArgs: ["--disable-back-forward-cache"],
    });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      const invitation = makeInvitation("sign");
      const disclosed =
        stage === "access notice" ||
        stage === "electronic consent" ||
        stage === "document preview" ||
        stage === "field editor";
      const events = await installBroker(context, {
        invitation,
        allowHistoryRestore: stage !== "landing",
        observeNotice: disclosed,
        fieldPlan: stage === "field editor" ? {} : undefined,
      });
      if (stage === "landing") {
        await openLanding(page, "/s", invitation);
        expect(await actionEnabled(page)).toBe(true);
      } else {
        await requestVerificationCode(page, invitation);
        await fillVerification(page);
        if (stage === "verification" || disclosed) {
          await page.keyboard.press("Enter");
          await assertStatus(page, checked);
          if (disclosed) {
            await page.keyboard.press("Enter");
            await assertStatus(page, opened);
          }
          if (stage === "electronic consent" || stage === "field editor") {
            await consentButton(page).press("Enter");
            await assertStatus(page, recorded);
          }
          if (stage === "document preview") {
            await previewButton(page, 1).press("Enter");
            await expect(page.getByRole("img")).toBeVisible();
          }
          if (stage === "field editor") {
            await fieldPlanButton(page).press("Enter");
            await signatureField(page).fill("Synthetic entry");
          }
        } else if (stage === "guest exit") {
          await exitButton(page).press("Enter");
          await expectLocalExit(page);
          await expect.poll(() => events.logouts).toBe(1);
        }
      }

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
              expression: `(() => {
                const instructions = document.querySelector("#request-instructions");
                const action = document.querySelector("button");
                const entry = document.querySelector("#code-entry");
                const exit = document.querySelector("#exit-action");
                const input = document.querySelector("#verification-code");
                const notice = document.querySelector("#access-notice");
                const view = document.querySelector("#document-view");
                const editor = document.querySelector("#field-editor");
                return {
                  persisted: document.documentElement?.dataset.persisted === "yes",
                  cleared: location.pathname === "/s" && !location.hash &&
                    history.state === null,
                  instructionsVisible: instructions?.hidden === false,
                  neutralAction: action?.hidden === false && action.disabled &&
                    action.textContent === "Send verification code",
                  exitDisabled: exit?.hidden === true && exit.disabled,
                  codeCleared: entry?.hidden === true && input?.value === "" &&
                    input.disabled && input.autocomplete === "off" &&
                    !input.hasAttribute("aria-invalid"),
                  noticeCleared: notice?.hidden && !notice.textContent &&
                    document.querySelector("#title")?.textContent === "Verify your access",
                  noticeRetired: document.documentElement?.dataset.noticeRetired === "true",
                  documentCleared: view?.hidden === true && !view.childElementCount,
                  editorCleared: editor?.hidden === true && !editor.childElementCount,
                  editorRetired: document.documentElement?.dataset.fieldEditorRetired === "true",
                  denied: document.querySelector('[role="status"]')?.textContent ===
                    ${JSON.stringify(unavailable)}
                };
              })()`,
              returnByValue: true,
            })
            .catch(() => undefined);
          return reply?.result.value;
        })
        .toEqual({
          persisted: true,
          cleared: true,
          instructionsVisible: true,
          neutralAction: true,
          exitDisabled: true,
          codeCleared: true,
          noticeCleared: true,
          noticeRetired: disclosed,
          documentCleared: true,
          editorCleared: true,
          editorRetired: stage === "field editor",
          denied: true,
        });
      const started = stage === "landing" ? 0 : 1;
      expect(events.starts).toBe(started);
      expect(events.redeems).toBe(started);
      expect(events.verifications).toBe(
        stage === "verification" || disclosed ? 1 : 0,
      );
      expect(events.notices).toBe(disclosed ? 1 : 0);
      expect(events.consents).toBe(
        stage === "electronic consent" || stage === "field editor" ? 1 : 0,
      );
      expect(events.fieldPlans).toBe(stage === "field editor" ? 1 : 0);
      expect(events.fieldPlansValid).toBe(true);
      expect(events.documents).toHaveLength(
        stage === "document preview" ? 1 : 0,
      );
      expect(events.consentsValid).toBe(true);
      expect(events.noticesValid).toBe(true);
      expect(events.verificationsValid).toBe(true);
      expect(events.logouts).toBe(stage === "guest exit" ? 1 : 0);
      expect(events.logoutsValid).toBe(true);
      expect(events.continuations + events.unexpected).toBe(0);
    } finally {
      await browser.close();
    }
  });
}

for (const step of [
  "start",
  "redeem",
  "continue",
  "verify",
  "notice",
  "logout",
] as const) {
  const fields = {
    start: "starts",
    redeem: "redeems",
    continue: "continuations",
    verify: "verifications",
    notice: "notices",
    logout: "logouts",
  } as const;
  const count = (events: Awaited<ReturnType<typeof installBroker>>) =>
    events[fields[step]];
  const markers = {
    start: "aborted",
    redeem: "aborted",
    continue: "continuationAborted",
    verify: "verificationAborted",
    notice: "noticeAborted",
    logout: "logoutAborted",
  } as const;
  const marker = markers[step];
  test(`aborts ${step} on document navigation`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      hold: { [step]: gate.until },
      redeem: step === "continue" ? "lost" : undefined,
    });
    let cancelled = false;
    const command = step === "notice" ? "open-notice" : step;
    page.on("requestfailed", (request) => {
      if (request.url() === `${origin}/signing/guest/${command}`) {
        cancelled = request.failure()?.errorText === "net::ERR_ABORTED";
      }
    });

    try {
      await openLanding(page, "/s", invitation);
      await arm(page);
      await page.evaluate((marker) => {
        window.addEventListener("pagehide", (event) => {
          const aborted = document.documentElement.dataset[marker] === "yes";
          if (event.isTrusted && aborted) {
            // Expose only a test marker to the same-origin exit document.
            sessionStorage.setItem("synthetic-navigation-abort", "yes");
          }
        });
      }, marker);
      await page.keyboard.press("Enter");
      if (step === "continue") {
        await expectContinuation(page);
        await page.keyboard.press("Enter");
      }
      if (step === "verify" || step === "notice") {
        await expectCodeEntry(page);
        await fillVerification(page);
        await page.keyboard.press("Enter");
        if (step === "notice") {
          await assertStatus(page, checked);
          await page.keyboard.press("Enter");
          await assertStatus(page, opening);
        }
      }
      if (step === "logout") {
        await expectCodeEntry(page);
        await fillVerification(page);
        await exitButton(page).press("Enter");
        await expectLocalExit(page);
      }
      await expect.poll(() => count(events)).toBe(1);
      expect(
        await page.evaluate(
          (marker) => document.documentElement.dataset[marker] === "yes",
          marker,
        ),
      ).toBe(false);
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
    expect(events.continuations).toBe(step === "continue" ? 1 : 0);
    expect(events.verifications).toBe(
      step === "verify" || step === "notice" ? 1 : 0,
    );
    expect(events.notices).toBe(step === "notice" ? 1 : 0);
    expect(events.noticesValid).toBe(true);
    expect(events.logouts).toBe(step === "logout" ? 1 : 0);
    expect(events.logoutsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });

  test(`aborts ${step} on visibility teardown`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      hold: { [step]: gate.until },
      redeem: step === "continue" ? "lost" : undefined,
    });
    try {
      await openLanding(page, "/s", invitation);
      await arm(page);
      await page.keyboard.press("Enter");
      if (step === "continue") {
        await expectContinuation(page);
        await page.keyboard.press("Enter");
      }
      if (step === "verify" || step === "notice") {
        await expectCodeEntry(page);
        await fillVerification(page);
        await page.keyboard.press("Enter");
        if (step === "notice") {
          await assertStatus(page, checked);
          await page.keyboard.press("Enter");
          await assertStatus(page, opening);
        }
      }
      if (step === "logout") {
        await expectCodeEntry(page);
        await fillVerification(page);
        await exitButton(page).press("Enter");
        await expectLocalExit(page);
      }
      await expect.poll(() => count(events)).toBe(1);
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
      (field) => document.documentElement.dataset[field] === "yes",
      marker,
    );
    if (step === "verify") await expectCodeCleared(page);
    expect(aborted).toBe(true);
    expect(events.starts).toBe(1);
    expect(events.redeems).toBe(step === "start" ? 0 : 1);
    expect(events.continuations).toBe(step === "continue" ? 1 : 0);
    expect(events.verifications).toBe(
      step === "verify" || step === "notice" ? 1 : 0,
    );
    expect(events.notices).toBe(step === "notice" ? 1 : 0);
    expect(events.noticesValid).toBe(true);
    expect(events.logouts).toBe(step === "logout" ? 1 : 0);
    expect(events.logoutsValid).toBe(true);
  });
}

test("aborts a start at its deadline", async ({ context, page }) => {
  const gate = holdReply();
  const events = await installBroker(context, {
    hold: { start: gate.until },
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

test("verifies an exact code and keeps the result private", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    observeVerified: true,
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  const privateMarker = /g[lbitcs]1\./;
  let consolePrivate = false;
  page.on("console", (message) => {
    const output = message.text();
    const privateOutput =
      privateMarker.test(output) || output.includes(syntheticCode);
    consolePrivate ||= privateOutput;
  });
  await requestVerificationCode(page, invitation);
  expect(events.verifications).toBe(0);

  for (const invalid of ["", "1234567", "１２３４５６７８", "12 345678"]) {
    await fillVerification(page, invalid);
    await page.keyboard.press("Enter");
    await assertStatus(page, invalidCode);
  }
  await pasteVerification(page, syntheticCode + "9");
  expect(
    await page.evaluate(
      (length) =>
        document.querySelector<HTMLInputElement>("input")?.value.length ===
        length,
      syntheticCode.length + 1,
    ),
  ).toBe(true);
  await page.keyboard.press("Enter");
  await assertStatus(page, invalidCode);

  await pasteVerification(page, syntheticCode + "\n");
  await assertStatus(page, invalidCode);
  expect(
    await page.evaluate(
      () => document.querySelector<HTMLInputElement>("input")?.value === "",
    ),
  ).toBe(true);
  await pasteVerification(page, syntheticCode);
  await page.evaluate(() => {
    document.querySelector("button")?.click();
    const input = document.querySelector("input");
    input?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  expect(events.verifications).toBe(0);
  await page.keyboard.press("Enter");
  await assertStatus(page, checked);
  await expectCodeCleared(page);
  await noticeButton(page).evaluate((button) => {
    (button as HTMLButtonElement).click();
  });

  expect(events.verifications).toBe(1);
  expect(events.notices).toBe(0);
  expect(events.verificationsValid).toBe(true);
  expect(events.continuations + events.logouts + events.unexpected).toBe(0);
  expect(consolePrivate).toBe(false);
  expect(
    await page.evaluate(
      async ({ marker, code }) => {
        const fields = document.documentElement.dataset;
        const visible = document.body.textContent ?? "";
        return (
          fields.verifiedInstalled === "true" &&
          fields.optionsOk === "true" &&
          location.href === location.origin + "/s" &&
          history.state === null &&
          document.scripts.length === 0 &&
          document.querySelector("button") === document.activeElement &&
          document.activeElement?.textContent === "Show access notice" &&
          !new RegExp(marker).test(visible) &&
          !visible.includes(code) &&
          !document.cookie &&
          localStorage.length === 0 &&
          sessionStorage.length === 0 &&
          (await indexedDB.databases()).length === 0 &&
          (await caches.keys()).length === 0
        );
      },
      { marker: privateMarker.source, code: syntheticCode },
    ),
  ).toBe(true);
  const cookies = await context.cookies();
  expect(cookies.length).toBe(1);
  const [cookie] = cookies;
  expect(
    cookie.name.startsWith("__Secure-oc-guest-session-") &&
      cookie.httpOnly &&
      cookie.secure &&
      cookie.sameSite === "Strict" &&
      cookie.path === "/signing/guest/",
  ).toBe(true);
});

test("rotates denied code entry and requires a new key press", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const hold = holdReply();
  const deniedCode = "00123457";
  const events = await installBroker(context, {
    invitation,
    hold: { verify: hold.until },
    verifications: ["retry", "success"],
    codes: [deniedCode, syntheticCode],
  });
  try {
    await requestVerificationCode(page, invitation);
    await fillVerification(page, deniedCode);
    await page.keyboard.down("Enter");
    await expect.poll(() => events.verifications).toBe(1);
    await assertStatus(page, checking);
    await expectCodeCleared(page);
    expect(await actionEnabled(page)).toBe(false);
    await page.keyboard.down("Enter");
    expect(events.verifications).toBe(1);

    hold.release();
    await expectCodeEntry(page, retryCode);
    expect((await context.cookies()).length).toBe(1);
    await fillVerification(page);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await assertStatus(page, retryCode);
    expect(events.verifications).toBe(1);

    await page.keyboard.press("Enter");
    await assertStatus(page, checked);
    expect(events.verifications).toBe(2);
    expect(events.verificationsValid).toBe(true);
    expect(events.continuations + events.unexpected).toBe(0);
  } finally {
    hold.release();
  }
});

for (const kind of [
  "lost",
  "denied",
  "crossed-flow",
  "crossed-challenge",
  "old-proof",
  "old-tab",
  "extra-field",
  "duplicate",
  "oversized",
  "wrong-type",
] as const) {
  test(`ends verification on a ${kind} reply`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      verifications: [kind],
    });
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, unavailable);
    await expectCodeCleared(page);
    await page.keyboard.press("Enter");
    expect(await actionEnabled(page)).toBe(false);
    expect(events.verifications).toBe(1);
    expect(events.verificationsValid).toBe(true);
    expect(events.continuations + events.unexpected).toBe(0);
  });
}

test("discards a verification reply released after its deadline", async ({
  context,
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (target, options) => {
      const response = await send(target, options);
      if (target !== "/signing/guest/verify") return response;

      // Hold a complete synthetic reply even when the local request aborts.
      const delayed = new Response(await response.arrayBuffer(), {
        headers: response.headers,
        status: response.status,
      });
      Object.defineProperty(delayed, "url", { value: response.url });
      const fields = document.documentElement.dataset;
      fields.delayedVerification = "held";
      await new Promise<void>((release) => {
        window.addEventListener(
          "synthetic-release-verification",
          () => release(),
          { once: true },
        );
      });
      fields.delayedVerification = "released";
      return delayed;
    };
  });
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    observeVerified: true,
  });
  await requestVerificationCode(page, invitation);
  await fillVerification(page);
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.delayedVerification),
    )
    .toBe("held");
  await page.clock.fastForward(15_001);
  await assertStatus(page, unavailable);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("synthetic-release-verification"));
  });
  expect(
    await page.evaluate(() => {
      const fields = document.documentElement.dataset;
      return (
        fields.delayedVerification === "released" &&
        fields.verificationAborted === "yes" &&
        fields.verifiedInstalled === undefined
      );
    }),
  ).toBe(true);
  await assertStatus(page, unavailable);
  await expectCodeCleared(page);
  expect(events.verifications).toBe(1);
  expect(events.verificationsValid).toBe(true);
  expect(events.continuations + events.unexpected).toBe(0);
});

test("keeps the original code deadline after denial and rollback", async ({
  context,
  page,
}) => {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 2_000);
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { redeem: gate.until },
    verifications: ["retry"],
  });
  try {
    await openLanding(page, "/s", invitation);
    await arm(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => events.redeems).toBe(1);
    await page.clock.fastForward(10_000);
    gate.release();
    await expectCodeEntry(page);

    // Code entry survives the independent initial flow budget.
    await page.clock.fastForward(70_000);
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await expectCodeEntry(page, retryCode);
    const wallTime = await page.evaluate(() => Date.now());
    await page.clock.setSystemTime(wallTime - 360_000);

    await page.clock.fastForward(215_000);
    expect(await actionEnabled(page)).toBe(true);
    await fillVerification(page);
    await page.clock.fastForward(5_001);
    await assertStatus(page, unavailable);
    await expectCodeCleared(page);
    await page.keyboard.press("Enter");
    expect(events.verifications).toBe(1);
    expect(events.verificationsValid).toBe(true);
    expect(events.continuations + events.unexpected).toBe(0);
  } finally {
    gate.release();
  }
});

test("clears unsubmitted code on navigation and history return", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, { invitation });
  await requestVerificationCode(page, invitation);
  await fillVerification(page);
  await openLanding(page, "/exit");
  await page.goBack();
  await assertStatus(page, unavailable);
  await expectCodeCleared(page);
  expect(await actionEnabled(page)).toBe(false);
  expect(events.verifications + events.continuations + events.unexpected).toBe(
    0,
  );
});

for (const family of ["signer", "viewer"] as const) {
  test.describe(`${family} guest exits`, () => {
    if (family === "viewer") {
      test.use({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 360, height: 640 },
      });
    }

    for (const stage of ["code entry", "retry", "verified"] as const) {
      test(`exits after ${stage} with only the current proofs`, async ({
        context,
        page,
      }) => {
        const invitation = makeInvitation(
          family === "signer" ? "sign" : "view",
        );
        const gate = holdReply();
        const logout =
          stage === "retry"
            ? "lost"
            : stage === "verified" && family === "signer"
              ? "denied"
              : undefined;
        const events = await installBroker(context, {
          family,
          invitation,
          hold: { logout: gate.until },
          logout,
          verifications: [stage === "retry" ? "retry" : "success"],
        });
        const exit = exitButton(page);
        try {
          await requestVerificationCode(
            page,
            invitation,
            family === "signer" ? "/s" : "/v",
          );
          if (stage !== "code entry") {
            await fillVerification(page);
            await page.keyboard.press("Enter");
            if (stage === "retry") await expectCodeEntry(page, retryCode);
            else await assertStatus(page, checked);
          }
          if (stage !== "verified") {
            await fillVerification(page);
            await page.keyboard.press("Tab");
          }
          await page.keyboard.press("Tab");
          await expect(exit).toBeFocused();
          expect(
            await exit.evaluate(
              (button) =>
                button.getBoundingClientRect().height >= 44 &&
                button.getBoundingClientRect().width >= 44,
            ),
          ).toBe(true);

          await exit.evaluate((button) =>
            (button as HTMLButtonElement).click(),
          );
          expect(events.logouts).toBe(0);
          if (family === "viewer") {
            await exit.tap();
          } else {
            await page.keyboard.down("Enter");
            await page.keyboard.down("Enter");
            await page.keyboard.up("Enter");
          }
          await expectLocalExit(page);
          await expect.poll(() => events.logouts).toBe(1);
          expect(events.logoutsValid).toBe(true);
          expect(events.verifiedLogouts).toBe(stage === "verified" ? 1 : 0);

          // The previous controls are already inert while the reply is held.
          await page.keyboard.press("Enter");
          expect(events.logouts).toBe(1);
          expect(
            await page.evaluate(
              () => document.documentElement.dataset.optionsOk === "true",
            ),
          ).toBe(true);
        } finally {
          gate.release();
        }
        const expected = logout === "lost" ? "lost" : logout ? "400" : "204";
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.dataset.logoutResult ?? "pending",
            ),
          )
          .toBe(expected);
        await expectLocalExit(page);
        await expect
          .poll(async () => (await context.cookies()).length)
          .toBe(logout ? 1 : 0);
        expect(events.logouts).toBe(1);
        expect(events.verifications).toBe(stage === "code entry" ? 0 : 1);
        expect(events.continuations + events.unexpected).toBe(0);
      });
    }
  });
}

test("sends one logout for overlapping trusted pointer clicks", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { logout: gate.until },
  });

  try {
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    const bounds = await exitButton(page).boundingBox();
    if (!bounds) throw new Error("Missing guest exit button.");
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await page.evaluate(() => {
      const fields = document.documentElement.dataset;
      let trustedClicks = 0;
      document.addEventListener(
        "click",
        (event) => {
          if (event.isTrusted) {
            trustedClicks += 1;
            fields.trustedExitClicks = String(trustedClicks);
          }
        },
        { capture: true },
      );
    });

    await page.mouse.click(x, y);
    await expect.poll(() => events.logouts).toBe(1);
    await expectLocalExit(page);
    // The button disappears on exit. Click its original location again.
    await page.mouse.click(x, y);
    expect(
      await page.evaluate(() => {
        const fields = document.documentElement.dataset;
        return fields.trustedExitClicks === "2" && !fields.logoutResult;
      }),
    ).toBe(true);
    await assertStatus(page, exited);
  } finally {
    gate.release();
  }

  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.logoutResult),
    )
    .toBe("204");
  await assertStatus(page, exited);
  await expectCodeCleared(page);
  expect(events.starts).toBe(1);
  expect(events.redeems).toBe(1);
  expect(events.logouts).toBe(1);
  expect(events.logoutsValid).toBe(true);
  expect(events.exits).toBe(0);
  expect(events.verifications + events.continuations + events.unexpected).toBe(
    0,
  );
});

test("requires fresh exit activation after verification", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { verify: gate.until },
    logout: "redirect",
  });
  const exit = exitButton(page);
  try {
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    await exit.focus();
    await page.keyboard.down("Space");
    await verificationInput(page).focus();
    await page.keyboard.press("Enter");
    await assertStatus(page, checking);
    await expect(exit).toBeDisabled();
    gate.release();
    await assertStatus(page, checked);
    await page.keyboard.press("Tab");
    await expect(exit).toBeFocused();
    await page.keyboard.up("Space");
    await assertStatus(page, checked);
    expect(events.logouts).toBe(0);

    await page.keyboard.press("Space");
    await expectLocalExit(page);
    await expect.poll(() => events.logouts).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.logoutResult),
      )
      .toBe("lost");
    await expectLocalExit(page);
    expect(events.verifiedLogouts).toBe(1);
    expect(events.logoutsValid).toBe(true);
    expect(events.exits + events.unexpected).toBe(0);
  } finally {
    gate.release();
  }
});

test("exits one tab while a separate guest flow remains usable", async ({
  context,
  page,
}) => {
  const invitations = new WeakMap<Page, string>();
  const events = await installBroker(context, {
    invitation: (initiator) => invitations.get(initiator),
  });
  const other = await context.newPage();
  for (const initiator of [page, other]) {
    const invitation = makeInvitation("sign");
    invitations.set(initiator, invitation);
    await requestVerificationCode(initiator, invitation);
  }
  expect((await context.cookies()).length).toBe(2);

  await exitButton(page).press("Enter");
  await expectLocalExit(page);
  await expect.poll(async () => (await context.cookies()).length).toBe(1);
  await expectCodeEntry(other);
  await fillVerification(other);
  await other.keyboard.press("Enter");
  await assertStatus(other, checked);
  await exitButton(other).press("Enter");
  await expectLocalExit(other);
  await expect.poll(async () => (await context.cookies()).length).toBe(0);

  expect(events.logouts).toBe(2);
  expect(events.verifiedLogouts).toBe(1);
  expect(events.logoutsValid && events.verificationsValid).toBe(true);
  expect(events.continuations + events.unexpected).toBe(0);
});

test("keeps the other verified tab usable after a lost logout reply", async ({
  context,
  page,
}) => {
  const invitations = new WeakMap<Page, string>();
  const events = await installBroker(context, {
    invitation: (initiator) => invitations.get(initiator),
    logout: "lost",
  });
  const other = await context.newPage();
  for (const initiator of [page, other]) {
    const invitation = makeInvitation("sign");
    invitations.set(initiator, invitation);
    await requestVerificationCode(initiator, invitation);
    await fillVerification(initiator);
    await initiator.keyboard.press("Enter");
    await assertStatus(initiator, checked);
  }
  expect((await context.cookies()).length).toBe(2);

  await exitButton(page).press("Enter");
  await expectLocalExit(page);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.logoutResult),
    )
    .toBe("lost");
  await expectLocalExit(page);
  expect(events.logouts).toBe(1);
  expect((await context.cookies()).length).toBe(2);
  await assertStatus(other, checked);
  await exitButton(other).press("Enter");
  await expectLocalExit(other);
  await expect.poll(() => events.verifiedLogouts).toBe(2);
  expect(events.logoutsValid && events.verificationsValid).toBe(true);
  expect(events.continuations + events.unexpected).toBe(0);
});

for (const [deadline, advance, budget] of [
  ["request", 0, 15_000],
  ["code entry", 299_000, 1_000],
] as const) {
  test(`bounds the exit by the ${deadline} deadline`, async ({
    context,
    page,
  }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 2_000);
    const invitation = makeInvitation("sign");
    const gate = holdReply();
    const events = await installBroker(context, {
      invitation,
      hold: { logout: gate.until },
    });
    const aborted = () =>
      page.evaluate(
        () => document.documentElement.dataset.logoutAborted === "yes",
      );
    try {
      await requestVerificationCode(page, invitation);
      if (advance) await page.clock.fastForward(advance);
      await fillVerification(page);
      await exitButton(page).press("Enter");
      await expectLocalExit(page);
      await expect.poll(() => events.logouts).toBe(1);

      await page.clock.fastForward(budget - 1);
      expect(await aborted()).toBe(false);
      await page.clock.fastForward(2);
      expect(await aborted()).toBe(true);
    } finally {
      gate.release();
    }
    await expectLocalExit(page);
    expect(events.logouts).toBe(1);
    expect(events.logoutsValid).toBe(true);
    expect(events.verifications + events.unexpected).toBe(0);
  });
}

async function assertNoticeCleared(page: Page, hadDisplay = false) {
  expect(
    await page.evaluate((retired) => {
      const panel = document.querySelector("#access-notice");
      const fields = document.documentElement.dataset;
      const title = document.querySelector("#title")?.textContent;
      return (
        panel?.hasAttribute("hidden") &&
        panel.childElementCount === 0 &&
        title === "Verify your access" &&
        (retired
          ? fields.noticeRetired === "true"
          : fields.noticeInstalled === undefined)
      );
    }, hadDisplay),
  ).toBe(true);
}

for (const [family, mode, activation] of [
  ["signer", "standard", "keyboard"],
  ["signer", "sealed", "mouse"],
  ["viewer", "standard", "touch"],
] as const) {
  test.describe("access notice for " + family + " in " + mode + " mode", () => {
    test.use({
      hasTouch: activation === "touch",
      viewport: { width: 320, height: 640 },
    });

    test("opens with " + activation, async ({ context, page }) => {
      const path = family === "signer" ? "/s" : "/v";
      const invitation = makeInvitation(family === "signer" ? "sign" : "view");
      const expiresAt = Date.now() + 3_600_000;
      const events = await installBroker(context, {
        family,
        invitation,
        notice: { mode, expiresAt },
        observeNotice: true,
      });
      let leaked = false;
      page.on("console", (message) => {
        leaked ||= /g[lbitcs]1\./.test(message.text());
      });
      page.on("pageerror", () => {
        leaked = true;
      });
      await requestVerificationCode(page, invitation, path);
      const historyLength = await page.evaluate(() => history.length);
      await fillVerification(page);
      await page.keyboard.press("Enter");
      await assertStatus(page, checked);
      await expect(noticeButton(page)).toBeFocused();
      await assertNoticeCleared(page);
      expect(events.notices).toBe(0);

      await noticeButton(page).evaluate((button) => {
        (button as HTMLButtonElement).click();
      });
      expect(events.notices).toBe(0);
      if (activation === "touch") await noticeButton(page).tap();
      else if (activation === "mouse") await noticeButton(page).click();
      else await page.keyboard.press("Space");

      await assertStatus(page, opened);
      const title = page.getByRole("heading", {
        name: "Document access notice",
      });
      await expect(title).toBeFocused();
      const panel = page.locator("#access-notice");
      const utc = new Date(expiresAt).toISOString().replace("Z", "456Z");
      await expect(panel.locator("time")).toHaveAttribute("datetime", utc);
      await expect(panel.locator("time")).toHaveText(
        utc.slice(0, 10) + " " + utc.slice(11, -1) + " UTC",
      );
      await expect(panel.getByText("Document access is logged.")).toBeVisible();
      await expect(panel.locator("li strong")).toHaveText([
        "Document 1",
        "Document 2",
      ]);
      await expect(panel.locator("li span")).toHaveText([
        mode === "sealed" ? "Preview and download" : "Preview only",
        "Preview and download",
      ]);
      if (family === "signer") {
        await expect(
          panel.getByRole("heading", { name: "Electronic consent" }),
        ).toBeVisible();
        await expect(panel.locator("blockquote")).toHaveText(
          "I agree to sign these documents electronically.",
        );
        await expect(
          panel.getByText(/Private signing evidence is kept for 30 days/),
        ).toBeVisible();
        await expect(
          panel.getByText(/Applicable holds extend retention/),
        ).toBeVisible();
        await expect(panel.getByText(/audited export/)).toBeVisible();
        await expect(
          panel.getByText(/address observed by the service/),
        ).toBeVisible();
      } else {
        await expect(panel.getByText("Secure send")).toBeVisible();
        await expect(panel.getByText(/sign|consent|evidence/i)).toHaveCount(0);
      }
      if (mode === "sealed") {
        await expect(
          panel.getByText(/decrypted documents stay in authorized browsers/),
        ).toBeVisible();
        await expect(
          panel.getByText(/designated administrator's assembler browser/),
        ).toBeVisible();
        await expect(
          panel.getByText(/completed documents and can be seen/),
        ).toBeVisible();
      } else {
        const sealed = panel.getByRole("heading", { name: /sealed/i });
        await expect(sealed).toHaveCount(0);
      }
      await expect(panel.getByRole("button")).toHaveText(
        mode === "sealed"
          ? []
          : [
              "Preview Document 1",
              "Preview Document 2",
              "Request download of Document 2",
            ],
      );
      await expect(panel.getByRole("link")).toHaveCount(0);
      expect(
        await page.evaluate(
          async ({ path, historyLength }) => {
            const fields = document.documentElement.dataset;
            const markup = document.documentElement.outerHTML;
            const proof = /g[lbitcs]1\./;
            const selector =
              /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;
            return (
              fields.noticeInstalled === "true" &&
              fields.optionsOk === "true" &&
              document.scripts.length === 0 &&
              !proof.test(markup) &&
              !selector.test(markup) &&
              location.href === location.origin + path &&
              history.state === null &&
              history.length === historyLength &&
              !document.cookie &&
              localStorage.length === 0 &&
              sessionStorage.length === 0 &&
              (await indexedDB.databases()).length === 0 &&
              (await caches.keys()).length === 0 &&
              document.documentElement.scrollWidth <= innerWidth
            );
          },
          { path, historyLength },
        ),
      ).toBe(true);
      expect(leaked).toBe(false);

      if (mode === "standard") await tabThroughDocumentActions(page);
      await page.keyboard.press("Tab");
      if (family === "signer") {
        await expect(consentButton(page)).toBeFocused();
        await page.keyboard.press("Tab");
      } else {
        await expect(consentButton(page)).toHaveCount(0);
      }
      expect(events.consents).toBe(0);
      expect(events.documents).toHaveLength(0);
      await expect(exitButton(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expectLocalExit(page);
      await assertNoticeCleared(page, true);
      await expect.poll(() => events.verifiedLogouts).toBe(1);
      expect(events.notices).toBe(1);
      expect(events.noticesValid && events.logoutsValid).toBe(true);
      expect(events.unexpected).toBe(0);
    });
  });
}

test("requires fresh activation and sends one notice request", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const verification = holdReply();
  const notice = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { verify: verification.until, notice: notice.until },
  });
  try {
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    await page.keyboard.down("Enter");
    await assertStatus(page, checking);
    verification.release();
    await assertStatus(page, checked);

    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(events.notices).toBe(0);
    await assertStatus(page, checked);

    const firstPress = await actionCenter(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, opening);
    await expect(exitButton(page)).toBeDisabled();
    await expect(noticeButton(page)).toBeDisabled();
    await expect.poll(() => events.notices).toBe(1);
    await page.keyboard.press("Enter");
    await page.mouse.click(firstPress.x, firstPress.y);
    expect(events.notices).toBe(1);
    expect(events.logouts).toBe(0);
    notice.release();
    await assertStatus(page, opened);
    await expect(noticeButton(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    expect(events.notices).toBe(1);
    expect(events.noticesValid).toBe(true);
  } finally {
    verification.release();
    notice.release();
  }
});

test("requires a new Space press on the notice offer", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    hold: { verify: gate.until },
  });
  try {
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    const verify = page.getByRole("button", { name: "Verify code" });
    await verify.focus();
    await page.keyboard.down("Space");
    await verificationInput(page).focus();
    await page.keyboard.press("Enter");
    await assertStatus(page, checking);
    gate.release();
    await assertStatus(page, checked);
    await expect(noticeButton(page)).toBeFocused();
    await page.keyboard.up("Space");
    expect(events.notices).toBe(0);
    await assertStatus(page, checked);
    await page.keyboard.press("Space");
    await assertStatus(page, opened);
    expect(events.notices).toBe(1);
    expect(events.noticesValid).toBe(true);
  } finally {
    gate.release();
  }
});

test("preserves final-confirmation verification and exit", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("final-confirmation");
  const events = await installBroker(context, { invitation });
  await requestVerificationCode(page, invitation);
  await fillVerification(page);
  await page.keyboard.press("Enter");
  await assertStatus(page, checked);
  await expect(noticeButton(page)).toHaveCount(0);
  await expect(exitButton(page)).toBeEnabled();
  await assertNoticeCleared(page);
  expect(events.notices).toBe(0);
});

for (const kind of [
  "lost",
  "denied",
  "redirect",
  "wrong-type",
  "cacheable",
  "oversized",
  "duplicate",
  "selector",
  "wrong-label",
  "wrong-expiry",
  "wrong-disclosure",
  "reordered",
  "crossed-purpose",
  "proof-count",
  "forbidden-download",
  "missing-download",
  "wrong-consent",
  "reused-proof",
  "duplicate-proof",
  "wrong-proof",
] as const) {
  test("refuses a " + kind + " notice reply", async ({ context, page }) => {
    const family = kind === "wrong-consent" ? "viewer" : "signer";
    const path = family === "signer" ? "/s" : "/v";
    const invitation = makeInvitation(family === "signer" ? "sign" : "view");
    const events = await installBroker(context, {
      family,
      invitation,
      notice: { reply: kind },
      observeNotice: true,
    });
    await requestVerificationCode(page, invitation, path);
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, checked);
    await page.keyboard.press("Enter");
    await assertStatus(page, unavailable);
    await assertNoticeCleared(page);
    await expect(noticeButton(page)).toHaveCount(0);
    await expect(exitButton(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    expect(events.notices).toBe(1);
    expect(events.noticesValid).toBe(true);
    expect(events.exits + events.unexpected + events.logouts).toBe(0);
  });
}

for (const reason of [
  "request timeout",
  "visibility loss",
  "crossed URL",
  "review expiry after a wall-clock rollback",
] as const) {
  test(`rejects a notice reply on ${reason}`, async ({ context, page }) => {
    await page.clock.install();
    const rollback = reason === "review expiry after a wall-clock rollback";
    const now = Date.now() + 60_000;
    if (rollback) await page.clock.pauseAt(now);
    await page.addInitScript((crossed) => {
      const send = window.fetch.bind(window);
      window.fetch = async (target, options) => {
        const response = await send(target, options);
        if (target !== "/signing/guest/open-notice") return response;

        const delayed = new Response(await response.arrayBuffer(), {
          headers: response.headers,
          status: response.status,
        });
        Object.defineProperty(delayed, "url", {
          value: crossed
            ? location.origin + "/signing/guest/verify"
            : response.url,
        });
        const fields = document.documentElement.dataset;
        fields.delayedNotice = "held";
        await new Promise<void>((release) => {
          window.addEventListener("synthetic-release-notice", () => release(), {
            once: true,
          });
        });
        fields.delayedNotice = "released";
        return delayed;
      };
    }, reason === "crossed URL");
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      notice: rollback ? { expiresAt: now + 5_000 } : undefined,
      observeNotice: true,
    });
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, checked);
    await page.keyboard.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.delayedNotice),
      )
      .toBe("held");
    if (reason === "request timeout") await page.clock.fastForward(15_001);
    if (reason === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }
    if (reason === "request timeout" || reason === "visibility loss") {
      await assertStatus(page, unavailable);
    }
    if (rollback) {
      // Cross the reviewed cutoff while the request itself is still live.
      await page.clock.setSystemTime(now - 60_000);
      await page.clock.fastForward(5_001);
      await assertStatus(page, opening);
    }

    await page.evaluate(() => {
      window.dispatchEvent(new Event("synthetic-release-notice"));
    });
    await assertStatus(page, unavailable);
    await assertNoticeCleared(page);
    await expect(exitButton(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const fields = document.documentElement.dataset;
        return (
          fields.delayedNotice === "released" && fields.noticeAborted === "yes"
        );
      }),
    ).toBe(true);
    expect(events.notices).toBe(1);
    expect(events.noticesValid).toBe(true);
  });
}

for (const reason of [
  "review expiry",
  "code expiry",
  "visibility loss",
] as const) {
  test(`clears the notice on ${reason}`, async ({ context, page }) => {
    await page.clock.install();
    const now = Date.now() + 2_000;
    await page.clock.pauseAt(now);
    const invitation = makeInvitation("sign");
    const expiresAt = now + (reason === "review expiry" ? 20_000 : 3_600_000);
    const events = await installBroker(context, {
      invitation,
      notice: { expiresAt },
      observeNotice: true,
    });
    await requestVerificationCode(page, invitation);
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, checked);
    await page.keyboard.press("Enter");
    await assertStatus(page, opened);
    if (reason === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    } else {
      // Changing the wall clock cannot renew either local deadline.
      await page.clock.setSystemTime(now - 60_000);
      const elapsed = reason === "review expiry" ? 20_001 : 300_001;
      await page.clock.fastForward(elapsed);
    }
    await assertStatus(page, unavailable);
    await assertNoticeCleared(page, true);
    await expect(noticeButton(page)).toHaveCount(0);
    await expect(exitButton(page)).toHaveCount(0);
    expect(events.notices).toBe(1);
  });
}

for (const mode of ["standard", "sealed"] as const) {
  test.describe("electronic consent in " + mode + " mode", () => {
    test.use({
      hasTouch: mode === "sealed",
      viewport: { width: 320, height: 640 },
    });

    test("records consent after a fresh activation", async ({
      context,
      page,
    }) => {
      const gate = holdReply();
      const invitation = makeInvitation("sign");
      const events = await installBroker(context, {
        invitation,
        notice: { mode },
        observeNotice: true,
        holdConsent: () => gate.until,
      });
      let leaked = false;
      page.on("console", (message) => {
        leaked ||= /g[lbitcs]1\./.test(message.text());
      });
      page.on("pageerror", () => {
        leaked = true;
      });
      try {
        await requestVerificationCode(page, invitation);
        const historyLength = await page.evaluate(() => history.length);
        await fillVerification(page);
        await page.keyboard.press("Enter");
        await assertStatus(page, checked);
        await expect(consentButton(page)).toHaveCount(0);
        if (mode === "sealed") await noticeButton(page).tap();
        else await page.keyboard.down("Enter");
        await assertStatus(page, opened);

        const button = consentButton(page);
        await expect(button).toHaveAccessibleDescription(
          "Notice version 1 I agree to sign these documents electronically.",
        );
        await expect(page.getByText("Notice version 1")).toBeVisible();
        await expect(
          page.getByText("You will confirm your signature separately."),
        ).toBeVisible();
        await button.evaluate((element) =>
          (element as HTMLButtonElement).click(),
        );
        if (mode === "standard") {
          await tabThroughDocumentActions(page);
          await page.keyboard.press("Tab");
          await expect(button).toBeFocused();
          await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
        }
        expect(events.consents).toBe(0);

        if (mode === "sealed") await button.tap();
        else await page.keyboard.press("Space");
        await assertStatus(page, recording);
        await expect(button).toBeDisabled();
        await expect(exitButton(page)).toBeDisabled();
        await page.keyboard.press("Enter");
        await expect.poll(() => events.consents).toBe(1);
        expect(events.logouts).toBe(0);
        expect(events.consentsValid).toBe(true);

        gate.release();
        await assertStatus(page, recorded);
        await expect(button).toHaveCount(0);
        await expect(exitButton(page)).toBeEnabled();
        await expect(page.getByRole("listitem")).toHaveCount(2);
        expect(
          await page.evaluate(async (length) => {
            const root = document.documentElement;
            const markup = root.outerHTML;
            const selector =
              /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;
            return (
              root.dataset.consentProofRetired === "true" &&
              root.dataset.optionsOk === "true" &&
              !/g[lbitcs]1\./.test(markup) &&
              !selector.test(markup) &&
              location.href === location.origin + "/s" &&
              history.state === null &&
              history.length === length &&
              !document.cookie &&
              localStorage.length === 0 &&
              sessionStorage.length === 0 &&
              (await indexedDB.databases()).length === 0 &&
              (await caches.keys()).length === 0 &&
              root.scrollWidth <= innerWidth
            );
          }, historyLength),
        ).toBe(true);
        expect(leaked).toBe(false);
        await exitButton(page).press("Enter");
        await expectLocalExit(page);
        await assertNoticeCleared(page, true);
        await expect.poll(() => events.verifiedLogouts).toBe(1);
        expect(events.consents).toBe(1);
        expect(events.logoutsValid && events.unexpected === 0).toBe(true);
      } finally {
        gate.release();
      }
    });
  });
}

for (const reply of [
  "lost",
  "denied",
  "wrong-type",
  "cacheable",
  "referrer",
  "duplicate",
  "oversized",
  "extra-field",
  "unconfirmed",
] as const) {
  test(`retires the consent action after a ${reply} reply`, async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, { invitation, consent: reply });
    await openSignerNotice(page, invitation);
    await consentButton(page).press("Enter");
    await assertStatus(page, unconfirmed);
    await expect(consentButton(page)).toHaveCount(0);
    await expect(exitButton(page)).toBeEnabled();
    await expect(page.getByRole("listitem")).toHaveCount(2);
    await exitButton(page).press("Enter");
    await expectLocalExit(page);
    await expect.poll(() => events.verifiedLogouts).toBe(1);
    expect(events.consents).toBe(1);
    expect(events.consentsValid && events.logoutsValid).toBe(true);
  });
}

test("keeps consent confirmations in their originating tabs", async ({
  context,
  page,
}) => {
  const first = holdReply();
  const invitations = new WeakMap<Page, string>();
  const events = await installBroker(context, {
    invitation: (initiator) => invitations.get(initiator),
    holdConsent: (initiator) => (initiator === page ? first.until : undefined),
  });
  const other = await context.newPage();
  try {
    for (const initiator of [page, other]) {
      const invitation = makeInvitation("sign");
      invitations.set(initiator, invitation);
      await openSignerNotice(initiator, invitation);
    }
    await consentButton(page).press("Enter");
    await expect.poll(() => events.consents).toBe(1);
    await assertStatus(other, opened);
    await consentButton(other).press("Enter");
    await assertStatus(other, recorded);
    await assertStatus(page, recording);
    first.release();
    await assertStatus(page, recorded);
    expect(events.consents).toBe(2);
    expect(events.consentsValid).toBe(true);
  } finally {
    first.release();
  }
});

for (const reason of [
  "request timeout",
  "visibility loss",
  "crossed URL",
  "review expiry",
  "code expiry",
] as const) {
  test(`refuses a delayed consent reply after ${reason}`, async ({
    context,
    page,
  }) => {
    const now = Date.now() + 5_000;
    await page.clock.install();
    await page.clock.pauseAt(now);
    await page.addInitScript((crossed) => {
      const send = window.fetch.bind(window);
      window.fetch = async (target, options) => {
        const response = await send(target, options);
        if (target !== "/signing/guest/consent") return response;

        const delayed = new Response(await response.arrayBuffer(), {
          headers: response.headers,
          status: response.status,
        });
        Object.defineProperty(delayed, "url", {
          value: crossed
            ? location.origin + "/signing/guest/open-notice"
            : response.url,
        });
        const fields = document.documentElement.dataset;
        fields.delayedConsent = "held";
        await new Promise<void>((release) => {
          window.addEventListener(
            "synthetic-release-consent",
            () => release(),
            { once: true },
          );
        });
        fields.delayedConsent = "released";
        return delayed;
      };
    }, reason === "crossed URL");
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      observeNotice: true,
      notice:
        reason === "review expiry" ? { expiresAt: now + 5_000 } : undefined,
    });
    await openSignerNotice(page, invitation);
    if (reason === "code expiry") await page.clock.fastForward(299_000);
    await consentButton(page).press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.delayedConsent),
      )
      .toBe("held");

    if (reason === "request timeout") await page.clock.fastForward(15_001);
    if (reason === "review expiry" || reason === "code expiry") {
      await page.clock.setSystemTime(now - 60_000);
      await page.clock.fastForward(reason === "review expiry" ? 5_001 : 1_001);
    }
    if (reason === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }

    const retired = reason !== "request timeout" && reason !== "crossed URL";
    if (reason !== "crossed URL") {
      await assertStatus(page, retired ? unavailable : unconfirmed);
    }
    await page.evaluate(() => {
      window.dispatchEvent(new Event("synthetic-release-consent"));
    });
    await assertStatus(page, retired ? unavailable : unconfirmed);
    await expect(consentButton(page)).toHaveCount(0);
    if (retired) {
      await assertNoticeCleared(page, true);
      await expect(exitButton(page)).toHaveCount(0);
    } else {
      await expect(exitButton(page)).toBeEnabled();
    }
    expect(
      await page.evaluate(() => {
        const fields = document.documentElement.dataset;
        return (
          fields.delayedConsent === "released" &&
          fields.consentAborted === "yes"
        );
      }),
    ).toBe(true);
    expect(events.consents).toBe(1);
    expect(events.consentsValid).toBe(true);
  });
}

function previewButton(page: Page, ordinal: number) {
  return page.getByRole("button", { name: "Preview Document " + ordinal });
}

function downloadButton(page: Page, ordinal: number) {
  return page.getByRole("button", {
    name: "Request download of Document " + ordinal,
  });
}

async function tabThroughDocumentActions(page: Page) {
  for (const button of [
    previewButton(page, 1),
    previewButton(page, 2),
    downloadButton(page, 2),
  ]) {
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
  }
}

function saveButton(page: Page) {
  return page.getByRole("button", { name: "Save document" });
}

const documentUnavailable =
  "We couldn't open this document. Contact the sender.";

async function assertDocumentCleared(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const view = document.querySelector("#document-view");
        return view?.hasAttribute("hidden") && view.childElementCount === 0;
      }),
    )
    .toBe(true);
}

test("shows checked signer pages in order and retires a replaced preview", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    documents: (_, ordinal) => ({ pages: ordinal === 1 ? 2 : 1 }),
  });
  await openSignerNotice(page, invitation);
  await expect(downloadButton(page, 1)).toHaveCount(0);
  await previewButton(page, 1).evaluate((button) =>
    (button as HTMLButtonElement).click(),
  );
  expect(events.documents).toHaveLength(0);

  await previewButton(page, 1).press("Space");
  await assertStatus(page, "Document preview opened.");
  const canvas = page.getByRole("img", { name: "Document 1, page 1 of 2" });
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("heading", { name: "Document 1" })).toBeFocused();
  expect(
    await canvas.evaluate((node) => {
      const pixels = (node as HTMLCanvasElement)
        .getContext("2d")
        ?.getImageData(0, 0, 1, 1).data;
      return pixels?.join(",") === "255,255,255,255";
    }),
  ).toBe(true);

  const next = page.getByRole("button", { name: "Next page" });
  const previous = page.getByRole("button", { name: "Previous page" });
  await expect(previous).toBeDisabled();
  await next.press("Enter");
  await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
  await expect(previous).toBeFocused();
  const second = page.getByRole("img", { name: "Document 1, page 2 of 2" });
  expect(
    await second.evaluate((node) => {
      const pixels = (node as HTMLCanvasElement)
        .getContext("2d")
        ?.getImageData(0, 0, 1, 1).data;
      return pixels?.join(",") === "128,128,128,255";
    }),
  ).toBe(true);
  await page.keyboard.press("Space");
  await expect(canvas).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);
  await expect(previewButton(page, 1)).toHaveCount(0);

  const former = await canvas.elementHandle();
  await previewButton(page, 2).press("Enter");
  await expect(
    page.getByRole("img", { name: "Document 2, page 1 of 1" }),
  ).toBeVisible();
  expect(
    await former?.evaluate(
      (node) =>
        !node.isConnected &&
        (node as HTMLCanvasElement).width === 0 &&
        (node as HTMLCanvasElement).height === 0,
    ),
  ).toBe(true);
  await expect(next).toHaveCount(0);
  await consentButton(page).press("Enter");
  await assertStatus(page, recorded);
  await assertDocumentCleared(page);
  await expect(exitButton(page)).toBeEnabled();
  expect(events.documents).toEqual([
    { command: "preview", ordinal: 1 },
    { command: "preview", ordinal: 2 },
  ]);
  expect(events.documentsValid && events.consentsValid).toBe(true);
  expect(events.unexpected).toBe(0);
});

test.describe("standard viewer on a compact touch screen", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
    viewport: { width: 320, height: 640 },
  });

  test("requires a permitted request and a separate save", async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("view");
    const events = await installBroker(context, {
      family: "viewer",
      invitation,
    });
    await page.addInitScript(() => {
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        document.documentElement.dataset.downloadType = String(
          blob instanceof Blob && blob.type === "application/pdf",
        );
        return create(blob);
      };
      URL.revokeObjectURL = (target) => {
        document.documentElement.dataset.downloadRevoked = "yes";
        revoke(target);
      };
    });

    await requestVerificationCode(page, invitation, "/v");
    await fillVerification(page);
    await page.keyboard.press("Enter");
    await assertStatus(page, checked);
    await noticeButton(page).tap();
    await assertStatus(page, opened);
    await expect(consentButton(page)).toHaveCount(0);
    await expect(downloadButton(page, 1)).toHaveCount(0);
    await previewButton(page, 1).tap();
    await expect(
      page.getByRole("img", { name: "Document 1, page 1 of 2" }),
    ).toBeVisible();
    await expect(saveButton(page)).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.dataset.downloadType === undefined,
      ),
    ).toBe(true);

    await downloadButton(page, 2).tap();
    await assertStatus(page, "Document ready to download.");
    await expect(page.getByRole("img")).toHaveCount(0);
    const save = saveButton(page);
    await save.evaluate((button) => (button as HTMLButtonElement).click());
    await expect(save).toBeEnabled();
    expect(
      await save.evaluate((button) => {
        return (
          button.getBoundingClientRect().height >= 44 &&
          getComputedStyle(button).transitionDuration === "0s" &&
          document.documentElement.scrollWidth <= innerWidth &&
          !document.querySelector("a[download], iframe, object, embed") &&
          document.documentElement.dataset.downloadType === undefined
        );
      }),
    ).toBe(true);

    const download = page.waitForEvent("download");
    await save.tap();
    const received = await download;
    expect(received.suggestedFilename()).toBe("document.pdf");
    expect(await received.failure()).toBeNull();
    await assertStatus(page, "Document download started.");
    await assertDocumentCleared(page);
    await expect(page.locator("html")).toHaveAttribute(
      "data-download-type",
      "true",
    );
    await expect(page.locator("html")).toHaveAttribute(
      "data-download-revoked",
      "yes",
    );
    expect(
      await page.evaluate(async () => ({
        noEmbeddedOutput: !document.querySelector(
          "a[download], iframe, object, embed",
        ),
        neutralAddress: location.href === location.origin + "/v",
        neutralHistory: history.state === null,
        noVisibleCookie: !document.cookie,
        noStorage: !localStorage.length && !sessionStorage.length,
        noCache: (await caches.keys()).length === 0,
        noDatabase: (await indexedDB.databases()).length === 0,
      })),
    ).toEqual({
      noEmbeddedOutput: true,
      neutralAddress: true,
      neutralHistory: true,
      noVisibleCookie: true,
      noStorage: true,
      noCache: true,
      noDatabase: true,
    });
    expect(events.documents).toEqual([
      { command: "preview", ordinal: 1 },
      { command: "download", ordinal: 2 },
    ]);
    expect(events.documentsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
});

for (const reply of [
  "lost",
  "crossed-type",
  "crossed-body",
  "cacheable",
  "wrong-policy",
  "bad-size",
  "bad-digest",
  "bad-version",
  "bad-dimensions",
  "missing-page",
  "trailing-bytes",
  "wrong-disposition",
  "partial",
] as const) {
  test("retires a document proof after " + reply, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      documents: () => ({ reply }),
    });
    await openSignerNotice(page, invitation);
    const preview = reply !== "wrong-disposition";
    const command = preview ? previewButton(page, 1) : downloadButton(page, 2);
    await command.press("Enter");
    await assertStatus(page, documentUnavailable);
    await assertDocumentCleared(page);
    await expect(command).toHaveCount(0);
    await expect(consentButton(page)).toBeEnabled();
    await expect(exitButton(page)).toBeEnabled();
    expect(events.documents).toEqual([
      { command: preview ? "preview" : "download", ordinal: preview ? 1 : 2 },
    ]);
    expect(events.documentsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
}

async function holdDocumentRead(page: Page, command: "preview" | "download") {
  await page.addInitScript((commandPath) => {
    const fetchReply = window.fetch.bind(window);
    window.fetch = async (target, options) => {
      const response = await fetchReply(target, options);
      if (target !== commandPath) return response;
      // Playwright fulfills a buffered reply. Keep its T242 headers and expose
      // only the first bytes to the shell through a controllable stream.
      const bytes = new Uint8Array(await response.arrayBuffer());
      const prefix = bytes.slice(0, 8);
      bytes.fill(0);
      let sentPrefix = false;
      const fields = document.documentElement.dataset;
      const body = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            window.addEventListener(
              "synthetic-revoke-document",
              () => controller.error(new Error("Guest document unavailable.")),
              { once: true },
            );
          },
          pull(controller) {
            if (sentPrefix) {
              fields.transferHeld = "yes";
              return;
            }
            sentPrefix = true;
            controller.enqueue(prefix);
          },
          cancel() {
            fields.transferCancelled = "yes";
          },
        },
        { highWaterMark: 0 },
      );
      Object.defineProperty(response, "body", { value: body });
      return response;
    };
  }, "/signing/guest/" + command);
}

for (const command of ["preview", "download"] as const) {
  test(`retires the ${command} proof when the worker revokes a read`, async ({
    context,
    page,
  }) => {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 2_000);
    await holdDocumentRead(page, command);
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, { invitation });
    await openSignerNotice(page, invitation);
    const ordinal = command === "preview" ? 1 : 2;
    const button =
      command === "preview"
        ? previewButton(page, ordinal)
        : downloadButton(page, ordinal);
    await button.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.transferHeld),
      )
      .toBe("yes");
    await expect(previewButton(page, 2)).toBeDisabled();
    await assertDocumentCleared(page);

    await page.evaluate(() => {
      window.dispatchEvent(new Event("synthetic-revoke-document"));
    });

    await assertStatus(page, documentUnavailable);
    await assertDocumentCleared(page);
    await expect(button).toHaveCount(0);
    await expect(previewButton(page, 2)).toBeEnabled();
    await expect(exitButton(page)).toBeEnabled();
    await page.clock.fastForward(15_001);
    await assertStatus(page, documentUnavailable);
    expect(events.documents).toEqual([{ command, ordinal }]);
    expect(events.documentsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
}

for (const interruption of [
  "logout",
  "visibility loss",
  "request timeout",
  "transfer deadline",
] as const) {
  test(`cancels a read on ${interruption}`, async ({ context, page }) => {
    const now = Date.now();
    await page.clock.install({ time: now });
    await holdDocumentRead(page, "preview");

    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      documents: () => ({
        expiresAt:
          now + (interruption === "transfer deadline" ? 4_000 : 60_000),
      }),
    });
    await openSignerNotice(page, invitation);
    await previewButton(page, 1).press("Enter");
    await assertStatus(page, "Opening document preview…");
    await expect(previewButton(page, 2)).toBeDisabled();
    await expect(consentButton(page)).toBeDisabled();
    await assertDocumentCleared(page);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset.transferHeld),
      )
      .toBe("yes");

    if (interruption === "logout") {
      await exitButton(page).press("Enter");
      await expectLocalExit(page);
      await expect.poll(() => events.verifiedLogouts).toBe(1);
    } else if (interruption === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await assertStatus(page, unavailable);
    } else {
      await page.clock.setSystemTime(now - 60_000);
      await page.clock.fastForward(
        interruption === "request timeout" ? 15_001 : 4_001,
      );
      await assertStatus(page, documentUnavailable);
      await expect(previewButton(page, 1)).toHaveCount(0);
      await expect(exitButton(page)).toBeEnabled();
    }

    await assertDocumentCleared(page);
    expect(
      await page.evaluate(() => {
        const fields = document.documentElement.dataset;
        return (
          fields.transferCancelled === "yes" && fields.documentAborted === "yes"
        );
      }),
    ).toBe(true);
    expect(events.documents).toEqual([{ command: "preview", ordinal: 1 }]);
    expect(events.documentsValid).toBe(true);
  });
}

test("clears an opened preview at the original release deadline", async ({
  context,
  page,
}) => {
  const now = Date.now();
  await page.clock.install({ time: now });
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    documents: () => ({ expiresAt: now + 5_000 }),
  });
  await openSignerNotice(page, invitation);
  await previewButton(page, 1).press("Enter");
  await assertStatus(page, "Document preview opened.");
  await page.clock.setSystemTime(now - 60_000);
  await page.clock.fastForward(5_001);
  await assertStatus(page, "Document access expired.");
  await assertDocumentCleared(page);
  await expect(previewButton(page, 1)).toHaveCount(0);
  await expect(previewButton(page, 2)).toBeEnabled();
  await expect(exitButton(page)).toBeEnabled();
  expect(events.documents).toHaveLength(1);
});

test("clears a pending save after rollback before document dispatch", async ({
  context,
  page,
}) => {
  await page.clock.install();
  const now = Date.now() + 2_000;
  await page.clock.pauseAt(now);
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    documents: () => ({ expiresAt: now + 12_000 }),
  });
  await openSignerNotice(page, invitation);
  await page.clock.fastForward(1_000);
  await page.clock.setSystemTime(now - 60_000);

  await downloadButton(page, 2).press("Enter");
  await assertStatus(page, "Document ready to download.");
  await page.clock.fastForward(10_999);
  await expect(saveButton(page)).toBeEnabled();
  await page.clock.fastForward(2);
  await assertStatus(page, "Document access expired.");
  await assertDocumentCleared(page);
  await expect(downloadButton(page, 2)).toHaveCount(0);
  await expect(previewButton(page, 2)).toBeEnabled();
  await expect(exitButton(page)).toBeEnabled();
  expect(events.documents).toEqual([{ command: "download", ordinal: 2 }]);
  expect(events.documentsValid).toBe(true);
});

test("denies a save whose PDF copy reaches the release deadline", async ({
  context,
  page,
}) => {
  await page.clock.install();
  const issuedAt = Date.now() + 2_000;
  await page.clock.pauseAt(issuedAt);
  const budget = 12_000;
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    landingIssuedAt: issuedAt,
    documents: () => ({ expiresAt: issuedAt + budget }),
  });
  await openSignerNotice(page, invitation);
  await downloadButton(page, 2).press("Enter");
  await assertStatus(page, "Document ready to download.");

  await page.evaluate((budget) => {
    const fields = document.documentElement.dataset;
    const NativeBlob = window.Blob;
    const monotonicNow = performance.now.bind(performance);
    let copied = false;
    // Reach the exclusive cutoff during the copy, without running timers.
    performance.now = () => (copied ? budget : monotonicNow());
    window.Blob = class extends NativeBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        copied = true;
      }
    };

    let preparedUrl: string | undefined;
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      preparedUrl = create(blob);
      if (copied) fields.preparedSave = "created";
      return preparedUrl;
    };
    URL.revokeObjectURL = (target) => {
      if (target === preparedUrl) fields.preparedSave = "revoked";
      revoke(target);
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href === preparedUrl) fields.saveDispatched = "yes";
      click.call(this);
    };
  }, budget);

  let downloads = 0;
  page.on("download", () => downloads++);
  await saveButton(page).press("Enter");
  await assertStatus(page, "Document access expired.");
  await assertDocumentCleared(page);
  await expect(saveButton(page)).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute(
    "data-prepared-save",
    "revoked",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.dataset.saveDispatched === undefined,
    ),
  ).toBe(true);
  await expect(downloadButton(page, 2)).toHaveCount(0);
  await expect(previewButton(page, 2)).toBeEnabled();
  await expect(exitButton(page)).toBeEnabled();
  expect(downloads).toBe(0);
  expect(events.documents).toEqual([{ command: "download", ordinal: 2 }]);
  expect(events.documentsValid).toBe(true);
});

test("clears a preview at the worker cutoff with an initially slow clock", async ({
  context,
  page,
}) => {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 2_000);
  const issuedAt = Date.now();
  const transit = 2_000;
  // Advance the monotonic clock before the landing script starts.
  await page.clock.fastForward(transit);
  await page.clock.setSystemTime(issuedAt + transit - 60_000);

  const expiresAt = issuedAt + 12_000;
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    landingIssuedAt: issuedAt,
    documents: () => ({ expiresAt }),
  });
  await openSignerNotice(page, invitation);
  await previewButton(page, 1).press("Enter");
  await assertStatus(page, "Document preview opened.");
  const canvas = page.getByRole("img", { name: "Document 1, page 1 of 2" });
  const { wallTime, navigationElapsed } = await page.evaluate(() => ({
    wallTime: Date.now(),
    navigationElapsed: performance.now(),
  }));
  expect(wallTime).toBeLessThan(issuedAt);
  expect(navigationElapsed).toBeGreaterThanOrEqual(transit);

  const remaining = expiresAt - issuedAt - navigationElapsed;
  await page.clock.fastForward(remaining - 1);
  await expect(canvas).toBeVisible();
  await page.clock.fastForward(2);
  await assertStatus(page, "Document access expired.");
  await assertDocumentCleared(page);
  await expect(previewButton(page, 1)).toHaveCount(0);
  await expect(previewButton(page, 2)).toBeEnabled();
  await expect(exitButton(page)).toBeEnabled();
  expect(events.documents).toEqual([{ command: "preview", ordinal: 1 }]);
  expect(events.documentsValid).toBe(true);
});

test("rejects a checked body from a different command URL", async ({
  context,
  page,
}) => {
  await page.addInitScript(() => {
    const fetchReply = window.fetch.bind(window);
    window.fetch = async (target, options) => {
      const response = await fetchReply(target, options);
      if (target === "/signing/guest/preview") {
        Object.defineProperty(response, "url", {
          value: location.origin + "/signing/guest/download",
        });
      }
      return response;
    };
  });
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, { invitation });
  await openSignerNotice(page, invitation);
  await previewButton(page, 1).press("Enter");
  await assertStatus(page, documentUnavailable);
  await assertDocumentCleared(page);
  await expect(previewButton(page, 1)).toHaveCount(0);
  expect(events.documentsValid).toBe(true);
  expect(events.documents).toHaveLength(1);
});

test("clears a verified PDF before save on loss of visibility", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, { invitation });
  await openSignerNotice(page, invitation);
  await downloadButton(page, 2).press("Enter");
  await assertStatus(page, "Document ready to download.");
  await expect(saveButton(page)).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await assertDocumentCleared(page);
  await assertStatus(page, unavailable);
  await expect(saveButton(page)).toHaveCount(0);
  await expect(downloadButton(page, 2)).toHaveCount(0);
  expect(events.documentsValid).toBe(true);
  expect(events.documents).toEqual([{ command: "download", ordinal: 2 }]);
});

const fieldPlanUnavailable =
  "We couldn't open your assigned fields. Contact the sender.";
const fieldEditorOpened = "Assigned fields opened.";

function fieldPlanButton(page: Page) {
  return page.getByRole("button", { name: "Enter assigned fields" });
}

function signatureField(page: Page) {
  return page.getByLabel("Signature · Document 2, page 2 · Field 1", {
    exact: true,
  });
}

async function openFieldPlanOffer(page: Page, invitation: string) {
  await openSignerNotice(page, invitation);
  await expect(fieldPlanButton(page)).toHaveCount(0);
  await consentButton(page).press("Enter");
  await assertStatus(page, recorded);
  await expect(fieldPlanButton(page)).toBeFocused();
}

async function expectFieldEditorCleared(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const editor = document.querySelector("#field-editor");
        return editor?.hasAttribute("hidden") && !editor.childElementCount;
      }),
    )
    .toBe(true);
}

test("edits assigned fields by keyboard in the original order", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    fieldPlan: {},
    documents: () => ({ pages: 2 }),
  });
  await openFieldPlanOffer(page, invitation);
  const offer = fieldPlanButton(page);
  await offer.evaluate((button) => (button as HTMLButtonElement).click());
  expect(events.fieldPlans).toBe(0);

  await previewButton(page, 1).press("Enter");
  await assertStatus(page, "Document preview opened.");
  await fieldPlanButton(page).press("Space");
  await assertStatus(page, fieldEditorOpened);
  await expect(
    page.getByRole("heading", { name: "Assigned signing fields" }),
  ).toBeFocused();
  await expect(fieldPlanButton(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next page" })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Previous page" }),
  ).toBeDisabled();
  await expect(page.locator("#field-editor label")).toHaveText([
    "Signature · Document 2, page 2 · Field 1",
    "Initials · Document 1, page 1 · Field 2",
    "Text · Document 2, page 1 · Field 3",
    "Date · Document 1, page 2 · Field 4",
    "Checkbox · Document 1, page 1 · Field 5",
  ]);

  const signature = signatureField(page);
  const initials = page.getByLabel("Initials · Document 1, page 1 · Field 2");
  const text = page.getByLabel("Text · Document 2, page 1 · Field 3");
  const date = page.getByLabel("Date · Document 1, page 2 · Field 4");
  const checkbox = page.getByRole("checkbox", {
    name: "Checkbox · Document 1, page 1 · Field 5",
  });
  await page.keyboard.press("Tab");
  await expect(signature).toBeFocused();
  await signature.fill(" ");
  await expect(signature).toHaveAccessibleDescription("Enter a value.");
  await signature.fill(" Synthetic Signer ");
  await page.keyboard.press("Tab");
  await expect(initials).toBeFocused();
  await initials.fill("x".repeat(17));
  await expect(initials).toHaveAccessibleDescription(
    "Use at most 16 characters.",
  );
  await initials.fill("SS");
  await page.keyboard.press("Tab");
  await expect(text).toBeFocused();
  await text.fill("line\nbreak");
  await expect(text).toHaveAttribute("aria-invalid", "true");
  const exact = '  "Synthetic" café\u0301  ';
  await text.fill(exact);
  await expect(text).toHaveValue(exact);
  await expect(text).not.toHaveAttribute("aria-invalid", "true");
  await date.fill("2000-02-29");
  await expect(date).toHaveValue("2000-02-29");
  await expect(checkbox).not.toBeChecked();
  await checkbox.press("Space");
  await expect(checkbox).toBeChecked();

  await previewButton(page, 2).press("Enter");
  await assertStatus(page, "Document preview opened.");
  await expect(signature).toHaveValue(" Synthetic Signer ");
  await expect(text).toHaveValue(exact);
  expect(
    await page.evaluate(() => {
      const root = document.documentElement;
      const editor = document.querySelector("#field-editor");
      const inputs = editor?.querySelectorAll("input, textarea") ?? [];
      return (
        root.dataset.fieldEditorInstalled === "true" &&
        [...inputs].every(
          (input) =>
            input.getAttribute("autocomplete") === "off" &&
            input.getAttribute("spellcheck") === "false" &&
            !input.hasAttribute("name"),
        ) &&
        !document.querySelector("form") &&
        !document.cookie &&
        localStorage.length === 0 &&
        sessionStorage.length === 0 &&
        history.state === null &&
        !location.hash &&
        !location.search
      );
    }),
  ).toBe(true);

  const formerSignature = await signature.elementHandle();
  const formerCheckbox = await checkbox.elementHandle();
  await exitButton(page).press("Enter");
  await expectLocalExit(page);
  await expectFieldEditorCleared(page);
  expect(
    await formerSignature?.evaluate((node) => {
      const input = node as HTMLTextAreaElement;
      return !input.isConnected && input.value === "" && input.disabled;
    }),
  ).toBe(true);
  expect(
    await formerCheckbox?.evaluate((node) => {
      const input = node as HTMLInputElement;
      return !input.isConnected && !input.checked && input.disabled;
    }),
  ).toBe(true);
  expect(events.fieldPlans).toBe(1);
  expect(events.fieldPlansValid && events.documentsValid).toBe(true);
  expect(events.unexpected).toBe(0);
});

test("distinguishes repeated fields on the same page by assigned position", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    fieldPlan: {
      rows: [
        [1, 1, "text", 300, 100, 200, 100],
        [1, 1, "text", 100, 100, 200, 100],
        [2, 2, "signature", 100, 100, 200, 100],
      ],
    },
  });
  await openFieldPlanOffer(page, invitation);
  await fieldPlanButton(page).press("Enter");
  await assertStatus(page, fieldEditorOpened);

  const first = page.getByRole("textbox", {
    name: "Text · Document 1, page 1 · Field 1",
    exact: true,
  });
  const second = page.getByRole("textbox", {
    name: "Text · Document 1, page 1 · Field 2",
    exact: true,
  });
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await first.fill("First entry");
  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await second.fill("Second entry");
  await expect(first).toHaveValue("First entry");
  await expect(second).toHaveValue("Second entry");
  expect(events.fieldPlans).toBe(1);
  expect(events.fieldPlansValid).toBe(true);
  expect(events.unexpected).toBe(0);
});

test("bounds the full encoded draft including multibyte marks", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    fieldPlan: {
      rows: [
        [2, 2, "signature", 100, 100, 200, 100],
        ...Array.from({ length: 22 }, (_, index) => [
          1,
          index + 1,
          "text",
          100,
          100,
          200,
          100,
        ]),
      ],
    },
  });
  await openFieldPlanOffer(page, invitation);
  await fieldPlanButton(page).press("Enter");
  await assertStatus(page, fieldEditorOpened);
  const mark = "漢".repeat(1_024);
  const textField = (number: number) => {
    const label = `Text · Document 1, page ${number} · Field ${number + 1}`;
    return page.getByLabel(label, { exact: true });
  };
  for (let pageNumber = 1; pageNumber <= 21; pageNumber++) {
    await textField(pageNumber).fill(mark);
  }
  const last = textField(22);
  await last.fill(" short ");
  await last.fill(mark);
  await expect(last).toHaveValue(" short ");
  await expect(last).toHaveAccessibleDescription(
    "Together these entries are too large. Shorten the text fields.",
  );
  await textField(1).fill("Synthetic");
  await last.fill(mark);
  const length = await last.evaluate(
    (node) => (node as HTMLTextAreaElement).value.length,
  );
  expect(length).toBe(1_024);
  expect(events.fieldPlans).toBe(1);
  expect(events.unexpected).toBe(0);
});

test.describe("signing field editor on a compact touch screen", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
    viewport: { width: 320, height: 640 },
  });

  test("requires a new tap and keeps the controls readable", async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, { invitation, fieldPlan: {} });
    await openSignerNotice(page, invitation);
    await consentButton(page).tap();
    await assertStatus(page, recorded);
    expect(events.fieldPlans).toBe(0);
    const offer = fieldPlanButton(page);
    await expect(offer).toHaveCSS("transition-duration", "0s");
    await offer.tap();
    await assertStatus(page, fieldEditorOpened);
    await signatureField(page).tap();
    await expect(signatureField(page)).toBeFocused();
    await signatureField(page).fill("Touch Fixture");
    await page.getByText("Checkbox · Document 1, page 1 · Field 5").tap();
    await expect(page.getByRole("checkbox")).toBeChecked();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth === window.innerWidth,
      ),
    ).toBe(true);
    expect(events.fieldPlans).toBe(1);
    expect(events.fieldPlansValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
});

const crossedConsent = ["reused-proof", "wrong-order", "sealed-proof"] as const;
for (const consent of crossedConsent) {
  test(`rejects ${consent} consent`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      notice: { mode: consent === "sealed-proof" ? "sealed" : "standard" },
      fieldPlan: { consent },
    });
    await openSignerNotice(page, invitation);
    await consentButton(page).press("Enter");
    await assertStatus(page, unconfirmed);
    await expect(fieldPlanButton(page)).toHaveCount(0);
    await expectFieldEditorCleared(page);
    await expect(exitButton(page)).toBeEnabled();
    expect(events.fieldPlans).toBe(0);
  });
}

for (const reply of [
  "lost",
  "wrong-policy",
  "wrong-length",
  "duplicate",
  "wrong-order",
  "reused-proof",
  "selector",
  "oversized",
] as const) {
  test(`rejects a field plan with ${reply}`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: { reply },
    });
    await openFieldPlanOffer(page, invitation);
    await fieldPlanButton(page).press("Enter");
    await assertStatus(page, fieldPlanUnavailable);
    await expect(fieldPlanButton(page)).toHaveCount(0);
    await expectFieldEditorCleared(page);
    await expect(previewButton(page, 1)).toBeEnabled();
    await expect(exitButton(page)).toBeEnabled();
    expect(events.fieldPlans).toBe(1);
    expect(events.fieldPlansValid).toBe(true);
  });
}

for (const [name, rows] of [
  ["unassigned document", [[3, 1, "signature", 0, 0, 1, 1]]],
  ["unsupported kind", [[1, 1, "stamp", 0, 0, 1, 1]]],
  ["out of bounds", [[1, 1, "signature", 9_999, 0, 2, 1]]],
] as const) {
  test(`rejects a field tuple for ${name}`, async ({ context, page }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: { rows: [...rows] },
    });
    await openFieldPlanOffer(page, invitation);
    await fieldPlanButton(page).press("Enter");
    await assertStatus(page, fieldPlanUnavailable);
    await expectFieldEditorCleared(page);
    expect(events.fieldPlans).toBe(1);
    expect(events.fieldPlansValid).toBe(true);
  });
}

test("keeps field plans and entries in each initiating tab", async ({
  context,
  page,
}) => {
  const first = holdReply();
  const invitations = new WeakMap<Page, string>();
  const events = await installBroker(context, {
    invitation: (initiator) => invitations.get(initiator),
    fieldPlan: {
      hold: (initiator) => (initiator === page ? first.until : undefined),
    },
  });
  const other = await context.newPage();
  try {
    for (const initiator of [page, other]) {
      const invitation = makeInvitation("sign");
      invitations.set(initiator, invitation);
      await openFieldPlanOffer(initiator, invitation);
    }
    await fieldPlanButton(page).press("Enter");
    await expect.poll(() => events.fieldPlans).toBe(1);
    await expect(previewButton(page, 1)).toBeDisabled();
    await expect(exitButton(page)).toBeEnabled();
    await fieldPlanButton(other).press("Enter");
    await assertStatus(other, fieldEditorOpened);
    await signatureField(other).fill("Second tab fixture");
    await expectFieldEditorCleared(page);
    first.release();
    await assertStatus(page, fieldEditorOpened);
    await expect(signatureField(page)).toHaveValue("");
    await exitButton(page).press("Enter");
    await expectFieldEditorCleared(page);
    await expect(signatureField(other)).toHaveValue("Second tab fixture");
    expect(events.fieldPlans).toBe(2);
    expect(events.fieldPlansValid).toBe(true);
    expect(events.unexpected).toBe(0);
  } finally {
    first.release();
    await other.close();
  }
});

for (const reason of [
  "interruption",
  "crossed URL",
  "request deadline",
  "review expiry",
  "visibility loss",
  "guest exit",
] as const) {
  test(`retires an incomplete field plan after ${reason}`, async ({
    context,
    page,
  }) => {
    const now = Date.now() + 5_000;
    await page.clock.install();
    await page.clock.pauseAt(now);
    await page.addInitScript(
      ({ interrupt, crossed }) => {
        const send = window.fetch.bind(window);
        window.fetch = async (target, options) => {
          const response = await send(target, options);
          if (target !== "/signing/guest/field-plan") return response;

          const body = new Uint8Array(await response.arrayBuffer());
          const fields = document.documentElement.dataset;
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(body.subarray(0, 1));
              fields.fieldPlanRead = "held";
            },
            pull(controller) {
              if (interrupt) controller.error(new Error("Synthetic loss."));
            },
            cancel() {
              fields.fieldPlanRead = "cancelled";
            },
          });
          const delayed = new Response(stream, {
            headers: response.headers,
            status: response.status,
          });
          Object.defineProperty(delayed, "url", {
            value: crossed
              ? location.origin + "/signing/guest/open-notice"
              : response.url,
          });
          return delayed;
        };
      },
      {
        interrupt: reason === "interruption",
        crossed: reason === "crossed URL",
      },
    );
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      notice:
        reason === "review expiry" ? { expiresAt: now + 5_000 } : undefined,
    });
    await openFieldPlanOffer(page, invitation);
    await fieldPlanButton(page).press("Enter");
    await expect.poll(() => events.fieldPlans).toBe(1);

    if (reason !== "interruption" && reason !== "crossed URL") {
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.dataset.fieldPlanRead),
        )
        .toBe("held");
    }
    if (reason === "request deadline") await page.clock.fastForward(15_001);
    if (reason === "review expiry") {
      await page.clock.setSystemTime(now - 60_000);
      await page.clock.fastForward(5_001);
    }
    if (reason === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }
    if (reason === "guest exit") await exitButton(page).press("Enter");

    const retired = reason === "review expiry" || reason === "visibility loss";
    const message = retired ? unavailable : fieldPlanUnavailable;
    await assertStatus(page, reason === "guest exit" ? exited : message);
    await expect(fieldPlanButton(page)).toHaveCount(0);
    await expectFieldEditorCleared(page);
    if (reason !== "interruption") {
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.dataset.fieldPlanRead),
        )
        .toBe("cancelled");
    }
    expect(events.fieldPlansValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
}

const teardown = ["review expiry", "code expiry", "visibility loss"] as const;
for (const reason of teardown) {
  test(`clears edited fields on ${reason}`, async ({ context, page }) => {
    const now = Date.now() + 5_000;
    await page.clock.install();
    await page.clock.pauseAt(now);
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      notice:
        reason === "review expiry" ? { expiresAt: now + 5_000 } : undefined,
    });
    await openFieldPlanOffer(page, invitation);
    await fieldPlanButton(page).press("Enter");
    await assertStatus(page, fieldEditorOpened);
    const signature = signatureField(page);
    await signature.fill("Synthetic draft");
    const former = await signature.elementHandle();
    if (reason === "visibility loss") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    } else {
      const elapsed = reason === "code expiry" ? 300_001 : 5_001;
      await page.clock.fastForward(elapsed);
    }
    await assertStatus(page, unavailable);
    await expectFieldEditorCleared(page);
    expect(
      await former?.evaluate((node) => {
        const input = node as HTMLTextAreaElement;
        return (
          input.value === "" &&
          input.disabled &&
          document.documentElement.dataset.fieldEditorRetired === "true"
        );
      }),
    ).toBe(true);
    expect(events.unexpected).toBe(0);
  });
}

const draftReady = "Checked draft ready to review.";
const draftUnavailable =
  "We couldn't open your checked draft. Contact the sender.";
const signatureUnavailable =
  "We couldn't confirm your signature. Contact the sender.";

const reviewDraftButton = (page: Page) =>
  page.getByRole("button", { name: "Review checked draft" });
const confirmSignatureButton = (page: Page) =>
  page.getByRole("button", { name: "Confirm signature" });
const nextCheckedPage = (page: Page) =>
  page.getByRole("button", { name: "Next checked page" });

async function prepareCheckedDraft(
  page: Page,
  invitation: string,
  touch = false,
) {
  await openFieldPlanOffer(page, invitation);
  await fieldPlanButton(page).press("Enter");
  await assertStatus(page, fieldEditorOpened);
  await expect(reviewDraftButton(page)).toBeDisabled();
  for (const ordinal of [1, 2]) {
    const button = previewButton(page, ordinal);
    if (touch) await button.tap();
    else await button.press("Enter");
    await assertStatus(page, "Document preview opened.");
  }
  await expect(reviewDraftButton(page)).toBeDisabled();
  await signatureField(page).fill(" Synthetic Signer ");
  await expect(reviewDraftButton(page)).toBeEnabled();
}

async function showCheckedPages(page: Page, touch = false) {
  for (const label of [
    "Document 1, page 2",
    "Document 2, page 1",
    "Document 2, page 2",
  ]) {
    await expect(confirmSignatureButton(page)).toBeDisabled();
    const next = nextCheckedPage(page);
    await expect(next).toBeEnabled();
    if (touch) await next.tap();
    else await next.press("Enter");
    await expect(
      page.getByRole("img", { name: label, exact: true }),
    ).toBeVisible();
  }
  await expect(confirmSignatureButton(page)).toBeEnabled();
}

async function expectDraftRetired(page: Page) {
  const panel = page.locator("#draft-review");
  const retired = await panel.evaluate(
    (element) => element.hasAttribute("hidden") && !element.childElementCount,
  );
  expect(retired).toBe(true);
}

test("presents every checked page before a separate keyboard signature", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const gate = holdReply();
  const events = await installBroker(context, {
    invitation,
    fieldPlan: {},
    draft: { hold: gate.until },
    documents: () => ({ expiresAt: Date.now() + 100_000 }),
  });
  try {
    await prepareCheckedDraft(page, invitation);
    const review = reviewDraftButton(page);
    await review.evaluate((button) => (button as HTMLButtonElement).click());
    expect(events.submissions).toBe(0);
    await review.press("Space");
    await assertStatus(page, draftReady);
    await expect(page.locator("#draft-review dd")).toHaveText("Unchecked");
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(0);
    await showCheckedPages(page);
    const value = page.locator("#draft-review dd");
    const intact = await value.evaluate(
      (element) => element.textContent === " Synthetic Signer ",
    );
    expect(intact).toBe(true);
    const confirm = confirmSignatureButton(page);
    await confirm.evaluate((button) => (button as HTMLButtonElement).click());
    expect(events.confirmations).toBe(0);
    await confirm.press("Enter");
    await assertStatus(page, "Recording your signature…");
    await expect.poll(() => events.confirmations).toBe(1);
    gate.release();
    await assertStatus(page, "Signature recorded.");
    await expectDraftRetired(page);
    await expectFieldEditorCleared(page);
    expect(events.submissionsValid && events.confirmationsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  } finally {
    gate.release();
  }
});

test("can review a checked draft after an optional download fails", async ({
  context,
  page,
}) => {
  const invitation = makeInvitation("sign");
  const events = await installBroker(context, {
    invitation,
    fieldPlan: {},
    draft: {},
    documents: (command) =>
      command === "download"
        ? { reply: "lost" }
        : { expiresAt: Date.now() + 100_000 },
  });
  await prepareCheckedDraft(page, invitation);
  await downloadButton(page, 2).press("Enter");
  await assertStatus(page, documentUnavailable);
  await assertDocumentCleared(page);
  await expect(downloadButton(page, 2)).toHaveCount(0);

  const review = reviewDraftButton(page);
  await expect(review).toBeEnabled();
  await review.press("Enter");
  await assertStatus(page, draftReady);
  await expect(confirmSignatureButton(page)).toBeDisabled();
  expect(events.documents).toEqual([
    { command: "preview", ordinal: 1 },
    { command: "preview", ordinal: 2 },
    { command: "download", ordinal: 2 },
  ]);
  expect(events.documentsValid && events.submissionsValid).toBe(true);
  expect(events.submissions).toBe(1);
  expect(events.confirmations).toBe(0);
  expect(events.unexpected).toBe(0);
});

for (const display of ["crossed", "incomplete"] as const) {
  test(`rejects a ${display} presentation without sending a signature`, async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      draft: { display },
      documents: () => ({ expiresAt: Date.now() + 100_000 }),
    });
    await prepareCheckedDraft(page, invitation);
    await reviewDraftButton(page).press("Enter");
    await assertStatus(page, draftReady);
    await expect(nextCheckedPage(page)).toBeEnabled();
    await nextCheckedPage(page).press("Enter");
    await expect(nextCheckedPage(page)).toBeEnabled();
    await nextCheckedPage(page).press("Enter");
    if (display === "incomplete") {
      await expect(confirmSignatureButton(page)).toBeDisabled();
      await expect(nextCheckedPage(page)).toBeDisabled();
    }
    await expect(page.locator("#status")).toHaveText(draftUnavailable, {
      timeout: 7_000,
    });
    await expectDraftRetired(page);
    await expect(reviewDraftButton(page)).toBeDisabled();
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(0);
  });
}

for (const invalidation of [
  "edit",
  "pane",
  "visibility",
  "expiry",
  "logout",
] as const) {
  test(`retires a complete checked draft after ${invalidation}`, async ({
    context,
    page,
  }) => {
    if (invalidation === "expiry") await page.clock.install();
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      draft: {},
      documents: () => ({ expiresAt: Date.now() + 100_000 }),
    });
    await prepareCheckedDraft(page, invitation);
    await reviewDraftButton(page).press("Enter");
    await assertStatus(page, draftReady);
    await showCheckedPages(page);

    if (invalidation === "edit") {
      const signature = signatureField(page);
      await signature.press("End");
      await page.keyboard.press("x");
      await assertStatus(page, draftUnavailable);
      await expect(signature).toBeFocused();
      await page.keyboard.press("y");
      await expect(signature).toHaveValue(" Synthetic Signer xy");
      await signature.fill(" Synthetic Signer ");
      await expect(reviewDraftButton(page)).toBeDisabled();
    } else if (invalidation === "pane") {
      await page.locator("#draft-review").evaluate((panel) => {
        panel.setAttribute("hidden", "");
        panel.removeAttribute("hidden");
      });
      await assertStatus(page, draftUnavailable);
    } else if (invalidation === "expiry") {
      await page.clock.fastForward(41_000);
      await assertStatus(page, draftUnavailable);
    } else if (invalidation === "visibility") {
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await assertStatus(page, unavailable);
      await expectFieldEditorCleared(page);
    } else {
      await exitButton(page).press("Enter");
      await assertStatus(page, exited);
      await expectFieldEditorCleared(page);
    }
    await expectDraftRetired(page);
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(0);
  });
}

test("clears the checked draft on cached history restoration", async () => {
  const browser = await chromium.launch({
    channel: "chromium",
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      allowHistoryRestore: true,
      fieldPlan: {},
      draft: {},
      documents: () => ({ expiresAt: Date.now() + 100_000 }),
    });
    await prepareCheckedDraft(page, invitation);
    await reviewDraftButton(page).press("Enter");
    await assertStatus(page, draftReady);
    await showCheckedPages(page);
    await page.evaluate(() => {
      window.addEventListener("pageshow", (event) => {
        if (event.isTrusted && event.persisted) {
          document.documentElement.dataset.persisted = "yes";
        }
      });
    });

    await openLanding(page, "/exit");
    const session = await context.newCDPSession(page);
    await session.send("Runtime.evaluate", { expression: "history.back()" });
    await expect
      .poll(async () => {
        const reply = await session
          .send("Runtime.evaluate", {
            expression: `(() => {
              const panel = document.querySelector("#draft-review");
              const editor = document.querySelector("#field-editor");
              return document.documentElement?.dataset.persisted === "yes" &&
                location.pathname === "/s" && !location.hash &&
                panel?.hidden && !panel.childElementCount &&
                editor?.hidden && !editor.childElementCount &&
                document.querySelector("#status")?.textContent === ${JSON.stringify(unavailable)};
            })()`,
            returnByValue: true,
          })
          .catch(() => undefined);
        return reply?.result.value;
      })
      .toBe(true);
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(0);
  } finally {
    await browser.close();
  }
});

test.describe("checked draft on a compact touch screen", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
    viewport: { width: 320, height: 640 },
  });

  test("requires a separate tap and retires a lost acknowledgement", async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      draft: { reply: "lost" },
      documents: () => ({ expiresAt: Date.now() + 100_000 }),
    });
    await prepareCheckedDraft(page, invitation, true);
    await reviewDraftButton(page).tap();
    await assertStatus(page, draftReady);
    await showCheckedPages(page, true);
    const confirm = confirmSignatureButton(page);
    await expect(confirm).toHaveCSS("transition-duration", "0s");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth === window.innerWidth,
      ),
    ).toBe(true);
    expect(events.confirmations).toBe(0);
    await confirm.tap();
    await assertStatus(page, signatureUnavailable);
    await expectDraftRetired(page);
    await expectFieldEditorCleared(page);
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(1);
    expect(events.confirmationsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });

  test("keeps checked page navigation usable at 200% text size", async ({
    context,
    page,
  }) => {
    const invitation = makeInvitation("sign");
    const events = await installBroker(context, {
      invitation,
      fieldPlan: {},
      draft: {},
      documents: () => ({ expiresAt: Date.now() + 100_000 }),
    });
    await prepareCheckedDraft(page, invitation, true);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await reviewDraftButton(page).tap();
    await assertStatus(page, draftReady);
    expect(await page.evaluate(() => window.innerWidth)).toBe(320);

    const navigation = page.getByRole("navigation", {
      name: "Checked draft pages",
    });
    const buttons = navigation.getByRole("button");
    await expect(buttons).toHaveCount(2);
    await expect(buttons.first()).toHaveCSS("font-size", "32px");
    const labelsFit = await buttons.evaluateAll((controls) =>
      controls.map((control) => {
        const bounds = control.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(control);
        const lines = Array.from(range.getClientRects());
        return (
          lines.length > 0 &&
          lines.every(
            (line) =>
              line.left >= bounds.left &&
              line.right <= bounds.right &&
              line.top >= bounds.top &&
              line.bottom <= bounds.bottom,
          )
        );
      }),
    );
    expect(labelsFit).toEqual([true, true]);

    await nextCheckedPage(page).tap();
    await expect(
      page.getByRole("img", { name: "Document 1, page 2", exact: true }),
    ).toBeVisible();
    const previous = navigation.getByRole("button", {
      name: "Previous checked page",
    });
    await previous.tap();
    await expect(
      page.getByRole("img", { name: "Document 1, page 1", exact: true }),
    ).toBeVisible();

    await showCheckedPages(page, true);
    expect(events.confirmations).toBe(0);
    await confirmSignatureButton(page).tap();
    await assertStatus(page, "Signature recorded.");
    await expectDraftRetired(page);
    expect(events.submissions).toBe(1);
    expect(events.confirmations).toBe(1);
    expect(events.submissionsValid && events.confirmationsValid).toBe(true);
    expect(events.unexpected).toBe(0);
  });
});
