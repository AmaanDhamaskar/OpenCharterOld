import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

function checkTaskLayout(files: ReadonlyMap<string, string>) {
  const status = files.get("STATUS.md");
  if (status === undefined) throw new Error("Missing docs/tasks/STATUS.md");
  if (!files.has("TEMPLATE.md"))
    throw new Error("Missing docs/tasks/TEMPLATE.md");

  const tasks = new Map<string, string>();
  for (const [path, markdown] of files) {
    const heading = /^#[ \t]+(.*)$/m.exec(markdown)?.[1] ?? "";
    const headingId = /^(M\d+-T\d+)(?=[ \t]|$)/.exec(heading)?.[1];
    if (!/^M\d+-T\d+/.test(basename(path)) && !headingId) continue;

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

  const taskSection =
    status.split(/^## Tasks[ \t]*\r?$/m)[1]?.split(/^## /m)[0] ?? "";
  const linked = new Set<string>();
  for (const [, cell] of taskSection.matchAll(/^[ \t]*\|([^|\r\n]+)\|/gm)) {
    const id = /^[ \t]*(?:\[|`)?(M\d+-T\d+)\b/.exec(cell)?.[1];
    if (!id) continue;
    const path = /^[ \t]*\[M\d+-T\d+\]\(([^)]+)\)[ \t]*$/.exec(cell)?.[1];
    if (!path) throw new Error(`Missing relative STATUS.md link for ${id}`);
    if (linked.has(id)) throw new Error(`Duplicate STATUS.md entry for ${id}`);
    const expected = tasks.get(id);
    if (!expected)
      throw new Error(`No task file for STATUS.md entry ${id}: ${path}`);
    if (path !== expected)
      throw new Error(
        `STATUS.md link for ${id} is ${path}; expected ${expected}`,
      );
    linked.add(id);
  }
  for (const id of tasks.keys()) {
    if (!linked.has(id)) throw new Error(`Missing STATUS.md entry for ${id}`);
  }
}

test("repository task files match the build ledger", () => {
  const root = fileURLToPath(new URL("../docs/tasks/", import.meta.url));
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const absolute = join(entry.parentPath, entry.name);
    files.set(
      relative(root, absolute).split(sep).join("/"),
      readFileSync(absolute, "utf8"),
    );
  }
  checkTaskLayout(files);
});

const taskPath = "M10/M10-T123-example.md";
const task = "# M10-T123 Example\n\n| Milestone | M10 |";
const row = `| [M10-T123](${taskPath}) | Example | [PR](https://example.test/pr) |`;

function fixture(path = taskPath, markdown = task, rows = row) {
  return new Map([
    [
      "STATUS.md",
      `## Tasks\n\n${rows}\n\n## Historical notes\n\n[M10-T123](https://example.test/pr)`,
    ],
    ["TEMPLATE.md", "# M<n>-T<nn> <title>"],
    ["notes/README.md", "# Notes"],
    [path, markdown],
  ]);
}

test("accepts future milestone and task numbers alongside unrelated documentation", () => {
  checkTaskLayout(fixture());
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
    "a dangling entry",
    row.replace("[M10-T123]", "[M10-T124]"),
    "No task file for STATUS.md entry M10-T124",
  ],
  [
    "a wrong path",
    row.replace(taskPath, `./${taskPath}`),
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
