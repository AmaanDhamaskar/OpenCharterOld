import { spawnSync } from "node:child_process";
import {
  appendFile,
  cp,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const reference = fileURLToPath(
  new URL("../packages/equity/ocf-schema/", import.meta.url),
);
const checker = fileURLToPath(
  new URL("./check-ocf-reference.mjs", import.meta.url),
);
const updater = fileURLToPath(
  new URL("./update-ocf-reference.mjs", import.meta.url),
);
const stakeholder = "schema/objects/Stakeholder.schema.json";

function node(script: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: tmpdir(),
    encoding: "utf8",
    timeout: 10_000,
  });
}

it("verifies the pinned OCF reference offline from any working directory", () => {
  const result = node(checker);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(
    "Verified 188 OCF v1.2.1 schemas and attribution.",
  );
});

it("rejects an unpinned release before downloading anything", () => {
  const result = node(updater, "v1.2.1", "HEAD");
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(
    /^Usage: node scripts\/update-ocf-reference\.mjs v1\.2\.1 /,
  );
});

describe("OCF reference integrity", () => {
  let temporary: string;
  let copy: string;
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), "ocf-reference-test-"));
    copy = join(temporary, "reference");
    await cp(reference, copy, { recursive: true });
  });
  afterEach(async () => {
    await rm(temporary, { recursive: true, force: true });
  });

  function expectRejected(message: string) {
    const result = node(checker, copy);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  }

  it("rejects a missing schema", async () => {
    await rm(join(copy, stakeholder));
    expectRejected("Expected 188 OCF schemas, found 187");
  });

  it("rejects a byte change even when the JSON is equivalent", async () => {
    await appendFile(join(copy, stakeholder), "\n");
    expectRejected(
      "OCF schema bytes or paths do not match the pinned Git tree",
    );
  });

  it("rejects an additional schema with plausible identity and attribution", async () => {
    const schema = await readFile(join(copy, stakeholder), "utf8");
    const extra = schema.replaceAll(
      "Stakeholder.schema.json",
      "Extra.schema.json",
    );
    await writeFile(join(copy, "schema/objects/Extra.schema.json"), extra);
    expectRejected("Expected 188 OCF schemas, found 189");
  });

  it("rejects a schema path substituted with a symlink to identical bytes", async () => {
    await rm(join(copy, stakeholder));
    await symlink(join(reference, stakeholder), join(copy, stakeholder));
    expectRejected(
      "Unexpected OCF schema entry: objects/Stakeholder.schema.json",
    );
  });

  it.each([
    ["$id", "Invalid OCF schema identity"],
    ["$schema", "Invalid OCF schema identity"],
    ["$comment", "Invalid OCF schema attribution"],
  ])("requires the upstream %s", async (field, message) => {
    const path = join(copy, stakeholder);
    const schema = JSON.parse(await readFile(path, "utf8"));
    delete schema[field];
    await writeFile(path, JSON.stringify(schema));
    expectRejected(message);
  });

  it("rejects a changed upstream licence", async () => {
    await appendFile(join(copy, "LICENSE.md"), "\n");
    expectRejected("OCF licence does not match the pinned blob");
  });

  it.each(["SHA256SUMS", "NOTICE.md"])(
    "rejects an altered %s",
    async (file) => {
      await appendFile(join(copy, file), "\n");
      expectRejected(`Invalid OCF reference metadata: ${file}`);
    },
  );
});
