// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "@playwright/test";

type Fixture =
  typeof import("../../../packages/signing/src/sealed/confidentiality-browser.fixture.ts");
type Observation = {
  method: string;
  path: string;
  headers: string[];
  body: string;
};
type Inventory = {
  observed: Observation[];
  rows: Record<string, Record<string, unknown>[]>;
};

const fixtureModule = "/sealed/confidentiality-browser.fixture.ts";
const serverPath = fileURLToPath(
  new URL(
    "../../../packages/signing/src/sealed/confidentiality-server.fixture.ts",
    import.meta.url,
  ),
);

function requireCheck(condition: unknown) {
  if (!condition) throw new Error("Unexpected sealed confidentiality result.");
}

async function reply<Reply>(child: ChildProcess, request?: string) {
  const result = once(child, "message", {
    signal: AbortSignal.timeout(20_000),
  });
  if (request) child.send(request);
  const [message] = await result;
  return message as Reply;
}

async function restrict(context: BrowserContext, origin: string) {
  let unexpected = false;
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.search || url.hash) {
      unexpected = true;
      await route.abort();
    } else {
      await route.continue();
    }
  });
  return () => !unexpected;
}

function emptyBrowserStorage(page: Page) {
  return page.evaluate(
    async () =>
      isSecureContext &&
      !location.search &&
      !location.hash &&
      !document.cookie &&
      localStorage.length === 0 &&
      sessionStorage.length === 0 &&
      (await indexedDB.databases()).length === 0 &&
      (await caches.keys()).length === 0,
  );
}

function verifyInventory(
  { rows, observed }: Inventory,
  passphrase: string,
  marker: string,
) {
  requireCheck(rows && observed.length === 13);
  const uploads = observed.filter(
    (request) => request.path === "/upload" && request.body !== "{}",
  );
  requireCheck(uploads.length === 1);
  const upload: {
    frames: { version: string; frame: string; frameSha256: string }[];
  } = JSON.parse(uploads[0].body);
  const stored = rows["opencharter_private.signing_reviewed_pdfs"];
  requireCheck(stored.length === 2 && upload.frames.length === stored.length);
  requireCheck(
    upload.frames.every((sent) =>
      stored.some(
        (row) =>
          row.ciphertext_version_id === sent.version &&
          row.frame === "\\x" + sent.frame &&
          row.frame_sha256 === "\\x" + sent.frameSha256 &&
          row.key_version === null,
      ),
    ),
  );

  const content = JSON.stringify({ rows, observed });
  for (const secret of [passphrase, marker]) {
    const bytes = Buffer.from(secret);
    requireCheck(
      [
        secret,
        bytes.toString("hex"),
        bytes.toString("base64"),
        bytes.toString("base64url"),
      ].every((representation) => !content.includes(representation)),
    );
  }
  requireCheck(!content.includes("%PDF-") && !content.includes("255044462d"));
}

let phase = "starting the loopback fixture";
const service = fork(serverPath, [process.argv[2]], {
  execArgv: [],
  stdio: ["ignore", "ignore", "ignore", "ipc"],
});
try {
  const { port } = await reply<{ port: number }>(service);
  requireCheck(Number.isInteger(port) && port > 0);
  const origin = "http://127.0.0.1:" + port;
  phase = "launching isolated Chromium contexts";
  const browser = await chromium.launch();
  try {
    const initiator = await browser.newContext({ serviceWorkers: "block" });
    const receiver = await browser.newContext({ serviceWorkers: "block" });
    const initiatorAllowed = await restrict(initiator, origin);
    const receiverAllowed = await restrict(receiver, origin);
    const first = await initiator.newPage();
    const second = await receiver.newPage();
    let browserDiagnostics = 0;
    for (const page of [first, second]) {
      page.on("console", (message) => {
        if (
          !/^Failed to load resource: the server responded with a status of 404(?: \(Not Found\))?$/.test(
            message.text(),
          )
        ) {
          browserDiagnostics += 1;
        }
      });
      page.on("pageerror", () => {
        browserDiagnostics += 1;
      });
    }
    await first.goto(origin);
    await second.goto(origin);

    phase = "checking inactive fixture admission";
    requireCheck(
      await first.evaluate(async () => {
        const failures = await Promise.all([
          fetch("/plan"),
          fetch("/receipt"),
          fetch("/upload", { method: "POST", body: "{}" }),
          fetch("/artifact", { method: "POST", body: "{}" }),
        ]);
        return failures.every((response) => response.status === 404);
      }),
    );
    requireCheck(
      (await reply<{ enabled: boolean }>(service, "enable")).enabled,
    );

    // Simulate out-of-band custody in the controller. The child service gets
    // only HTTP traffic and the enable and inventory IPC commands.
    const passphrase = randomBytes(32).toString("base64url");
    const marker = randomBytes(24).toString("hex");
    const input = { fixtureModule, passphrase, marker };
    phase = "uploading the browser-encrypted PDF set";
    requireCheck(
      await first.evaluate(async ({ fixtureModule, passphrase, marker }) => {
        const fixture: Fixture = await import(fixtureModule);
        return fixture.uploadFixturePdf(passphrase, marker);
      }, input),
    );
    requireCheck(await emptyBrowserStorage(first));
    await initiator.close();

    phase =
      "authenticating the exact committed frames in the receiving context";
    requireCheck(
      await second.evaluate(async ({ fixtureModule, passphrase, marker }) => {
        const fixture: Fixture = await import(fixtureModule);
        return fixture.openFixturePdfs(passphrase, marker);
      }, input),
    );
    phase = "checking browser storage and loopback confinement";
    requireCheck(await emptyBrowserStorage(second));
    requireCheck(
      initiatorAllowed() && receiverAllowed() && browserDiagnostics === 0,
    );
    await receiver.close();

    phase = "inventorying persisted rows and service request material";
    verifyInventory(
      await reply<Inventory>(service, "inventory"),
      passphrase,
      marker,
    );
  } finally {
    await browser.close();
  }
  process.stdout.write(
    "Sealed confidentiality passed in two Chromium contexts with committed private PostgreSQL frames and a standard master-key control.\n",
  );
} catch {
  process.stderr.write("Sealed confidentiality failed while " + phase + ".\n");
  process.exitCode = 1;
} finally {
  if (service.connected) service.disconnect();
}
