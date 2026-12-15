/* global AbortSignal, fetch */
import { Buffer } from "node:buffer";
import console from "node:console";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import {
  describeReference,
  gitHash,
  isSchemaPath,
  release,
} from "./check-ocf-reference.mjs";

const api = `https://api.github.com/repos/${release.repository}`;
const raw = `https://raw.githubusercontent.com/${release.repository}/${release.commit}`;
const maxResponseBytes = 1024 * 1024;

async function download(url, limit) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 200 || !response.body) {
    throw new Error(`Unexpected HTTP status ${response.status} from ${url}`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error(`Oversized response from ${url}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function apiJson(endpoint) {
  return JSON.parse(
    (await download(`${api}/${endpoint}`, maxResponseBytes)).toString("utf8"),
  );
}

async function listFiles() {
  const tag = await apiJson(`git/ref/tags/${release.tag}`);
  if (
    tag.ref !== `refs/tags/${release.tag}` ||
    tag.object?.type !== "commit" ||
    tag.object.sha !== release.commit
  ) {
    throw new Error("Official OCF tag does not match the pinned release");
  }
  const commit = await apiJson(`git/commits/${release.commit}`);
  if (commit.sha !== release.commit || commit.tree?.sha !== release.rootTree) {
    throw new Error("Official OCF commit does not match the pinned tree");
  }
  const root = await apiJson(`git/trees/${release.rootTree}`);
  const license = root.tree.find((entry) => entry.path === "LICENSE.md");
  const schemas = root.tree.find((entry) => entry.path === "schema");
  if (
    root.truncated !== false ||
    root.sha !== release.rootTree ||
    license?.sha !== release.licenseBlob ||
    schemas?.type !== "tree" ||
    schemas.sha !== release.schemaTree
  ) {
    throw new Error(
      "Official OCF root tree does not match the pinned reference",
    );
  }
  const listing = await apiJson(`git/trees/${release.schemaTree}?recursive=1`);
  if (listing.truncated !== false || listing.sha !== release.schemaTree) {
    throw new Error("Official OCF schema listing is incomplete or unexpected");
  }
  const files = listing.tree.filter((entry) => entry.type !== "tree");
  if (
    files.length !== release.schemaCount ||
    new Set(files.map((entry) => entry.path)).size !== files.length ||
    files.some((entry) => !isSchemaPath(entry.path))
  ) {
    throw new Error(
      "Official OCF schema paths do not match the expected inventory",
    );
  }
  return [
    license,
    ...files.map((entry) => ({ ...entry, path: `schema/${entry.path}` })),
  ];
}

async function getFile(entry) {
  if (
    entry.type !== "blob" ||
    entry.mode !== "100644" ||
    !/^[a-f0-9]{40}$/.test(entry.sha) ||
    !Number.isInteger(entry.size) ||
    entry.size < 1 ||
    entry.size > maxResponseBytes
  ) {
    throw new Error(`Unexpected upstream file: ${entry.path}`);
  }
  const bytes = await download(`${raw}/${entry.path}`, entry.size);
  if (bytes.length !== entry.size || gitHash("blob", bytes) !== entry.sha) {
    throw new Error(`Unexpected bytes for upstream file: ${entry.path}`);
  }
  return bytes;
}

async function stageRelease(args) {
  if (
    args.length !== 2 ||
    args[0] !== release.tag ||
    args[1] !== release.commit
  ) {
    throw new Error(
      `Usage: node scripts/update-ocf-reference.mjs ${release.tag} ${release.commit}`,
    );
  }
  const files = await listFiles();
  const stage = await mkdtemp(join(tmpdir(), "opencharter-ocf-"));
  try {
    for (let start = 0; start < files.length; start += 8) {
      const batch = files.slice(start, start + 8);
      const contents = await Promise.all(batch.map(getFile));
      for (const [index, file] of batch.entries()) {
        const target = join(stage, file.path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, contents[index], { flag: "wx" });
      }
    }
    for (const [file, contents] of Object.entries(
      await describeReference(stage),
    )) {
      await writeFile(join(stage, file), contents, { flag: "wx" });
    }
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  return stage;
}

try {
  console.log(await stageRelease(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
