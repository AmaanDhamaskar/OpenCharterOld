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

const taskNameStart = /^M\d+-T\d+/i;
const ledgerUrl = new URL("../docs/tasks/STATUS.md", import.meta.url);

function withoutHiddenBlocks(markdown: string) {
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
      // Block markers can hide a heading or table. Text within a table row
      // cannot start a block here.
      if (inComment || /^ {0,3}<!--/.test(line)) {
        inComment = !line.includes("-->");
        return "";
      }
      fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
      return fence ? "" : line;
    })
    .join("\n");
}

function ledgerTaskCells(markdown: string) {
  const section =
    withoutHiddenBlocks(markdown)
      .split(/^## Tasks[ \t]*$/m)[1]
      ?.split(/^## /m)[0] ?? "";
  const tables = section.matchAll(
    /^ {0,3}\|[ \t]*Task[ \t]*\|[^\n]*\n {0,3}\|[ \t]*:?-+:?[ \t]*\|[^\n]*\n((?: {0,3}\|[^\n]*\n?)*)/gm,
  );
  return Array.from(tables).flatMap(([, rows]) =>
    Array.from(rows.matchAll(/^ {0,3}\|([^|\n]*)/gm), ([, cell]) => cell),
  );
}

function checkTaskLayout(files: ReadonlyMap<string, string>) {
  const status = files.get("STATUS.md");
  if (status === undefined) throw new Error("Missing docs/tasks/STATUS.md");
  if (!files.has("TEMPLATE.md"))
    throw new Error("Missing docs/tasks/TEMPLATE.md");

  const tasks = new Map<string, string>();
  for (const [path, markdown] of files) {
    const visible = withoutHiddenBlocks(markdown);
    const heading = /^ {0,3}#[ \t]+(.*)$/m.exec(visible);
    const headingId = /^(M\d+-T\d+)(?=[ \t]|$)/i.exec(heading?.[1] ?? "")?.[1];
    if (!taskNameStart.test(basename(path)) && !headingId) continue;

    const match =
      /^(M\d+)\/((M\d+)-T\d{2,})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.exec(path);
    if (!match) throw new Error(`Invalid task file path: ${path}`);
    const [, folder, id, milestone] = match;
    if (folder !== milestone)
      throw new Error(`Folder milestone does not match: ${path}`);
    if (!heading || headingId !== id)
      throw new Error(`Expected heading for ${id} in ${path}`);
    const introduction = visible
      .slice(heading.index + heading[0].length)
      .split(/^ {0,3}#{1,6}[ \t]+/m, 1)[0];
    const rows =
      /^ {0,3}\|[ \t]*Field[ \t]*\|[ \t]*Value[ \t]*\|[ \t]*\n {0,3}\|[ \t]*:?-+:?[ \t]*\|[ \t]*:?-+:?[ \t]*\|[ \t]*\n((?: {0,3}\|[^\n]*\n?)*)/m.exec(
        introduction,
      )?.[1] ?? "";
    const fields = [
      ...rows.matchAll(/^ {0,3}\|[ \t]*Milestone[ \t]*\|(.*)$/gm),
    ];
    if (fields.length > 1)
      throw new Error(`Expected exactly one Milestone field in ${path}`);
    const field = /^([^|]*)\|/.exec(fields[0]?.[1] ?? "")?.[1];
    if (field?.trim() !== milestone)
      throw new Error(`Expected Milestone ${milestone} in ${path}`);
    if (tasks.has(id))
      throw new Error(`Duplicate task file for ${id}: ${path}`);
    tasks.set(id, path);
  }

  const linked = new Set<string>();
  for (const cell of ledgerTaskCells(status)) {
    const taskCell = cell.trim();
    const link = /^(\*{1,2}|_{1,2})?\[([^\]]+)\]\(([^)]+)\)\1$/.exec(taskCell);
    const label = link?.[2] ?? taskCell;
    const id = /^(\*{1,2}|_{1,2}|`)?(M\d+-T\d{2,})\1$/.exec(label)?.[2];
    if (!id)
      throw new Error(
        `Expected one linked uppercase task ID in the STATUS.md Task column. Found ${JSON.stringify(taskCell)}`,
      );
    const path = link?.[3];
    if (!path) throw new Error(`Missing relative STATUS.md link for ${id}`);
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
const taskHeading = "# M10-T123 Example";
const metadata = "| Field | Value |\n| --- | --- |\n| Milestone | M10 |";
const task = `${taskHeading}\n\n${metadata}`;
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

test.each([
  ["M10-T124-flat.MD", "# M10-T124 Example"],
  ["m10-t124-flat.md", "# m10-t124 Example"],
])("discovers a flat task named %s", (filename, heading) => {
  const root = mkdtempSync(join(tmpdir(), "opencharter-task-layout-"));
  try {
    writeFileSync(join(root, "STATUS.md"), "## Tasks");
    writeFileSync(join(root, "TEMPLATE.md"), "# Task template");
    writeFileSync(join(root, filename), [heading, "", metadata].join("\n"));
    expect(() => checkTaskLayout(readTaskFiles(root))).toThrow(
      `Invalid task file path: ${filename}`,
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

test.each([
  `*[M10-T123](${taskPath})*`,
  `**[M10-T123](${taskPath})**`,
  `_[M10-T123](${taskPath})_`,
  `__[M10-T123](${taskPath})__`,
  `[*M10-T123*](${taskPath})`,
  `[**M10-T123**](${taskPath})`,
  `[_M10-T123_](${taskPath})`,
  `[__M10-T123__](${taskPath})`,
  `**[\`M10-T123\`](${taskPath})**`,
])("accepts a task link with paired formatting in %s", (cell) => {
  checkTaskLayout(fixture(taskPath, task, `| ${cell} | Example | |`));
});

test.each([
  `[M10-T123_](${taskPath})`,
  `[*M10-T123](${taskPath})`,
  `[*M10-T123_](${taskPath})`,
  `[**M10-T123*](${taskPath})`,
  `[\`M10-T123](${taskPath})`,
  `*[M10-T123](${taskPath})`,
  `[M10-T123](${taskPath})_`,
  `_[M10-T123](${taskPath})*`,
  `**[M10-T123](${taskPath})*`,
])("rejects a task link with stray punctuation in %s", (cell) => {
  const rows = `| ${cell} | Example | |`;
  expect(() => checkTaskLayout(fixture(taskPath, task, rows))).toThrow(
    `Expected one linked uppercase task ID in the STATUS.md Task column. Found ${JSON.stringify(cell)}`,
  );
});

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

test.each(["`<!--`", "`` `<!--` ``", "\\<!--"])(
  "keeps a later ledger row visible after %s in a Notes cell",
  (marker) => {
    const nextPath = taskPath.replace("T123", "T124");
    const firstRow = row.replace("[PR](https://example.test/pr)", marker);
    const nextRow = row.replaceAll("T123", "T124");
    const files = fixture(taskPath, task, `${firstRow}\n${nextRow}`);
    files.set(nextPath, task.replace("T123", "T124"));
    checkTaskLayout(files);
  },
);

test("rejects a task ID in a commented-out heading", () => {
  const markdown = `<!--\n${taskHeading}\n-->\n# Example\n\n${metadata}`;
  expect(() => checkTaskLayout(fixture(taskPath, markdown))).toThrow(
    "Expected heading for M10-T123",
  );
});

test.each([
  ["a commented-out table", `<!--\n${metadata}\n-->`],
  ["a fenced example", `## Notes\n\n\`\`\`markdown\n${metadata}\n\`\`\``],
  ["a different table", metadata.replace("| Field |", "| Item |")],
  ["a table in Notes", `## Notes\n\n${metadata}`],
])("rejects a Milestone field in %s", (_name, body) => {
  const markdown = `${taskHeading}\n\n${body}`;
  expect(() => checkTaskLayout(fixture(taskPath, markdown))).toThrow(
    "Expected Milestone M10",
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
  [
    taskPath,
    task.replace("# M10-T123", "# m10-t123"),
    "Expected heading for M10-T123",
  ],
  [
    "notes/example.md",
    task.replace("# M10-T123", "# m10-t123"),
    "Invalid task file path",
  ],
  [taskPath, task.replace("| M10 |", "| M9 |"), "Expected Milestone M10"],
])("rejects inconsistent layout or metadata in %s", (path, markdown, error) => {
  expect(() => checkTaskLayout(fixture(path, markdown))).toThrow(error);
});

test.each(["M9", "M10"])(
  "rejects a second Milestone field with value %s",
  (value) => {
    const markdown = `${task}\n| Milestone | ${value} |`;
    expect(() => checkTaskLayout(fixture(taskPath, markdown))).toThrow(
      `Expected exactly one Milestone field in ${taskPath}`,
    );
  },
);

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

test.each([
  ["a lowercase duplicate", `[m10-t123](${taskPath})`],
  ["a lowercase dangling ID", "[m10-t124](M10/M10-T124-missing.md)"],
  ["an unrelated label", `[Example](${taskPath})`],
  ["an empty cell", ""],
])("rejects %s alongside a valid ledger row", (_name, cell) => {
  const rows = `${row}\n|${cell}| Example | |`;
  expect(() => checkTaskLayout(fixture(taskPath, task, rows))).toThrow(
    `Expected one linked uppercase task ID in the STATUS.md Task column. Found ${JSON.stringify(cell)}`,
  );
});
