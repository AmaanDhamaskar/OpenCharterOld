import { spawn } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { expect, it } from "vitest";

const workerPackage = new URL("../package.json", import.meta.url);
const modelSource = new URL(
  "../../../packages/agent/src/models/",
  import.meta.url,
);
const credential = "fixture-launcher-credential";

function providerProbe(hasLocalSettings: boolean, denied: boolean) {
  return String.raw`
    import { EventEmitter } from "node:events";
    import https from "node:https";
    import { syncBuiltinESMExports } from "node:module";
    import { Readable } from "node:stream";

    try {
      if (
        (process.env.WORKER_FIXTURE_LOCAL ?? "") !== ${JSON.stringify(hasLocalSettings ? "from-file" : "")} ||
        process.env.WORKER_FIXTURE_OVERRIDE !== "from-shell"
      ) {
        throw new Error("Unexpected worker environment");
      }

      let requests = 0;
      let authorized = false;
      https.Agent.prototype.createConnection = () => {
        throw new Error("Network use in provider fixture");
      };
      https.request = (options, receive) => {
        requests++;
        authorized = options.headers.authorization === ${JSON.stringify("Bearer " + credential)};
        return Object.assign(new EventEmitter(), {
          end() {
            receive(Object.assign(Readable.from([Buffer.from('{"reply":"fixture"}')]), {
              statusCode: 200,
              headers: {},
              complete: true,
            }));
          },
        });
      };
      syncBuiltinESMExports();

      const { readModelSettings } = await import(${JSON.stringify(new URL("settings/index.ts", modelSource).href)});
      const { requestModelJson } = await import(${JSON.stringify(new URL("transport/index.ts", modelSource).href)});
      const settings = readModelSettings({
        LLM_ENABLED: "1",
        LLM_PROVIDER: "openai-compatible",
        LLM_BASE_URL: "https://11.22.33.44/v1",
        LLM_MODEL: "fixture-model",
        LLM_API_KEY: process.env.WORKER_FIXTURE_CREDENTIAL,
        LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
        LLM_OUTPUT_USD_PER_MILLION_TOKENS: "1",
        LLM_MAX_INPUT_TOKENS: "100",
        LLM_MAX_OUTPUT_TOKENS: "100",
        LLM_RUN_BUDGET_USD: "1",
        LLM_MONTHLY_BUDGET_USD: "10",
      });
      const result = await requestModelJson(settings, "default", "{}");
      const passed = ${denied}
        ? !result.ok && result.code === "transport_failed" && requests === 0
        : result.ok && result.value.reply === "fixture" && requests === 1 && authorized;
      process.stdout.write(passed ? "provider probe passed\n" : "provider probe failed\n");
    } catch {
      process.stdout.write("provider probe failed\n");
    }
  `;
}

async function checkLauncher(
  command: string,
  cwd: string,
  hasLocalSettings: boolean,
) {
  // Execute the package script in an isolated worker directory. The shell and
  // development script both exec so the test owns the final Node process.
  const child = spawn("sh", ["-c", "exec " + command], {
    cwd,
    env: {
      PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
      WORKER_FIXTURE_OVERRIDE: "from-shell",
      ...(hasLocalSettings ? {} : { WORKER_FIXTURE_CREDENTIAL: credential }),
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  const probe = new Promise<string>((resolve) => {
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.includes("provider probe passed\n")) resolve("passed");
      if (output.includes("provider probe failed\n")) resolve("failed");
    });
    child.once("error", () => resolve("launch error"));
    child.once("close", () => resolve("exited without a result"));
  });

  try {
    expect(
      await Promise.race([probe, wait(10_000, "timed out", { ref: false })]),
    ).toBe("passed");
  } finally {
    child.kill();
    await closed;
  }
}

const cases = [
  ["start", "absent"],
  ["dev", "absent"],
  ["start", "safe"],
  ["dev", "safe"],
  ["start", "unsafe"],
  ["dev", "unsafe"],
] as const;

it.skipIf(process.platform !== "linux").each(cases)(
  "%s enforces the provider guard with %s local settings",
  async (launcher, localSettings) => {
    const root = await mkdtemp(join(tmpdir(), "opencharter-worker-start-"));
    const worker = join(root, "apps", "worker");
    const source = join(worker, "src");
    const scripts = join(worker, "scripts");
    const hasLocalSettings = localSettings !== "absent";

    try {
      await Promise.all([
        mkdir(source, { recursive: true }),
        mkdir(scripts, { recursive: true }),
      ]);
      // Replace the application entry point with an offline probe that uses
      // the production provider transport after the real bootstrap runs.
      await Promise.all([
        copyFile(workerPackage, join(worker, "package.json")),
        copyFile(
          new URL("./start.ts", import.meta.url),
          join(source, "start.ts"),
        ),
        copyFile(
          new URL("../scripts/dev.sh", import.meta.url),
          join(scripts, "dev.sh"),
        ),
        writeFile(
          join(source, "index.ts"),
          providerProbe(hasLocalSettings, localSettings === "unsafe"),
        ),
      ]);
      if (hasLocalSettings) {
        const nodeOptions =
          localSettings === "unsafe"
            ? "--tls-keylog=fixture.keys"
            : "--enable-source-maps";
        await writeFile(
          join(root, ".env.local"),
          [
            "WORKER_FIXTURE_LOCAL=from-file",
            "WORKER_FIXTURE_OVERRIDE=from-file",
            "WORKER_FIXTURE_CREDENTIAL=" + credential,
            "NODE_OPTIONS=" + nodeOptions,
            "",
          ].join("\n"),
        );
      }

      const manifest: { scripts: Record<typeof launcher, string> } = JSON.parse(
        await readFile(workerPackage, "utf8"),
      );
      await checkLauncher(manifest.scripts[launcher], worker, hasLocalSettings);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  15_000,
);
