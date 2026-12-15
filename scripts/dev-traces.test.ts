import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const repository = fileURLToPath(new URL("..", import.meta.url));
const scratch = join(repository, ".next");
const unusedStore = ".dev-traces-unused-pnpm-store";

function copyDevelopmentDependencies(source: string, destination: string) {
  const required = [".bin", ".pnpm"];
  // List only the root entries so cp never descends into Vitest's live cache.
  const entries = readdirSync(source).filter(
    (entry) => entry !== ".vitest-cache" && !required.includes(entry),
  );
  mkdirSync(destination);
  execFileSync(
    "cp",
    [
      "-al",
      "--",
      ...required.concat(entries).map((entry) => join(source, entry)),
      destination,
    ],
    { stdio: "pipe" },
  );
}

function copyDevelopmentWorkspace(destination: string) {
  for (const name of [
    "apps",
    "packages",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    "turbo.json",
  ]) {
    cpSync(join(repository, name), join(destination, name), {
      recursive: true,
      verbatimSymlinks: true,
      filter(source) {
        const name = basename(source);
        return (
          (name === ".bin" || !name.startsWith(".")) &&
          !name.endsWith(".tsbuildinfo")
        );
      },
    });
  }
  // The fixture starts from the frozen install. Keep pnpm's pre-run installer
  // disabled even for package scripts started by Turbo with a filtered environment.
  const pnpmWorkspace = join(destination, "pnpm-workspace.yaml");
  writeFileSync(
    pnpmWorkspace,
    `${readFileSync(pnpmWorkspace, "utf8").trimEnd()}\nverifyDepsBeforeRun: false\nstoreDir: ./${unusedStore}\n`,
  );
  // Keep pnpm's relative dependency links inside the clean workspace without reinstalling.
  copyDevelopmentDependencies(
    join(repository, "node_modules"),
    join(destination, "node_modules"),
  );
}

async function freeWorkerPort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  listener.close();
  await once(listener, "close");
  if (!address || typeof address === "string") {
    throw new Error("Could not reserve a loopback port for the worker.");
  }
  return String(address.port);
}

function expectNoCallbackMarker(
  workspace: string,
  output: string,
  marker: string,
) {
  expect(output.includes(marker), "callback value in process output").toBe(
    false,
  );
  for (const path of ["apps/web/.next", "apps/web/.turbo", ".turbo"]) {
    const directory = join(workspace, path);
    if (!existsSync(directory)) continue;
    for (const file of readdirSync(directory, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (
        file.isFile() &&
        (/^trace(?:[.-]|$)/u.test(file.name) || file.name.endsWith(".log"))
      ) {
        const contents = readFileSync(join(file.parentPath, file.name));
        expect(
          contents.includes(marker),
          `callback value in ${file.name}`,
        ).toBe(false);
      }
    }
  }
}

test("the dependency copy skips the Vitest cache and preserves pnpm links", () => {
  const fixture = mkdtempSync(join(tmpdir(), "dev-traces-deps-"));
  try {
    const source = join(fixture, "source");
    const destination = join(fixture, "destination");
    const target = ".pnpm/fixture@1.0.0/node_modules/fixture";
    mkdirSync(join(source, target), { recursive: true });
    writeFileSync(join(source, target, "index.js"), "fixture");
    symlinkSync(target, join(source, "fixture"));
    mkdirSync(join(source, ".bin"));
    mkdirSync(join(source, ".vitest-cache", "changing"), { recursive: true });
    writeFileSync(join(source, ".vitest-cache", "changing", "entry"), "cache");

    copyDevelopmentDependencies(source, destination);

    expect(existsSync(join(destination, ".vitest-cache"))).toBe(false);
    expect(existsSync(join(destination, ".bin"))).toBe(true);
    expect(readlinkSync(join(destination, "fixture"))).toBe(target);
    expect(readFileSync(join(destination, "fixture", "index.js"), "utf8")).toBe(
      "fixture",
    );

    rmSync(join(source, ".pnpm"), { recursive: true });
    expect(() => {
      copyDevelopmentDependencies(source, join(fixture, "missing-store"));
    }).toThrow(/\.pnpm/u);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test.each([
  ["root", ["dev"]],
  ["web package", ["--filter", "@opencharter/web", "dev"]],
] as const)(
  "%s dev leaves synthetic callback values out of traces and logs",
  async (_name, args) => {
    mkdirSync(scratch, { recursive: true });
    const workspace = mkdtempSync(join(scratch, "dev-traces-"));
    try {
      copyDevelopmentWorkspace(workspace);
      const modules = join(workspace, "node_modules");
      const modulesInode = statSync(modules).ino;
      const server = spawn("pnpm", args, {
        cwd: workspace,
        detached: true,
        env: {
          PATH: process.env.PATH,
          DO_NOT_TRACK: "1",
          NEXT_TELEMETRY_DISABLED: "1",
          TURBO_TELEMETRY_DISABLED: "1",
          PORT: "0",
          WORKER_HEALTH_PORT: await freeWorkerPort(),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      server.stdout.on("data", (chunk) => {
        output += chunk.toString();
      });
      server.stderr.on("data", (chunk) => {
        output += chunk.toString();
      });
      const closed = once(server, "close");
      const marker = `synthetic-noncredential-${randomUUID()}`;
      try {
        let address;
        for (
          let attempt = 0;
          attempt < 150 && server.exitCode === null;
          attempt++
        ) {
          address = output.match(
            /Local:\s+(http:\/\/127\.0\.0\.1:[1-9][0-9]*)/u,
          )?.[1];
          if (address) break;
          await setTimeout(200);
        }
        expect(
          address,
          "development server did not report a loopback address",
        ).toBeDefined();
        const health = await fetch(`${address}/api/health`, {
          signal: AbortSignal.timeout(40_000),
        });
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({ status: "ok" });

        const response = await fetch(`${address}/auth/confirm?code=${marker}`, {
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
        });
        expect(response.status).toBe(303);
        expect(response.headers.get("Location")).toBe("/sign-in?notice=link");
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
        expectNoCallbackMarker(workspace, output, marker);
      } finally {
        if (
          server.pid &&
          server.exitCode === null &&
          server.signalCode === null
        ) {
          process.kill(-server.pid, "SIGINT");
        }
        const stopped = await Promise.race([
          closed.then(() => true),
          setTimeout(15_000, false, { ref: false }),
        ]);
        if (!stopped && server.pid) process.kill(-server.pid, "SIGKILL");
        expect(stopped, "development server did not stop after SIGINT").toBe(
          true,
        );
      }
      expectNoCallbackMarker(workspace, output, marker);
      expect(
        statSync(modules).ino,
        "pnpm replaced the copied node_modules directory",
      ).toBe(modulesInode);
      expect(
        existsSync(join(workspace, unusedStore)),
        "pnpm created a store in the disposable workspace",
      ).toBe(false);
      expect(
        /Unexpected store location|The install that runs before scripts failed/u.test(
          output,
        ),
        "pnpm attempted a dependency install",
      ).toBe(false);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  },
  120_000,
);
