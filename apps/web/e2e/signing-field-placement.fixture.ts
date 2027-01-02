// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext } from "@playwright/test";

export const origin = "https://field-placement.example.test";

let bundlePromise: Promise<string> | undefined;

async function bundle() {
  // Use Vite through the workspace's pinned Vitest dependency.
  const requireFromFixture = createRequire(__filename);
  const vitest = requireFromFixture.resolve("vitest/package.json");
  const vite = createRequire(vitest).resolve("vite");
  const { build } = await import(pathToFileURL(vite).href);
  const result: unknown = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(dirname(__filename), "signing-field-placement.browser.ts"),
        name: "placementFixture",
        formats: ["iife"],
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  const code = (output as { output?: { code?: string }[] })?.output;
  if (code?.length !== 1 || !code[0].code) {
    throw new Error("Synthetic placement bundle unavailable.");
  }
  return code[0].code;
}

const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signing field placement</title>
<link rel="stylesheet" href="/placement.css">
<main></main>
<script src="/placement.js" defer></script>
</html>`;

export async function installPlacement(
  context: BrowserContext,
  options: NonNullable<Window["placementOptions"]> = {},
) {
  const [script, styles] = await Promise.all([
    (bundlePromise ??= bundle()),
    readFile(
      join(
        dirname(__filename),
        "../../../packages/signing/src/member-shell/field-placement.css",
      ),
      "utf8",
    ),
  ]);
  const headers = {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "content-security-policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'",
  };
  const requests: string[] = [];
  await context.addInitScript((value) => {
    window.placementOptions = value;
  }, options);
  await context.route("**/*", async (route) => {
    const request = route.request();
    const { origin: requestedOrigin, pathname } = new URL(request.url());
    if (requestedOrigin !== origin || request.method() !== "GET") {
      requests.push("Unexpected request.");
      await route.abort();
      return;
    }
    switch (pathname) {
      case "/favicon.ico":
        await route.fulfill({ status: 204, headers });
        break;
      case "/placement":
        await route.fulfill({ contentType: "text/html", body: html, headers });
        break;
      case "/placement.css":
        await route.fulfill({ contentType: "text/css", body: styles, headers });
        break;
      case "/placement.js":
        await route.fulfill({
          contentType: "text/javascript",
          body: script,
          headers,
        });
        break;
      default:
        requests.push("Unexpected path.");
        await route.abort();
    }
  });
  return requests;
}
