// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import {
  fixtureIntakeAttemptHeader,
  fixtureIntakePageHeader,
  type FixtureArtifact,
  type FixtureReceipt,
  type FixtureRequestObservation,
} from "../../../packages/signing/src/sealed/confidentiality-browser.fixture.ts";
import type { SealedIntakeScope } from "../../../packages/signing/src/sealed/intake-policy.ts";

type Fixture =
  typeof import("../../../packages/signing/src/sealed/confidentiality-browser.fixture.ts");
type FixtureEvidence = ReturnType<
  typeof import("../../../packages/signing/src/sealed/confidentiality-intake.fixture.ts").fixtureIntakeEvidence
>;
type Inventory = {
  observed: FixtureRequestObservation[];
  rows: Record<string, Record<string, unknown>[]>;
};

const fixtureModule = "/sealed/confidentiality-browser.fixture.ts";
const uploadPhase = "uploading the browser-encrypted PDF set";
const apiPaths = new Set([
  "/plan",
  "/cancel",
  "/upload",
  "/receipt",
  "/artifact",
]);
function intakeHeaders(
  { attemptId }: SealedIntakeScope,
  pageId: string | null,
): Record<string, string> {
  return pageId
    ? {
        [fixtureIntakeAttemptHeader]: attemptId,
        [fixtureIntakePageHeader]: pageId,
      }
    : { [fixtureIntakeAttemptHeader]: attemptId };
}

function requestPageId({ headers }: FixtureRequestObservation) {
  const index = headers.findIndex(
    (value, position) =>
      position % 2 === 0 && value.toLowerCase() === fixtureIntakePageHeader,
  );
  return index === -1 ? undefined : headers[index + 1];
}

function uploadProbe(scope: SealedIntakeScope, pageId: string | null) {
  return {
    method: "POST",
    body: "{}",
    headers: {
      ...intakeHeaders(scope, pageId),
      "Content-Type": "application/json",
    },
  };
}
const serverPath = fileURLToPath(
  new URL(
    "../../../packages/signing/src/sealed/confidentiality-server.fixture.ts",
    import.meta.url,
  ),
);

function requireCheck(condition: unknown) {
  if (!condition) throw new Error("Unexpected sealed confidentiality result.");
}

async function reply<Reply>(
  child: ChildProcess,
  request?: string | { scenario: string; pageId: string },
) {
  requireCheck(child.exitCode === null && child.signalCode === null);
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(20_000),
  ]);
  try {
    const result = Promise.race([
      once(child, "message", { signal }),
      once(child, "exit", { signal }).then(() => {
        throw new Error("The loopback fixture exited before replying.");
      }),
    ]);
    if (request) child.send(request);
    const [message] = await result;
    return message as Reply;
  } finally {
    controller.abort();
  }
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
  authorization: readonly FixtureArtifact[],
  deniedVersion: string,
  preflight: readonly [string, string, string, number][],
  pageIds: readonly string[],
) {
  requireCheck(rows && observed?.every((request) => request.expected));
  const admissionTraffic = observed.filter((request) =>
    apiPaths.has(request.path),
  );
  const describe = ({ method, path, body }: FixtureRequestObservation) =>
    JSON.stringify([method, path, body]);
  requireCheck(
    preflight.every(([method, path, body, status], index) => {
      const request = admissionTraffic[index];
      return (
        request &&
        describe(request) === JSON.stringify([method, path, body]) &&
        request.status === status
      );
    }),
  );
  const api = admissionTraffic.slice(preflight.length);

  const expectedReads = authorization.flatMap(({ context, version }) => [
    { slot: context.documentSlot, version },
    { slot: 2, version },
    { slot: context.documentSlot, version: deniedVersion },
  ]);
  requireCheck(
    api.length === 4 + expectedReads.length &&
      describe(api[0]) === JSON.stringify(["GET", "/plan", ""]) &&
      api[0].status === 200 &&
      requestPageId(api[0]) === pageIds.at(-1) &&
      api[1].method === "POST" &&
      api[1].path === "/upload" &&
      api[1].status === 204 &&
      api[1].bodyRead &&
      requestPageId(api[1]) === requestPageId(api[0]) &&
      describe(api[2]) === JSON.stringify(["POST", "/upload", ""]) &&
      api[2].status === 404 &&
      describe(api[3]) === JSON.stringify(["GET", "/receipt", ""]) &&
      api[3].status === 200 &&
      expectedReads.every(
        (selection, index) =>
          describe(api[4 + index]) ===
          JSON.stringify(["POST", "/artifact", JSON.stringify(selection)]),
      ),
  );
  requireCheck(
    admissionTraffic.every(
      ({ path, status, bodyRead }) =>
        path !== "/upload" || status !== 404 || !bodyRead,
    ),
  );
  requireCheck(
    observed.filter(({ path }) => path === "/").length === pageIds.length &&
      observed.filter(({ path }) => path === "/receive").length === 1 &&
      observed.filter(({ path }) => path === fixtureModule).length ===
        pageIds.length + 1 &&
      observed.filter(({ path }) => path === "/favicon.ico").length <=
        pageIds.length + 1,
  );
  const upload: {
    frames: { version: string; frame: string; frameSha256: string }[];
  } = JSON.parse(api[1].body);
  const stored = rows["opencharter_private.signing_reviewed_pdfs"].filter(
    (row) => row.mode === "sealed",
  );
  requireCheck(
    stored.length === authorization.length &&
      upload.frames.length === authorization.length,
  );
  requireCheck(
    authorization.every(({ version }, index) => {
      const sent = upload.frames[index];
      return (
        sent.version === version &&
        stored.some(
          (row) =>
            row.ciphertext_version_id === sent.version &&
            row.frame === "\\x" + sent.frame &&
            row.frame_sha256 === "\\x" + sent.frameSha256 &&
            row.key_version === null,
        )
      );
    }),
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
  const ready = await reply<
    | {
        port: number;
        authorization: [FixtureArtifact, FixtureArtifact];
      }
    | { startupFailed: "modules" | "control" | "baseline" }
  >(service);
  if ("startupFailed" in ready) {
    phase = {
      modules: "loading the loopback fixture modules",
      control: "preparing the standard storage control",
      baseline: "taking the disposable database baseline",
    }[ready.startupFailed];
    throw new Error("The loopback fixture could not start.");
  }
  const { port, authorization } = ready;
  requireCheck(
    Number.isInteger(port) &&
      port > 0 &&
      authorization.length === 2 &&
      authorization[0].context.purpose === "document" &&
      authorization[1].context.purpose === "normalized-pdf" &&
      authorization[0].version !== authorization[1].version,
  );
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
    requireCheck((await first.goto(origin))?.ok());
    requireCheck((await second.goto(origin + "/receive"))?.ok());
    const readPageId = async () => {
      const pageId = await first
        .locator(`meta[name="${fixtureIntakePageHeader}"]`)
        .getAttribute("content");
      if (!pageId) throw new Error("Missing initiating page binding.");
      return pageId;
    };
    let pageId = await readPageId();
    const pageIds = [pageId];

    phase = "checking inactive fixture admission";
    const preflight: [string, string, string, number][] = [];
    const observeScenario = (name: string) =>
      reply<{ evidence: FixtureEvidence; scope: SealedIntakeScope }>(
        service,
        { scenario: name, pageId },
      );
    const checkPlan = async (
      status: number,
      scope: SealedIntakeScope,
      binding = pageId,
    ) => {
      requireCheck(
        (await first.evaluate(
          async (headers) => (await fetch("/plan", { headers })).status,
          intakeHeaders(scope, binding),
        )) === status,
      );
      preflight.push(["GET", "/plan", "", status]);
    };
    const requireDeniedUpload = async (
      scope: SealedIntakeScope,
      page = first,
      binding: string | null = pageId,
    ) => {
      requireCheck(
        (await page.evaluate(
          async (probe) => (await fetch("/upload", probe)).status,
          uploadProbe(scope, binding),
        )) === 404,
      );
    };
    const checkDeniedUpload = async (
      scope: SealedIntakeScope,
      page = first,
      binding: string | null = pageId,
    ) => {
      await requireDeniedUpload(scope, page, binding);
      preflight.push(["POST", "/upload", "", 404]);
    };
    requireCheck(
      await first.evaluate(async () => {
        const receipt = await fetch("/receipt");
        const artifact = await fetch("/artifact", {
          method: "POST",
          body: "{}",
        });
        return receipt.status === 404 && artifact.status === 404;
      }),
    );
    preflight.push(
      ["GET", "/receipt", "", 404],
      ["POST", "/artifact", "{}", 404],
    );

    for (const scenario of [
      "default-setting",
      "invalid-setting",
      "selection-only",
      "setting-only",
      "unqualified-release",
      "crossed-plan",
    ]) {
      const { scope } = await observeScenario(scenario);
      await checkPlan(404, scope);
      await checkDeniedUpload(scope);
    }

    phase = "checking an edit before the first admission";
    const edited = await observeScenario("qualified");
    await reply(service, "change-plan");
    await checkPlan(404, edited.scope);
    await checkDeniedUpload(edited.scope);

    phase = "rechecking scope and plan at ciphertext admission";
    for (const scenario of ["revoke-scope", "change-plan"]) {
      const { scope } = await observeScenario("qualified");
      await checkPlan(200, scope);
      await reply(service, scenario);
      await checkDeniedUpload(scope);
      await checkPlan(404, scope);
    }

    phase = "rejecting a retired attempt after replacement";
    const retired = await observeScenario("qualified");
    await checkPlan(200, retired.scope);
    const replacement = await observeScenario("qualified");
    await checkPlan(200, replacement.scope);
    requireCheck(
      await first.evaluate(
        async ({ fixtureModule, authorization, retired }) => {
          const fixture: Fixture = await import(fixtureModule);
          let read = false;
          const uploaded = await fixture.uploadFixturePdf(
            retired.scope,
            authorization,
            () => retired.evidence,
            () => {
              read = true;
              return { passphrase: "", marker: "" };
            },
          );
          return !uploaded && !read;
        },
        { fixtureModule, authorization, retired },
      ),
    );
    preflight.push(["GET", "/plan", "", 404]);
    await checkDeniedUpload(retired.scope);

    phase = "checking browser retirement before reading content";
    const checkBrowserDenial = async (
      scope: SealedIntakeScope,
      evidence: unknown,
    ) => {
      requireCheck(
        await first.evaluate(
          async ({ fixtureModule, scope, authorization, evidence }) => {
            const fixture: Fixture = await import(fixtureModule);
            let read = false;
            const uploaded = await fixture.uploadFixturePdf(
              scope,
              authorization,
              () => evidence,
              () => {
                read = true;
                return { passphrase: "", marker: "" };
              },
            );
            return !uploaded && !read;
          },
          { fixtureModule, scope, authorization, evidence },
        ),
      );
    };
    const reloadAndDeny = async (scope: SealedIntakeScope) => {
      const previousPageId = pageId;
      requireCheck((await first.reload())?.ok());
      pageId = await readPageId();
      requireCheck(!pageIds.includes(pageId));
      pageIds.push(pageId);
      requireCheck(
        (
          await reply<{ selectionDenied: boolean }>(service, {
            scenario: "qualified",
            pageId: previousPageId,
          })
        ).selectionDenied,
      );
      const { evidence } = await reply<{ evidence: FixtureEvidence }>(
        service,
        "refresh-observations",
      );
      await checkBrowserDenial(scope, evidence);
      preflight.push(["GET", "/plan", "", 404]);
      await checkPlan(404, scope, previousPageId);
      await checkDeniedUpload(scope, first, previousPageId);
      await checkDeniedUpload(scope);
    };

    const changes = [
      (facts: FixtureEvidence) => ({ ...facts, administrator: undefined }),
      ({ draft, ...facts }: FixtureEvidence) => {
        const { review } = draft;
        const documentVersionId = randomUUID();
        return {
          ...facts,
          draft: {
            ...draft,
            review: {
              ...review,
              reviewedDocuments: review.reviewedDocuments.map((doc) => ({
                ...doc,
                documentVersionId,
              })),
              grants: review.grants.map((grant) => ({
                ...grant,
                documentVersionId,
              })),
            },
          },
        };
      },
      ({ draft, ...facts }: FixtureEvidence) => ({
        ...facts,
        draft: {
          ...draft,
          review: {
            ...draft.review,
            plan: {
              ...draft.review.plan,
              documents: draft.review.plan.documents.map((doc) => ({
                ...doc,
                pageCount: 2,
              })),
            },
          },
        },
      }),
    ];
    for (const [index, change] of changes.entries()) {
      const { scope, evidence } = await observeScenario("qualified");
      await checkBrowserDenial(scope, change(evidence));
      preflight.push(["GET", "/plan", "", 200], ["POST", "/cancel", "", 204]);

      const refreshed = await reply<{ evidence: FixtureEvidence }>(
        service,
        "refresh-observations",
      );
      await checkPlan(404, scope);
      await checkBrowserDenial(scope, refreshed.evidence);
      await checkDeniedUpload(scope);
      if (index === 0) await reloadAndDeny(scope);
    }

    phase = "checking concurrent broker preflight and navigation";
    const duplicate = await observeScenario("qualified");
    const statuses = await first.evaluate(
      async (headers) => {
        const plan = async () => (await fetch("/plan", { headers })).status;
        return Promise.all([plan(), plan()]);
      },
      intakeHeaders(duplicate.scope, pageId),
    );
    requireCheck(statuses.includes(200) && statuses.includes(404));
    preflight.push(["GET", "/plan", "", 200], ["GET", "/plan", "", 404]);
    await checkDeniedUpload(duplicate.scope);

    const admitted = await observeScenario("qualified");
    await checkPlan(200, admitted.scope);
    await checkDeniedUpload(admitted.scope, second, null);
    await reloadAndDeny(admitted.scope);

    const reserved = await observeScenario("qualified");
    await reloadAndDeny(reserved.scope);

    const { evidence, scope } = await observeScenario("qualified");
    phase = uploadPhase;
    // The first browser creates content only after admission. The controller
    // carries it out of band to the second browser and never to the broker.
    const secrets = await first.evaluate(
      async ({ fixtureModule, scope, authorization, evidence }) => {
        const fixture: Fixture = await import(fixtureModule);
        let secrets: { passphrase: string; marker: string } | undefined;
        let reads = 0;
        const readContent = () => {
          reads += 1;
          const secret = new Uint8Array(32);
          crypto.getRandomValues(secret);
          const passphrase = btoa(String.fromCharCode(...secret))
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "");
          secret.fill(0);
          secrets = {
            passphrase,
            marker: crypto.randomUUID().replaceAll("-", ""),
          };
          return secrets;
        };
        const upload = () =>
          fixture.uploadFixturePdf(
            scope,
            authorization,
            () => evidence,
            readContent,
          );
        const [uploaded, concurrent] = await Promise.all([upload(), upload()]);
        return uploaded && !concurrent && reads === 1 ? secrets : undefined;
      },
      { fixtureModule, scope, authorization, evidence },
    );
    if (!secrets) {
      throw new Error("The fixture could not admit sealed content.");
    }
    phase = "rejecting uploads after the ciphertext commits";
    await requireDeniedUpload(scope);
    const { passphrase, marker } = secrets;
    const deniedVersion = randomUUID();
    const input = { fixtureModule, passphrase, marker };
    requireCheck(await emptyBrowserStorage(first));
    await initiator.close();

    phase =
      "authenticating the exact committed frames in the receiving context";
    requireCheck(
      await second.evaluate(
        async ({
          fixtureModule,
          passphrase,
          marker,
          authorization,
          deniedVersion,
        }) => {
          const fixture: Fixture = await import(fixtureModule);
          const response = await fetch("/receipt", { cache: "no-store" });
          if (!response.ok) return false;
          const receipts: FixtureReceipt[] = await response.json();
          if (receipts.length !== 2) return false;
          for (const receipt of receipts) {
            if (
              await fixture.openFixturePdfs(
                passphrase,
                marker,
                authorization,
                [receipt, receipt],
                deniedVersion,
              )
            ) {
              return false;
            }
          }
          return fixture.openFixturePdfs(
            passphrase,
            marker,
            authorization,
            receipts,
            deniedVersion,
          );
        },
        { ...input, authorization, deniedVersion },
      ),
    );
    phase = "checking browser storage and loopback confinement";
    requireCheck(await emptyBrowserStorage(second));
    requireCheck(
      initiatorAllowed() && receiverAllowed() && browserDiagnostics === 0,
    );
    await receiver.close();

    phase = "inventorying persisted rows and service request material";
    const inventory = await reply<Inventory>(service, "inventory");
    verifyInventory(
      inventory,
      passphrase,
      marker,
      authorization,
      deniedVersion,
      preflight,
      pageIds,
    );

    phase = "checking the broker rejects and records unexpected requests";
    const probes = [
      { method: "POST", path: "/", body: "" },
      { method: "POST", path: fixtureModule, body: "" },
      { method: "GET", path: "/unexpected", body: "" },
      {
        method: "POST",
        path: "/artifact",
        body: JSON.stringify({
          slot: 1,
          version: authorization[0].version,
          unexpected: true,
        }),
      },
    ];
    for (const { method, path, body } of probes) {
      const response = await fetch(origin + path, {
        method,
        body: body || undefined,
        headers: body ? { "Content-Type": "application/json" } : {},
      });
      requireCheck(response.status === 404);
    }
    const { observed } = await reply<{
      observed: FixtureRequestObservation[];
    }>(service, "traffic");
    const departures = observed.filter(({ path }) => path === "/leave");
    const leavingPages = departures.map(requestPageId);
    requireCheck(
      new Set(leavingPages).size === leavingPages.length &&
        departures.every(
          (request, index) =>
            request.method === "POST" &&
            (request.status === 204 || request.status === 404) &&
            !request.bodyRead &&
            pageIds.some((pageId) => pageId === leavingPages[index]),
        ),
    );
    const rejected = observed
      .slice(inventory.observed.length)
      .filter(({ path }) => path !== "/leave");
    requireCheck(
      rejected.length === probes.length &&
        rejected.every(
          ({ method, path, body, expected }, index) =>
            !expected &&
            method === probes[index].method &&
            path === probes[index].path &&
            body === probes[index].body,
        ),
    );
  } finally {
    await browser.close();
  }
  process.stdout.write(
    "Sealed confidentiality passed in two Chromium contexts with committed private PostgreSQL frames and a standard master-key control.\n",
  );
} catch {
  if (phase === uploadPhase && service.connected) {
    const traffic = await reply<{ observed: FixtureRequestObservation[] }>(
      service,
      "traffic",
    ).catch(() => undefined);
    const requests = traffic?.observed ?? [];
    const plan = requests.filter(({ path }) => path === "/plan").at(-1);
    const upload = plan
      ? requests
          .slice(requests.lastIndexOf(plan) + 1)
          .find(({ path }) => path === "/upload")
      : undefined;
    if (plan?.status !== 200) phase = "admitting the sealed upload plan";
    else if (upload?.status === 404) phase = "admitting the sealed upload";
    else if (upload?.status === 500) phase = "persisting the sealed upload";
  }
  process.stderr.write("Sealed confidentiality failed while " + phase + ".\n");
  process.exitCode = 1;
} finally {
  if (service.connected) service.disconnect();
}
