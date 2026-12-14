import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const taskNameStart = /^M\d+-T\d+/;
const ledgerUrl = new URL("../docs/tasks/STATUS.md", import.meta.url);

function visibleLedger(markdown: string) {
  let fence = "";
  let inComment = false;
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      if (fence) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
        if (close?.startsWith(fence)) fence = "";
        return "";
      }
      if (!inComment) {
        fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
        if (fence) return "";
      }

      let visible = "";
      let offset = 0;
      while (offset < line.length) {
        const marker = inComment ? "-->" : "<!--";
        const next = line.indexOf(marker, offset);
        if (next === -1) {
          if (!inComment) visible += line.slice(offset);
          break;
        }
        if (!inComment) visible += line.slice(offset, next);
        inComment = !inComment;
        offset = next + marker.length;
      }
      return visible;
    })
    .join("\n");
}

function ledgerTaskCells(markdown: string) {
  const section =
    visibleLedger(markdown)
      .split(/^## Tasks[ \t]*$/m)[1]
      ?.split(/^## /m)[0] ?? "";
  const tables = section.matchAll(
    /^ {0,3}\|[ \t]*Task[ \t]*\|[^\n]*\n {0,3}\|[ \t]*:?-+:?[ \t]*\|[^\n]*\n((?: {0,3}\|[^\n]*\n?)*)/gm,
  );
  return Array.from(tables).flatMap(([, rows]) =>
    Array.from(rows.matchAll(/^ {0,3}\|([^|\n]+)\|/gm), ([, cell]) => cell),
  );
}

function checkTaskLayout(files: ReadonlyMap<string, string>) {
  const status = files.get("STATUS.md");
  if (status === undefined) throw new Error("Missing docs/tasks/STATUS.md");
  if (!files.has("TEMPLATE.md"))
    throw new Error("Missing docs/tasks/TEMPLATE.md");

  const tasks = new Map<string, string>();
  for (const [path, markdown] of files) {
    const heading = /^#[ \t]+(.*)$/m.exec(markdown)?.[1] ?? "";
    const headingId = /^(M\d+-T\d+)(?=[ \t]|$)/.exec(heading)?.[1];
    if (!taskNameStart.test(basename(path)) && !headingId) continue;

    const match =
      /^(M\d+)\/((M\d+)-T\d{2,})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.exec(path);
    if (!match) throw new Error(`Invalid task file path: ${path}`);
    const [, folder, id, milestone] = match;
    if (folder !== milestone)
      throw new Error(`Folder milestone does not match: ${path}`);
    if (headingId !== id)
      throw new Error(`Expected heading for ${id} in ${path}`);
    const field = /^\|[ \t]*Milestone[ \t]*\|([^|\r\n]*)\|/m.exec(
      markdown,
    )?.[1];
    if (field?.trim() !== milestone)
      throw new Error(`Expected Milestone ${milestone} in ${path}`);
    if (tasks.has(id))
      throw new Error(`Duplicate task file for ${id}: ${path}`);
    tasks.set(id, path);
  }

  const linked = new Set<string>();
  for (const cell of ledgerTaskCells(status)) {
    const content = cell.trim().replace(/^[*_]+|[*_]+$/g, "");
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(content);
    const label = (link?.[1] ?? content).replace(/^[*_`]+|[*_`]+$/g, "");
    const id = /^\[?(M\d+-T\d+)\b/.exec(label)?.[1];
    if (!id) continue;
    const path = link?.[2];
    if (!path || label !== id)
      throw new Error(`Missing relative STATUS.md link for ${id}`);
    if (linked.has(id)) throw new Error(`Duplicate STATUS.md entry for ${id}`);
    const expected = tasks.get(id);
    if (!expected)
      throw new Error(`No task file for STATUS.md entry ${id}: ${path}`);
    if (
      /^(?:\/|[a-z][a-z\d+.-]*:)|[\\\s]/i.test(path) ||
      new URL(path, ledgerUrl).href !== new URL(expected, ledgerUrl).href
    )
      throw new Error(
        `STATUS.md link for ${id} is ${path}; expected ${expected}`,
      );
    linked.add(id);
  }
  for (const id of tasks.keys()) {
    if (!linked.has(id)) throw new Error(`Missing STATUS.md entry for ${id}`);
  }
}

function readTaskFiles(root: string) {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    if (
      !taskNameStart.test(entry.name) &&
      extname(entry.name).toLowerCase() !== ".md"
    )
      continue;
    const absolute = join(entry.parentPath, entry.name);
    files.set(
      relative(root, absolute).split(sep).join("/"),
      readFileSync(absolute, "utf8"),
    );
  }
  return files;
}

test("repository task files match the build ledger", () => {
  checkTaskLayout(readTaskFiles(fileURLToPath(new URL(".", ledgerUrl))));
});

const taskPath = "M10/M10-T123-example.md";
const task = "# M10-T123 Example\n\n| Milestone | M10 |";
const row = `| [M10-T123](${taskPath}) | Example | [PR](https://example.test/pr) |`;
const tableHeader = "| Task | Title | Notes |\n| --- | --- | --- |";

function fixture(path = taskPath, markdown = task, rows = row) {
  return new Map([
    [
      "STATUS.md",
      `## Tasks\n\n${tableHeader}\n${rows}\n\n## Historical notes\n\n[M10-T123](https://example.test/pr)`,
    ],
    ["TEMPLATE.md", "# M<n>-T<nn> <title>"],
    ["notes/README.md", "# Notes"],
    [path, markdown],
  ]);
}

test("accepts future milestone and task numbers alongside unrelated documentation", () => {
  checkTaskLayout(fixture());
});

test("discovers wrongly named task files before filtering by extension", () => {
  const root = mkdtempSync(join(tmpdir(), "opencharter-task-layout-"));
  try {
    writeFileSync(join(root, "STATUS.md"), "## Tasks");
    writeFileSync(join(root, "TEMPLATE.md"), "# Task template");
    writeFileSync(join(root, "M10-T124-flat.MD"), task.replace("T123", "T124"));
    expect(() => checkTaskLayout(readTaskFiles(root))).toThrow(
      "Invalid task file path: M10-T124-flat.MD",
    );
  } finally {
    rmSync(root, { recursive: true });
  }
});

test.each([`./${taskPath}`, `M10/../${taskPath}`])(
  "accepts relative path %s to the same task file",
  (path) =>
    checkTaskLayout(fixture(taskPath, task, row.replace(taskPath, path))),
);

const hiddenTables = [
  `<!--\n${tableHeader}\n${row}\n-->`,
  `\`\`\`markdown\n${tableHeader}\n${row}\n\`\`\``,
  `~~~~\n~~~\n${tableHeader}\n${row}\n~~~~~`,
];

test.each(hiddenTables)("ignores hidden task tables\n%s", (hidden) => {
  expect(() => checkTaskLayout(fixture(taskPath, task, `\n${hidden}`))).toThrow(
    "Missing STATUS.md entry for M10-T123",
  );
  checkTaskLayout(
    fixture(taskPath, task, `\n${hidden}\n\n${tableHeader}\n${row}`),
  );
});

test.each(["STATUS.md", "TEMPLATE.md"])(
  "requires %s at the shared root",
  (path) => {
    const files = fixture();
    files.set(`M10/${path}`, files.get(path) ?? "");
    files.delete(path);
    expect(() => checkTaskLayout(files)).toThrow(`Missing docs/tasks/${path}`);
  },
);

test.each([
  ["M10-T123-example.md", task, "Invalid task file path"],
  ["M9/M10-T123-example.md", task, "Folder milestone does not match"],
  [taskPath, task.replace("# M10", "# M9"), "Expected heading for M10-T123"],
  [taskPath, task.replace("| M10 |", "| M9 |"), "Expected Milestone M10"],
])("rejects inconsistent layout or metadata in %s", (path, markdown, error) => {
  expect(() => checkTaskLayout(fixture(path, markdown))).toThrow(error);
});

test("rejects a second task file with the same ID", () => {
  const files = fixture();
  files.set("M10/M10-T123-duplicate.md", task);
  expect(() => checkTaskLayout(files)).toThrow(
    "Duplicate task file for M10-T123",
  );
});

test.each([
  ["a missing entry", "", "Missing STATUS.md entry for M10-T123"],
  [
    "a duplicate entry",
    `${row}\n${row}`,
    "Duplicate STATUS.md entry for M10-T123",
  ],
  [
    "an emphasized duplicate entry",
    `${row}\n| **[M10-T123](M10/M10-T123-missing.md)** | Duplicate | |`,
    "Duplicate STATUS.md entry for M10-T123",
  ],
  [
    "a dangling entry",
    row.replace("[M10-T123]", "[M10-T124]"),
    "No task file for STATUS.md entry M10-T124",
  ],
  [
    "a wrong path",
    row.replace(taskPath, "M10/M10-T123-missing.md"),
    "STATUS.md link for M10-T123",
  ],
  [
    "an absolute path",
    row.replace(taskPath, `/docs/tasks/${taskPath}`),
    "STATUS.md link for M10-T123",
  ],
  [
    "an unlinked ID",
    "| M10-T123 | Example |",
    "Missing relative STATUS.md link for M10-T123",
  ],
])("rejects %s in the build ledger", (_name, rows, error) => {
  expect(() => checkTaskLayout(fixture(taskPath, task, rows))).toThrow(error);
});
