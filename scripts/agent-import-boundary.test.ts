import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, test } from "vitest";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const agent = "packages/agent";
const worker = "apps/worker";
const signing = "packages/signing";
const modelBridge = agent + "/src/models/registry.ts";
const modelBridgeSpecifier = "../../../../../" + modelBridge;
const guardedRegistry = worker + "/src/agent/models/index.ts";
const providerSdk =
  /^(?:openai|ai|@anthropic-ai\/[^/]+|@google\/(?:genai|generative-ai)|@google-cloud\/(?:aiplatform|vertexai)|@langchain\/(?:openai|anthropic|google[^/]*|community)|@ai-sdk\/[^/]+)(?:\/|$)/;
const modelRuntime = /^@langchain\/(?:core|langgraph(?:-[^/]+)?)(?:\/|$)/;
const workerCredential =
  /^(?:NEXT_PUBLIC_)?(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GOOGLE_API_KEY|GEMINI_API_KEY|LLM_API_KEY(?:_(?:EXTRACTION|DRAFTING|REASONING))?|APP_ENCRYPTION_KEY|SUPABASE_SERVICE_ROLE_KEY)$/;

function within(path: string, directory: string) {
  return path === directory || path.startsWith(directory + "/");
}

function repositoryPath(path: string) {
  return relative(root, path).split(sep).join("/");
}

function canonicalRepositoryPath(path: string) {
  try {
    return repositoryPath(realpathSync(path));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
  }
}

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;
type PackageManifest = Partial<
  Record<(typeof dependencyFields)[number], Record<string, string>>
>;

function resolveDependencyAliases(path: string, version: string) {
  const localTarget =
    /^(?:file|link):(.+)$/.exec(version)?.[1] ??
    /^(?:workspace:)?(\.\.?\/.+)$/.exec(version)?.[1];
  if (localTarget) {
    const absolute = resolve(root, dirname(path), localTarget);
    const target = repositoryPath(absolute);
    const canonical = canonicalRepositoryPath(absolute) ?? target;
    return [...new Set([target, canonical])].map((name) =>
      name === agent ? "@opencharter/agent" : name,
    );
  }
  const alias =
    /^npm:((?:@[^/@]+\/)?[^/@]+)(?:@.*)?$/.exec(version)?.[1] ??
    /^workspace:((?:@[^/@]+\/)?[^/@]+)@.+$/.exec(version)?.[1];
  return alias ? [alias] : [];
}

function declaredDependencies(path: string, manifest: PackageManifest) {
  return dependencyFields.flatMap((field) =>
    Object.entries(manifest[field] ?? {}).map(([name, version]) => ({
      name,
      aliases: resolveDependencyAliases(path, version),
    })),
  );
}

function readDependencies(path: string) {
  return declaredDependencies(
    path,
    JSON.parse(readFileSync(join(root, path), "utf8")) as PackageManifest,
  );
}

function manifestViolations(
  path: string,
  dependencies: ReturnType<typeof declaredDependencies>,
) {
  const forbidden = dependencies.filter(({ name, aliases }) =>
    [name, ...aliases].some((specifier) =>
      providerSdk.test(specifier)
        ? !within(path, agent)
        : deniedImport(path, specifier),
    ),
  );
  return forbidden.map(() => path + ": private module dependency");
}

const relativeSpecifier = /^\.{1,2}\/[\w./@()[\]-]+$/;
const packageSpecifier =
  /^(?:(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*|node:[\w-]+)(?:\/[\w-][\w.-]*)*$/;

function throughNodeModules(path: string) {
  return path.split("/").some((part) => part.toLowerCase() === "node_modules");
}

function supportedModuleSpecifier(specifier: string) {
  return (
    (relativeSpecifier.test(specifier) || packageSpecifier.test(specifier)) &&
    !throughNodeModules(specifier) &&
    !specifier
      .split("/")
      .some((part) => part !== "." && part !== ".." && part.endsWith("."))
  );
}

function deniedImport(path: string, target: string) {
  if (throughNodeModules(target) || target === modelBridge) return true;
  if (providerSdk.test(target)) return !within(path, agent + "/src/models");
  if (within(path, agent)) return false;
  if (within(path, worker) && target === "@opencharter/agent") return false;

  const signingImport =
    within(target, signing) || within(target, "@opencharter/signing");
  return (
    (signingImport && !within(path, worker) && !within(path, signing)) ||
    within(target, agent) ||
    within(target, "@opencharter/agent") ||
    (!within(path, worker) &&
      (within(target, worker) ||
        within(target, "@opencharter/worker") ||
        modelRuntime.test(target)))
  );
}

function resolveCommonJsImport(importer: string, specifier: string) {
  try {
    return createRequire(importer).resolve(specifier);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") {
      throw error;
    }
  }
}

function deniedRelativeImport(
  path: string,
  specifier: string,
  importsModelBridge: boolean,
) {
  const deniesTarget = (target: string) =>
    (!importsModelBridge || target !== modelBridge) &&
    deniedImport(path, target);
  const importer = join(root, path);
  const absolute = resolve(dirname(importer), specifier);
  const lexical = repositoryPath(absolute).toLowerCase();
  if (deniesTarget(lexical)) return true;

  const compilerOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    resolveJsonModule: true,
  };
  const typescript = ts.resolveModuleName(
    specifier,
    importer,
    compilerOptions,
    ts.sys,
  ).resolvedModule?.resolvedFileName;
  const commonJs = resolveCommonJsImport(importer, specifier);
  return [absolute, typescript, commonJs].some((candidate) => {
    if (!candidate) return false;
    const canonical = canonicalRepositoryPath(candidate)?.toLowerCase();
    return canonical !== undefined && deniesTarget(canonical);
  });
}

function unwrapExpression(expression: ts.Expression) {
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    expression = expression.expression;
  }
  return expression;
}

function isLiteralRequireProperty(callee: ts.Expression) {
  if (ts.isPropertyAccessExpression(callee)) {
    return callee.name.text === "require";
  }
  if (!ts.isElementAccessExpression(callee)) return false;
  const property = unwrapExpression(callee.argumentExpression);
  return ts.isStringLiteralLike(property) && property.text === "require";
}

function moduleSpecifier(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal;
  }
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isCallExpression(node)) {
    const callee = unwrapExpression(node.expression);
    if (
      callee.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(callee) && callee.text === "require") ||
      isLiteralRequireProperty(callee)
    ) {
      const argument = node.arguments[0];
      return argument && unwrapExpression(argument);
    }
  }
}

function sourceViolations(
  path: string,
  source: string,
  packageDependencies: ReturnType<typeof declaredDependencies> = [],
  rootDependencies: ReturnType<typeof declaredDependencies> = [],
) {
  const dependencies = [...packageDependencies, ...rootDependencies];
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const violations = new Set<string>();
  function visit(node: ts.Node) {
    const specifier = moduleSpecifier(node);
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const { text } = specifier;
      const importsModelBridge =
        path === guardedRegistry &&
        ts.isImportDeclaration(node) &&
        text === modelBridgeSpecifier;
      if (!supportedModuleSpecifier(text)) {
        violations.add("unsupported module specifier");
      } else if (
        (relativeSpecifier.test(text)
          ? deniedRelativeImport(path, text, importsModelBridge)
          : deniedImport(path, text)) ||
        dependencies.some(
          ({ name, aliases }) =>
            within(text, name) &&
            aliases.some((alias) =>
              deniedImport(path, alias + text.slice(name.length)),
            ),
        )
      ) {
        violations.add("private module import");
      }
    }
    if (
      !within(path, worker) &&
      !within(path, agent) &&
      !within(path, signing) &&
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      workerCredential.test(node.text)
    ) {
      violations.add("worker credential reference");
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return [...violations];
}

test.each([
  [
    "apps/web/app/panel.tsx",
    'import { StateGraph } from "@opencharter/agent";',
  ],
  ["apps/web/app/panel.tsx", 'import("@opencharter/agent/server");'],
  ["apps/web/app/panel.tsx", 'import "@opencharter/signing";'],
  ["apps/web/app/panel.tsx", 'import type { T } from "@opencharter/agent";'],
  [
    "apps/web/lib/proxy.ts",
    'export * from "../../../packages/agent/src/index.ts";',
  ],
  [
    "packages/ui/src/index.ts",
    'export { run } from "../../../apps/worker/src/agent.ts";',
  ],
  [
    "packages/core/src/proxy.ts",
    'export type T = typeof import("@opencharter/agent");',
  ],
  [
    "apps/web/app/panel.tsx",
    'import { StateGraph } from "@langchain/langgraph";',
  ],
  [
    "apps/worker/src/proxy.ts",
    'import a from "@opencharter/agent/src/index.ts";',
  ],
  [
    "apps/worker/src/proxy.ts",
    'const client = require("openai/resources/chat");',
  ],
  ["packages/agent/src/run.ts", 'import sdk = require("@google/genai");'],
  [
    "packages/agent/src/run.ts",
    'export { Anthropic } from "@anthropic-ai/sdk";',
  ],
])("rejects private module access from %s (%s)", (path, source) => {
  expect(sourceViolations(path, source)).toEqual(["private module import"]);
});

test.each([
  'module.require("@opencharter/agent");',
  'module["require"]("@opencharter/agent");',
  'module[`require`]("@opencharter/agent");',
  '(module[("require")])?.(("@opencharter/agent"));',
])("checks literal CommonJS require calls (%s)", (source) => {
  expect(sourceViolations("apps/web/lib/proxy.cjs", source)).toEqual([
    "private module import",
  ]);
  expect(sourceViolations(worker + "/src/proxy.cjs", source)).toEqual([]);
});

test("checks literal specifiers inside TypeScript expression wrappers", () => {
  const source = '(require as NodeRequire)("openai" satisfies string);';
  expect(sourceViolations(worker + "/src/proxy.cts", source)).toEqual([
    "private module import",
  ]);
});

test("rejects a provider re-export through a package-local imports map", () => {
  const specifier = "#provider";
  const path = agent + "/package.json";
  const manifest = {
    dependencies: { openai: "6.0.0" },
    imports: { [specifier]: "openai" },
  };
  const dependencies = declaredDependencies(path, manifest);
  expect(manifestViolations(path, dependencies)).toEqual([]);
  const source = `export * from "${specifier}";`;
  const violations = sourceViolations(
    agent + "/src/run.ts",
    source,
    dependencies,
  );
  expect(violations).toEqual(["unsupported module specifier"]);
});

test("rejects a relative import through the worker's installed agent link", () => {
  const linkedEntry = "node_modules/@opencharter/agent/src/index.ts";
  expect(realpathSync(join(root, worker, linkedEntry))).toBe(
    realpathSync(join(root, agent, "src/index.ts")),
  );
  const source = `import "../${linkedEntry}";`;
  expect(sourceViolations(worker + "/src/run.ts", source)).toEqual([
    "unsupported module specifier",
  ]);
});

test("checks relative imports and workspace aliases through symlinks", () => {
  const directory = mkdtempSync(join(root, ".agent-boundary-"));
  try {
    symlinkSync(join(root, agent), join(directory, "runtime"), "junction");
    symlinkSync(join(root, agent, "src/index.ts"), join(directory, "entry.ts"));
    symlinkSync(
      join(root, "packages/core"),
      join(directory, "core"),
      "junction",
    );

    const path = worker + "/src/proxy.cts";
    const fromSource = relative(join(root, dirname(path)), directory)
      .split(sep)
      .join("/");
    for (const entry of ["runtime/src/index.ts", "entry", "entry.js"]) {
      const source = `import "${fromSource}/${entry}";`;
      expect(sourceViolations(path, source)).toEqual(["private module import"]);
    }
    const allowed = `import "${fromSource}/core/package.json";`;
    expect(sourceViolations(path, allowed)).toEqual([]);

    const manifest = "apps/web/package.json";
    const manifestPath = join(root, dirname(manifest));
    const link = relative(manifestPath, join(directory, "runtime"))
      .split(sep)
      .join("/");
    const dependencies = declaredDependencies(manifest, {
      dependencies: { runtime: "link:" + link },
    });
    expect(manifestViolations(manifest, dependencies)).toEqual([
      manifest + ": private module dependency",
    ]);
    expect(
      sourceViolations(
        "apps/web/lib/proxy.cjs",
        'require("runtime");',
        dependencies,
      ),
    ).toEqual(["private module import"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const agentEntry = new URL("../packages/agent/src/index.ts", import.meta.url);

test.each([
  agentEntry.href,
  fileURLToPath(agentEntry),
  "C:/repo/packages/agent/src/index.ts",
  "../../../packages/%61gent/src/index.ts",
  "../../../packages/agent/src/index.ts?copy",
  "../../../packages/agent/src/index.ts#copy",
  "../NODE_MODULES/@opencharter/agent/src/index.ts",
  "../../../packages/agent./src/index.ts",
  "@opencharter/core/../agent/src/index.ts",
])("rejects unsupported module specifier %s", (specifier) => {
  const source = `import(${JSON.stringify(specifier)});`;
  expect(sourceViolations(worker + "/src/run.ts", source)).toEqual([
    "unsupported module specifier",
  ]);
});

test.each([
  "../../../packages/agent/src/index.ts",
  "../../../packages/core/../agent/src/index.ts",
  "../../../packages/AGENT/src/index.ts",
])("rejects a direct relative agent import through %s", (specifier) => {
  const source = `import "${specifier}";`;
  expect(sourceViolations(worker + "/src/run.ts", source)).toEqual([
    "private module import",
  ]);
});

test.each([
  "node:fs/promises",
  "zod",
  "@opencharter/equity/server",
  "./run.ts",
  "../settings.ts",
])("accepts a normal module specifier %s", (specifier) => {
  const source = `import "${specifier}";`;
  expect(sourceViolations(worker + "/src/run.ts", source)).toEqual([]);
});

test("only the guarded worker registry can import model preparation", () => {
  const source = `import "${modelBridgeSpecifier}";`;
  const proxy = worker + "/src/agent/models/proxy.ts";
  expect(sourceViolations(guardedRegistry, source)).toEqual([]);
  expect(sourceViolations(proxy, source)).toEqual(["private module import"]);
  expect(
    sourceViolations(
      guardedRegistry,
      `export * from "${modelBridgeSpecifier}";`,
    ),
  ).toEqual(["private module import"]);
  expect(
    sourceViolations(
      agent + "/src/index.ts",
      'export * from "./models/registry.ts";',
    ),
  ).toEqual(["private module import"]);
  const adapter = "../../../../../" + agent + "/src/models/openai/index.ts";
  expect(sourceViolations(guardedRegistry, `import "${adapter}";`)).toEqual([
    "private module import",
  ]);
});

test("accepts worker use of the package and provider imports in the models directory", () => {
  expect(
    sourceViolations(worker + "/src/run.ts", 'import "@opencharter/agent";'),
  ).toEqual([]);
  expect(
    sourceViolations(agent + "/src/models/client.ts", 'import "openai";'),
  ).toEqual([]);
  expect(
    sourceViolations("apps/web/lib/grants.ts", 'import "@opencharter/core";'),
  ).toEqual([]);
});

test.each([
  {
    manifest: { dependencies: { "model-client": "npm:openai@^6.0.0" } },
    source: 'import "model-client";',
  },
  {
    manifest: {
      devDependencies: {
        "@fixture/model-client": "npm:@anthropic-ai/sdk@latest",
      },
    },
    source: 'export { Anthropic } from "@fixture/model-client";',
  },
  {
    manifest: {
      optionalDependencies: { "model-client": "npm:@anthropic-ai/sdk" },
    },
    source: 'import("model-client/resources/messages");',
  },
  {
    manifest: {
      peerDependencies: { "@fixture/model-client": "npm:openai" },
    },
    source: 'export * from "@fixture/model-client/resources/chat";',
  },
])("restricts aliased provider access ($source)", ({ manifest, source }) => {
  const dependencies = declaredDependencies(agent + "/package.json", manifest);
  const violations = sourceViolations(
    agent + "/src/run.ts",
    source,
    dependencies,
  );
  expect(violations).toEqual(["private module import"]);
  expect(
    sourceViolations(agent + "/src/models/client.ts", source, dependencies),
  ).toEqual([]);
});

test("rejects a provider alias declared at the workspace root", () => {
  const manifest = "package.json";
  const dependencies = declaredDependencies(manifest, {
    devDependencies: { "model-client": "npm:openai@^6.0.0" },
  });
  expect(manifestViolations(manifest, dependencies)).toEqual([
    "package.json: private module dependency",
  ]);
  const source = 'export * from "model-client/resources/chat";';
  for (const path of [worker + "/src/run.ts", "packages/core/src/client.ts"]) {
    expect(sourceViolations(path, source, [], dependencies)).toEqual([
      "private module import",
    ]);
  }
});

test.each([
  ["apps/web", "workspace:@opencharter/agent@*"],
  ["packages/core", "workspace:../agent"],
  ["apps/web", "workspace:../../packages/core/../agent"],
  ["apps/web", "file:../../packages/agent"],
  ["packages/core", "link:../agent/"],
  ["packages/core", "../agent"],
])("rejects a private workspace alias from %s (%s)", (directory, version) => {
  const manifest = directory + "/package.json";
  const dependencies = declaredDependencies(manifest, {
    dependencies: { "@fixture/runtime": version },
  });
  expect(manifestViolations(manifest, dependencies)).toEqual([
    manifest + ": private module dependency",
  ]);
  const path = directory + "/src/runtime.ts";
  const sources = [
    'import "@fixture/runtime";',
    'export * from "@fixture/runtime/src";',
  ];
  for (const source of sources) {
    expect(sourceViolations(path, source, dependencies)).toEqual([
      "private module import",
    ]);
  }
});

test("accepts workspace aliases to permitted package exports", () => {
  const manifest = worker + "/package.json";
  const dependencies = declaredDependencies(manifest, {
    dependencies: {
      runtime: "workspace:../../packages/agent",
      contracts: "workspace:@opencharter/core@*",
    },
  });
  expect(manifestViolations(manifest, dependencies)).toEqual([]);
  const path = worker + "/src/run.ts";
  const imports = 'import "runtime"; import "contracts";';
  expect(sourceViolations(path, imports, dependencies)).toEqual([]);
  const privateImport = 'import "runtime/src";';
  expect(sourceViolations(path, privateImport, dependencies)).toEqual([
    "private module import",
  ]);
});

test("accepts imports whose names share a prefix with a provider alias", () => {
  const dependencies = declaredDependencies(agent + "/package.json", {
    dependencies: {
      "model-client": "npm:openai",
      "@fixture/model-client": "npm:@anthropic-ai/sdk",
    },
  });
  expect(
    sourceViolations(
      agent + "/src/run.ts",
      'import "model-client-utils"; import "@fixture/model-client-utils";',
      dependencies,
    ),
  ).toEqual([]);
});

test.each([
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_OPENAI_API_KEY",
  "LLM_API_KEY",
  "NEXT_PUBLIC_LLM_API_KEY",
  "LLM_API_KEY_EXTRACTION",
  "NEXT_PUBLIC_LLM_API_KEY_EXTRACTION",
  "LLM_API_KEY_DRAFTING",
  "NEXT_PUBLIC_LLM_API_KEY_DRAFTING",
  "LLM_API_KEY_REASONING",
  "NEXT_PUBLIC_LLM_API_KEY_REASONING",
])("rejects %s in web and shared source", (name) => {
  const source = `process.env.${name}; process.env["${name}"];`;
  expect(sourceViolations("apps/web/app/panel.tsx", source)).toEqual([
    "worker credential reference",
  ]);
  expect(sourceViolations("packages/ui/src/index.ts", source)).toEqual([
    "worker credential reference",
  ]);
  expect(sourceViolations(worker + "/src/run.ts", source)).toEqual([]);
});

test("the signing package can load the worker's encryption key", () => {
  expect(
    sourceViolations(
      signing + "/src/company-keys.ts",
      "process.env.APP_ENCRYPTION_KEY;",
    ),
  ).toEqual([]);
});

test(
  "workspace source and manifests respect the agent import boundary",
  { timeout: 15_000 },
  () => {
    const rootDependencies = readDependencies("package.json");
    const violations = manifestViolations("package.json", rootDependencies);
    for (const parent of ["apps", "packages"]) {
      const entries = readdirSync(join(root, parent), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

        const directory = join(root, parent, entry.name);
        const manifest = join(directory, "package.json");
        if (!ts.sys.fileExists(manifest)) continue;

        const manifestPath = repositoryPath(manifest);
        const dependencies = readDependencies(manifestPath);
        violations.push(...manifestViolations(manifestPath, dependencies));

        const files = ts.sys.readDirectory(
          directory,
          [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"],
          ["node_modules", ".next", "dist", "build", "coverage", "e2e"],
        );
        for (const file of files) {
          if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) continue;
          const path = repositoryPath(file);
          const reasons = sourceViolations(
            path,
            readFileSync(file, "utf8"),
            dependencies,
            rootDependencies,
          );
          for (const reason of reasons) {
            violations.push(path + ": " + reason);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  },
);
