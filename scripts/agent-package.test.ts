import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const worker = join(root, "apps/worker");
const agentEntry = join(root, "packages/agent/src/index.ts");

test.each([
  { name: "unconfigured", env: {} },
  { name: "disabled", env: { LLM_ENABLED: "0" } },
  { name: "zero-budget", env: { LLM_MONTHLY_BUDGET_USD: "0" } },
])("the $name worker can load and run a local graph", ({ env }) => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
        import assert from "node:assert/strict";
        import { createRequire } from "node:module";
        import { Socket } from "node:net";

        let networkAttempts = 0;
        function rejectNetwork() {
          networkAttempts += 1;
          throw new Error("Unexpected network access");
        }
        globalThis.fetch = rejectNetwork;
        Socket.prototype.connect = rejectNetwork;

        const entry = await import("@opencharter/agent");
        const { END, START, StateGraph } = entry;
        assert.equal(Object.hasOwn(entry, "createModelRegistry"), false);
        assert.equal(Object.hasOwn(entry, "bindModelPreparation"), false);
        const resolve = createRequire(import.meta.resolve("@opencharter/agent")).resolve;
        resolve("@opencharter/core");
        resolve("@opencharter/core/server/equity-ledger");
        resolve("@opencharter/equity/server");
        for (const privatePath of ["src/index.ts", "src/models/registry.ts"]) {
          await assert.rejects(import("@opencharter/agent/" + privatePath), {
            code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
          });
        }

        const { z } = await import("zod");
        const state = z.object({ answer: z.string() });
        const graph = new StateGraph(state)
          .addNode("respond", () => ({ answer: "offline" }))
          .addEdge(START, "respond")
          .addEdge("respond", END)
          .compile();
        assert.deepEqual(await graph.invoke({ answer: "" }), { answer: "offline" });
        assert.equal(networkAttempts, 0);
      `,
    ],
    { cwd: worker, env, timeout: 15_000, encoding: "utf8" },
  );
  expect(result.status).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

// Building the real TypeScript program can exceed the default timeout under CI load.
test("the worker typechecks against the installed Node export", () => {
  const config = join(worker, "tsconfig.json");
  const parsed = ts.getParsedCommandLineOfConfigFile(config, undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  });
  if (!parsed) throw new Error("Missing worker TypeScript configuration");
  expect(parsed.errors).toEqual([]);
  const options = parsed.options;
  const fixturePath = join(worker, "src/agent-package-fixture.ts");
  const fixture = `
    import { END, START, StateGraph, type BaseChatModel } from "@opencharter/agent";
    export const graphPrimitives = { END, START, StateGraph };
    export const bindModel = (model: BaseChatModel): BaseChatModel => model;
  `;
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (path, ...args) =>
    path === fixturePath
      ? ts.createSourceFile(path, fixture, args[0])
      : getSourceFile(path, ...args);

  const program = ts.createProgram([fixturePath], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(diagnostics.map(({ code }) => code)).toEqual([]);

  for (const name of ["@opencharter/core", "@opencharter/equity/server"]) {
    expect(
      ts.resolveModuleName(name, agentEntry, options, ts.sys).resolvedModule,
    ).toBeDefined();
  }

  // Use the installed link while withholding the Node condition from the resolver.
  const browserOptions = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const browserResolution = ts.resolveModuleName(
    "@opencharter/agent",
    fixturePath,
    browserOptions,
    ts.sys,
  );
  expect(browserResolution.resolvedModule).toBeUndefined();
}, 15_000);
