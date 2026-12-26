import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const agent = new URL("./agent-verified-fetch.ts", import.meta.url);
const standalone = new URL("./standalone-verified-fetch.ts", import.meta.url);

function checkChild({
  args = [],
  env = {},
  cwd,
  beforeImport = "",
  denied = true,
  standaloneDenied = denied,
}: {
  args?: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  beforeImport?: string;
  denied?: boolean;
  standaloneDenied?: boolean;
}) {
  const program = `
    ${beforeImport}
    const { createAgentSupabaseFetch } = await import(${JSON.stringify(agent.href)});
    const { createStandaloneSupabaseFetch } = await import(${JSON.stringify(standalone.href)});

    const origin = "http://127.0.0.1:54321";
    async function checkDispatch(createFetch, denied) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return new Response(null, { status: 204 });
      };
      try {
        const request = createFetch(origin);
        const response = await request(origin + "/auth/v1/user");
        if (denied || response.status !== 204 || calls !== 1) process.exitCode = 1;
      } catch (error) {
        if (
          !denied ||
          calls !== 0 ||
          !(error instanceof TypeError) ||
          error.message !== "Agent Supabase request unavailable" ||
          "cause" in error
        ) process.exitCode = 1;
      }
    }
    await checkDispatch(createAgentSupabaseFetch, ${denied});
    await checkDispatch(createStandaloneSupabaseFetch, ${standaloneDenied});
  `;
  const child = spawnSync(
    process.execPath,
    [...args, "--input-type=module", "--eval", program],
    { cwd, env, timeout: 10_000 },
  );

  expect(child.status).toBe(0);
  expect(child.stdout?.length).toBe(0);
  expect(child.stderr?.length).toBe(0);
}

it.each(["hTtP", "https", "http2", "net", "tls", "fs,Ht*"])(
  "refuses active startup debug category %s after clearing the environment",
  (category) => {
    checkChild({
      env: { NODE_DEBUG: category },
      beforeImport: "delete process.env.NODE_DEBUG;",
    });
  },
);

it.skipIf(process.platform !== "linux")(
  "permits benign Node startup options and empty diagnostics",
  () => {
    checkChild({
      env: {
        NODE_OPTIONS: '"--enable-source-maps" --max-old-space-size=256',
        NODE_DEBUG: "",
        NODE_DEBUG_NATIVE: "",
        SSLKEYLOGFILE: "",
      },
      denied: false,
    });
  },
);

it("refuses an inherited TLS keylog option cleared before the guard is loaded", () => {
  checkChild({
    env: { NODE_OPTIONS: "--tls-keylog=fixture.keys" },
    beforeImport: "delete process.env.NODE_OPTIONS;",
    standaloneDenied: process.platform === "linux",
  });
});

it.each(["darwin", "win32"])(
  "allows only standalone dispatch without startup diagnostics on %s",
  (platform) => {
    checkChild({
      beforeImport: `Object.defineProperty(process, "platform", { value: "${platform}" });`,
      standaloneDenied: false,
    });
  },
);

it.skipIf(process.platform !== "linux")(
  "allows only standalone dispatch when the original environment is unreadable",
  () => {
    checkChild({
      beforeImport: `
        const { default: fs } = await import("node:fs");
        const { syncBuiltinESMExports } = await import("node:module");
        const readFileSync = fs.readFileSync;
        fs.readFileSync = (path, ...args) => {
          if (path === "/proc/self/environ") throw new Error("Fixture read failure");
          return readFileSync(path, ...args);
        };
        syncBuiltinESMExports();
      `,
      standaloneDenied: false,
    });
  },
);

it.each([
  { name: "CLI assignment", args: ["--tls-keylog=fixture.keys"] },
  { name: "underscore CLI", args: ["--tls_keylog", "fixture.keys"] },
  {
    name: "quoted and escaped NODE_OPTIONS",
    env: { NODE_OPTIONS: String.raw`"--tls\_keylog" "fixture keys"` },
  },
  { name: "SSLKEYLOGFILE", env: { SSLKEYLOGFILE: "fixture.keys" } },
  { name: "config file", args: ["--config-file=fixture.json"] },
  {
    name: "experimental config alias",
    args: ["--experimental-config-file=fixture.json"],
  },
  {
    name: "default config alias",
    args: ["--experimental-default-config-file"],
  },
  { name: "environment file", args: ["--env-file=fixture.env"] },
  {
    name: "optional environment file",
    args: ["--env-file-if-exists", "fixture.env"],
  },
])("refuses $name without writing TLS keys", async (startup) => {
  const cwd = await mkdtemp(join(tmpdir(), "opencharter-diagnostics-"));
  const config = JSON.stringify({
    nodeOptions: { "tls-keylog": "fixture.keys" },
  });
  try {
    await writeFile(join(cwd, "fixture.json"), config);
    await writeFile(join(cwd, "node.config.json"), config);
    await writeFile(
      join(cwd, "fixture.env"),
      "NODE_OPTIONS=--tls-keylog=fixture.keys\n",
    );
    checkChild({ ...startup, cwd });
    expect((await readdir(cwd)).length).toBe(3);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
