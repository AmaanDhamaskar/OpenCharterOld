import { Buffer } from "node:buffer";
import console from "node:console";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL, URL } from "node:url";

export const release = {
  repository: "Open-Cap-Table-Coalition/Open-Cap-Format-OCF",
  tag: "v1.2.1",
  commit: "44e46814da79e48708961b9fa1a019d68038a95b",
  rootTree: "ac5813b5d1d800cad0869a624c6cf3deb47cad60",
  schemaTree: "6be307d0cd8bebff9ab4cf178fa183832d92eb97",
  licenseBlob: "b494486efe6d6ccbc33cb7fba1f023e442b96183",
  schemaCount: 188,
  copyrightYear: 2026,
};

const attributes = "/schema/** -text\n/LICENSE.md -text\n";
const source = `https://github.com/${release.repository}`;
const coalition = "https://opencaptablecoalition.com";
const idBase = `https://schema.opencaptablecoalition.com/v/${release.tag.slice(1)}/`;
const draft = "http://json-schema.org/draft-07/schema";
const directoryName = /^[A-Za-z0-9_-]+$/;
const schemaName = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.schema\.json$/;

export function isSchemaPath(path) {
  if (typeof path !== "string") return false;
  const parts = path.split("/");
  return (
    schemaName.test(parts.pop()) &&
    parts.every((part) => directoryName.test(part))
  );
}

export function gitHash(type, bytes) {
  return createHash("sha1")
    .update(`${type} ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readSchema(path, bytes) {
  const schema = JSON.parse(bytes.toString("utf8"));
  if (schema?.$schema !== draft || schema.$id !== `${idBase}${path}`) {
    throw new Error(`Invalid OCF schema identity: ${path}`);
  }
  const upstream = `${source}/tree/${release.tag}/schema/${path}`;
  const attribution = `Copyright © ${release.copyrightYear} Open Cap Table Coalition (${coalition}) / Original File: ${upstream}`;
  if (
    schema.$comment !== attribution ||
    typeof schema.title !== "string" ||
    !schema.title.trim()
  ) {
    throw new Error(`Invalid OCF schema attribution: ${path}`);
  }
  return { path: `schema/${path}`, title: schema.title, sha256: sha256(bytes) };
}

async function scanTree(directory, prefix, files) {
  const entries = await readdir(directory, { withFileTypes: true });
  // Git sorts directory names as if they ended in a slash.
  const key = (entry) => entry.name + (entry.isDirectory() ? "/" : "");
  entries.sort((a, b) =>
    Buffer.compare(Buffer.from(key(a)), Buffer.from(key(b))),
  );
  const tree = [];
  for (const entry of entries) {
    const path = prefix + entry.name;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory() && directoryName.test(entry.name)) {
      const sha = await scanTree(absolute, `${path}/`, files);
      tree.push(Buffer.from(`40000 ${entry.name}\0`), Buffer.from(sha, "hex"));
    } else if (entry.isFile() && isSchemaPath(path)) {
      const bytes = await readFile(absolute);
      files.push(readSchema(path, bytes));
      tree.push(
        Buffer.from(`100644 ${entry.name}\0`),
        Buffer.from(gitHash("blob", bytes), "hex"),
      );
    } else {
      throw new Error(`Unexpected OCF schema entry: ${path}`);
    }
  }
  return gitHash("tree", Buffer.concat(tree));
}

function fullNotice(files) {
  const url = (path) => `${source}/blob/${release.commit}/${path}`;
  return [
    "# Open Cap Format third-party notice",
    "",
    `These are unmodified third-party Open Cap Format ${release.tag} specification files from commit`,
    `\`${release.commit}\`. They are distributed under the [Schema and Documentation License](LICENSE.md).`,
    "",
    `Copyright © 2024 [Open Cap Table Coalition](${coalition}).`,
    `Copyright © 2024 Open Cap Table Coalition. This software or document includes material copied from or derived from [Schema and Documentation License](${url("LICENSE.md")}).`,
    "",
    ...files.flatMap(({ path, title }) => [
      `Copyright © ${release.copyrightYear} Open Cap Table Coalition. This software or document includes material copied from or derived from [${title}](${url(path)}).`,
      "",
    ]),
  ].join("\n");
}

export async function describeReference(root) {
  const schemas = join(root, "schema");
  const licenseFile = join(root, "LICENSE.md");
  if (
    !(await lstat(schemas)).isDirectory() ||
    !(await lstat(licenseFile)).isFile()
  ) {
    throw new Error("Expected a regular schema directory and licence file");
  }
  const license = await readFile(licenseFile);
  if (gitHash("blob", license) !== release.licenseBlob) {
    throw new Error("OCF licence does not match the pinned blob");
  }
  const files = [];
  const tree = await scanTree(schemas, "", files);
  if (files.length !== release.schemaCount) {
    throw new Error(
      `Expected ${release.schemaCount} OCF schemas, found ${files.length}`,
    );
  }
  if (tree !== release.schemaTree) {
    throw new Error(
      "OCF schema bytes or paths do not match the pinned Git tree",
    );
  }
  return {
    SHA256SUMS: [
      `${sha256(license)}  LICENSE.md`,
      ...files.map(({ path, sha256 }) => `${sha256}  ${path}`),
      "",
    ].join("\n"),
    "NOTICE.md": fullNotice(files),
    ".gitattributes": attributes,
  };
}

async function checkReference(root) {
  if (!(await lstat(root)).isDirectory())
    throw new Error("Expected an OCF reference directory");
  const expected = await describeReference(root);
  const names = ["LICENSE.md", "schema", ...Object.keys(expected)].sort();
  if ((await readdir(root)).sort().join("\0") !== names.join("\0")) {
    throw new Error(
      "Unexpected or missing files in the OCF reference directory",
    );
  }
  for (const [file, text] of Object.entries(expected)) {
    const path = join(root, file);
    if (
      !(await lstat(path)).isFile() ||
      !(await readFile(path)).equals(Buffer.from(text))
    ) {
      throw new Error(`Invalid OCF reference metadata: ${file}`);
    }
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv.length > 3)
      throw new Error(
        "Usage: node scripts/check-ocf-reference.mjs [directory]",
      );
    const root =
      process.argv[2] ??
      fileURLToPath(new URL("../packages/equity/ocf-schema/", import.meta.url));
    await checkReference(root);
    console.log(
      `Verified ${release.schemaCount} OCF ${release.tag} schemas and attribution.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
