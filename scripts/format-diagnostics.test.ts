import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../.github/ci/format-diagnostics.mjs", import.meta.url),
);
const fixtureText = "PRIVATE_FIXTURE_TEXT";
const spaceHint = "Check indentation, trailing whitespace, or line endings.";
const layoutHint = "Check spacing, punctuation, or line wrapping.";
let root: string;

function track(...paths: string[]) {
  execFileSync("git", ["add", "--force", "--", ...paths], {
    cwd: root,
    stdio: "ignore",
  });
}

function write(path: string, source: string) {
  writeFileSync(join(root, path), source);
}

function formatDiagnostics() {
  const result = spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
    timeout: 15000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout;
}

describe("format diagnostics", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "opencharter-format-diagnostics-"));
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    write(".gitignore", "git-ignored.ts\n");
    write(".prettierignore", "prettier-ignored.ts\n");
    write(".prettierrc.json", '{"printWidth": 45}\n');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("reports wrapping and indentation at the changed source lines", () => {
    const wrapping = `const values = ["${fixtureText}", "second", "third"];\n`;
    const indented = `function example() {\nreturn "${fixtureText}";\n}\n`;
    write("wrapping.ts", wrapping);
    write("indentation.ts", indented);
    write("unchanged.ts", `const value = "${fixtureText}";\n`);
    track("wrapping.ts", "indentation.ts", "unchanged.ts");
    expect(formatDiagnostics()).toBe(
      "indentation.ts:2 Check indentation, trailing whitespace, or line endings.\n" +
        "wrapping.ts:1 Check spacing, punctuation, or line wrapping.\n",
    );
    expect(readFileSync(join(root, "wrapping.ts"), "utf8")).toBe(wrapping);
    expect(readFileSync(join(root, "indentation.ts"), "utf8")).toBe(indented);
  });

  it("reports distinct input locations after multiple line wraps", () => {
    const source = [
      `const first = ["${fixtureText}", "second", "third"];`,
      "const firstAnchor = 1;",
      "const whitespace = 2;  ",
      `const second = ["${fixtureText}", "fourth", "fifth"];`,
      "const secondAnchor = 3;",
      "",
    ].join("\n");
    write("multiple.ts", source);
    track("multiple.ts");

    expect(formatDiagnostics()).toBe(
      `multiple.ts:1 ${layoutHint}\n` +
        `multiple.ts:3 ${spaceHint}\n` +
        `multiple.ts:4 ${layoutHint}\n`,
    );
    expect(readFileSync(join(root, "multiple.ts"), "utf8")).toBe(source);
  });

  it("stops after a long wrap when anchors recur beyond the lookahead", () => {
    const repeated = [`"${fixtureText}"`, '"another repeated value"'];
    const padding = Array.from({ length: 17 }, (_, index) => `"item-${index}"`);
    const source = [
      `const long = [${[...repeated, ...padding].join(", ")}];`,
      "const alreadyFormatted = [",
      ...repeated.map((value) => `  ${value},`),
      "];",
      "",
    ].join("\n");
    write("repeated.ts", source);
    track("repeated.ts");

    expect(formatDiagnostics()).toBe(`repeated.ts:1 ${layoutHint}\n`);
  });

  it("scans ignored priority paths without spending formatter candidates", () => {
    const ignoredDirectory = "packages/equity/ocf-schema/schema";
    write(".prettierignore", `data/investors/\n/${ignoredDirectory}/\n`);
    const directories = [
      "apps/example",
      "data/investors",
      "docs/history",
      ignoredDirectory,
      "packages/signing/src",
      "scripts",
    ];
    for (const path of directories) {
      mkdirSync(join(root, path), { recursive: true });
    }
    const json = `{"value":"${fixtureText}"}\n`;
    // With 3,997 ignored paths and three other active paths, the scan is full.
    for (let index = 0; index < 3997; index += 1) {
      write(`${ignoredDirectory}/${index}.json`, json);
    }
    write("data/investors/ignored.json", json);
    write("docs/history/fix.json", json);
    const paths = [
      "apps/example/main.ts",
      "packages/signing/src/fixture.ts",
      "scripts/fixture.ts",
    ];
    for (const path of [...paths, "scripts/zz-outside-scan.ts"]) {
      write(path, `const value="${fixtureText}";\n`);
    }
    track("apps", "data", "docs", "packages", "scripts");

    expect(formatDiagnostics()).toBe(
      paths.map((path) => `${path}:1 ${layoutHint}\n`).join(""),
    );
  });

  it("caps formatter candidates independently of the path scan", () => {
    mkdirSync(join(root, "apps/example"), { recursive: true });
    mkdirSync(join(root, "packages/signing/src"), { recursive: true });
    mkdirSync(join(root, "scripts"));
    for (let index = 0; index < 1999; index += 1) {
      write(`apps/example/${index}.ts`, "");
    }
    const path = "packages/signing/src/fixture.ts";
    const source = `const value="${fixtureText}";\n`;
    write(path, source);
    write("scripts/outside-candidate-limit.ts", source);
    track("apps", "packages", "scripts");

    expect(formatDiagnostics()).toBe(`${path}:1 ${layoutHint}\n`);
  });

  it("applies plugin-free overrides to matching files", () => {
    write(
      ".prettierrc.json",
      JSON.stringify({
        plugins: [],
        overrides: [
          { files: "override.ts", options: { tabWidth: 4, plugins: [] } },
        ],
      }),
    );
    const source = "function example() {\n  return 1;\n}\n";
    write("default.ts", source);
    write("override.ts", source);
    track("default.ts", "override.ts");

    expect(formatDiagnostics()).toBe(
      "override.ts:2 Check indentation, trailing whitespace, or line endings.\n",
    );
  });

  it.each(["symlink", "oversized file"])(
    "ignores a nested EditorConfig %s and keeps the default indentation",
    (kind) => {
      write(".editorconfig", "root = true\n");
      mkdirSync(join(root, "nested"));
      const config = "nested/.editorconfig";
      const settings = "[*.ts]\nindent_style = space\nindent_size = 4\n";
      if (kind === "symlink") {
        write("synthetic-editorconfig", settings);
        symlinkSync("../synthetic-editorconfig", join(root, config));
      } else {
        write(config, settings + "# synthetic padding\n".repeat(16 * 1024));
      }
      write("nested/default.ts", "function example() {\n  return 1;\n}\n");
      write("nested/wide.ts", "function example() {\n    return 1;\n}\n");
      track(config, "nested/default.ts", "nested/wide.ts");

      expect(formatDiagnostics()).toBe(
        "nested/wide.ts:2 Check indentation, trailing whitespace, or line endings.\n",
      );
    },
  );

  it.each([
    ["an external config reference", '"./external-config.json"'],
    ["malformed JSON", '{"printWidth":'],
    ["a null config", "null"],
    ["an array config", "[]"],
    ["root plugins", '{"plugins":["./formatter-plugin.json"]}'],
    ["an invalid plugins value", '{"plugins":"./formatter-plugin.json"}'],
    [
      "override plugins for an unmatched file",
      '{"overrides":[{"files":"untracked.ts","options":{"plugins":["./formatter-plugin.json"]}}]}',
    ],
    ["invalid overrides", '{"overrides":{}}'],
  ])("rejects %s with a fixed message", (_name, config) => {
    write(".prettierrc.json", config);
    write("example.ts", "const value=1;\n");
    track("example.ts");

    expect(formatDiagnostics()).toBe("Formatting diagnostics unavailable.\n");
  });

  it("omits unsafe, untracked, ignored, oversized, linked and malformed sources", () => {
    const unformatted = `const value="${fixtureText}";\n`;
    const ignoredPaths = [
      "git-ignored.ts",
      "prettier-ignored.ts",
      "unsupported.txt",
      "unsafe\n::error::filename.ts",
      "filename\x1b.ts",
    ];
    for (const path of [...ignoredPaths, "untracked.ts"]) {
      write(path, unformatted);
    }
    write("malformed.ts", `const  = "${fixtureText}";\n`);
    write("large.ts", unformatted.repeat(8192));
    symlinkSync("untracked.ts", join(root, "tracked-link.ts"));
    write("replacement.ts", unformatted);
    mkdirSync(join(root, "tracked"));
    write("tracked/nested.ts", unformatted);
    track(
      ...ignoredPaths,
      "malformed.ts",
      "large.ts",
      "tracked-link.ts",
      "replacement.ts",
      "tracked/nested.ts",
    );
    rmSync(join(root, "replacement.ts"));
    symlinkSync("untracked.ts", join(root, "replacement.ts"));
    rmSync(join(root, "tracked"), { recursive: true });
    mkdirSync(join(root, "untracked-directory"));
    write("untracked-directory/nested.ts", unformatted);
    symlinkSync("untracked-directory", join(root, "tracked"), "dir");

    expect(formatDiagnostics()).toBe(
      "No formatting locations found within diagnostic limits.\n",
    );
  });

  it("caps reported locations per file and across the report", () => {
    const paths = Array.from({ length: 8 }, (_, index) => `case-${index}.ts`);
    const source = [1, 2, 3, 4]
      .map((number) => `const value${number} = "${fixtureText}";  \n`)
      .join("");
    for (const path of paths) write(path, source);
    track(...paths);

    const lines = formatDiagnostics().trimEnd().split("\n");
    expect(lines).toHaveLength(20);
    const expected = paths.slice(0, 7).flatMap((path, index) => {
      const lineNumbers = index === 6 ? [1, 2] : [1, 2, 3];
      return lineNumbers.map((line) => `${path}:${line} ${spaceHint}`);
    });
    expect(lines).toEqual(expected);
  });

  it("runs only after lint fails and keeps the original failing step", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/verify.yml", import.meta.url),
      "utf8",
    );
    const lintStep = "      - run: pnpm lint\n        id: lint\n";
    const failureCondition =
      "$" + "{{ failure() && steps.lint.conclusion == 'failure' }}";
    expect(workflow).toContain(
      lintStep +
        "      - name: Locate formatting failures\n" +
        `        if: ${failureCondition}\n` +
        "        timeout-minutes: 1\n" +
        "        run: node .github/ci/format-diagnostics.mjs 2>/dev/null\n" +
        "      - run: pnpm typecheck\n",
    );
  });
});
