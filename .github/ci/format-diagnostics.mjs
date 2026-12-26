import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { TextDecoder } from "node:util";

const configPath = ".prettierrc.json";
const ignorePaths = [".gitignore", ".prettierignore"];
const maxScannedPaths = 4000;
const maxCandidateFiles = 2000;
const maxFileBytes = 256 * 1024;
const maxTotalBytes = 16 * 1024 * 1024;
const maxReports = 20;
const maxReportsPerFile = 3;
const maxResyncLines = 16;
const activeSourceRoot = /^(?:apps|packages|scripts)\//;
const documentationExtension = /\.mdx?$/;
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx|json|css|scss|html|mdx?|ya?ml)$/;
const pathSegment = /^[A-Za-z0-9_()[\]@][A-Za-z0-9_.()[\]@-]*$/;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function trackedSources() {
  const entries = execFileSync(
    "git",
    ["-c", "core.fsmonitor=false", "ls-files", "--stage", "-z"],
    {
      encoding: "utf8",
      maxBuffer: 512 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5000,
    },
  );
  const active = [];
  const other = [];
  for (const entry of entries.split("\0")) {
    const match = /^100(?:644|755) [a-f0-9]+ 0\t([\s\S]+)$/.exec(entry);
    const path = match?.[1];
    if (
      !path ||
      path.length > 200 ||
      !sourceExtension.test(path) ||
      !path.split("/").every((segment) => pathSegment.test(segment))
    ) {
      continue;
    }
    if (activeSourceRoot.test(path) && !documentationExtension.test(path)) {
      active.push(path);
    } else {
      other.push(path);
    }
  }
  return active.concat(other);
}

function regularFile(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (
    entry?.isFile() &&
    entry.nlink === 1 &&
    entry.size <= maxFileBytes &&
    realpathSync(path) === resolve(path)
  ) {
    return entry;
  }
}

function readSource(path, size) {
  const file = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const bytes = Buffer.alloc(size + 1);
    if (readSync(file, bytes) === size) return decoder.decode(bytes.subarray(0, size));
  } finally {
    closeSync(file);
  }
}

function isPluginFree(options) {
  return (
    options !== null &&
    typeof options === "object" &&
    !Array.isArray(options) &&
    (options.plugins === undefined ||
      (Array.isArray(options.plugins) && options.plugins.length === 0))
  );
}

function validateRootConfig(size) {
  // Prettier accepts external config references and plugins as config values.
  const config = JSON.parse(readSource(configPath, size) ?? "");
  if (!isPluginFree(config)) throw new Error();
  if (
    config.overrides !== undefined &&
    (!Array.isArray(config.overrides) ||
      !config.overrides.every((override) => isPluginFree(override?.options)))
  ) {
    throw new Error();
  }
}

function splitLines(source) {
  // Keep newline characters so a missing final newline points to the last input line.
  const lines = source.split(/(?<=\n)/);
  const seen = new Set();
  const repeated = new Set();
  for (const line of lines) {
    if (seen.has(line)) repeated.add(line);
    else seen.add(line);
  }
  return { lines, repeated };
}

function findMatchingLines(original, formatted, originalIndex, formattedIndex) {
  // A wrapped copy of an anchor can hide its duplicate beyond the lookahead.
  const originalWindow = original.lines.slice(
    originalIndex,
    originalIndex + maxResyncLines + 1,
  );
  const formattedWindow = formatted.lines.slice(
    formattedIndex,
    formattedIndex + maxResyncLines + 1,
  );
  for (let skipped = 1; skipped <= maxResyncLines; skipped += 1) {
    for (let originalOffset = 0; originalOffset <= skipped; originalOffset += 1) {
      const formattedOffset = skipped - originalOffset;
      const line = originalWindow[originalOffset];
      const followingLine = originalWindow[originalOffset + 1]?.trim();
      if (
        line === formattedWindow[formattedOffset] &&
        line?.trim() &&
        !original.repeated.has(line) &&
        !formatted.repeated.has(line) &&
        followingLine &&
        followingLine === formattedWindow[formattedOffset + 1]?.trim()
      ) {
        return [originalIndex + originalOffset, formattedIndex + formattedOffset];
      }
    }
  }
}

function reportDifferences(path, source, formattedSource, limit) {
  const original = splitLines(source);
  const formatted = splitLines(formattedSource);
  let originalIndex = 0;
  let formattedIndex = 0;
  let lastReportedIndex = -1;
  let reports = 0;
  while (
    reports < limit &&
    (originalIndex < original.lines.length || formattedIndex < formatted.lines.length)
  ) {
    const originalLine = original.lines[originalIndex];
    const formattedLine = formatted.lines[formattedIndex];
    if (originalLine === formattedLine) {
      originalIndex += 1;
      formattedIndex += 1;
      continue;
    }

    const whitespace = originalLine?.trim() === formattedLine?.trim();
    const inputIndex = Math.min(originalIndex, original.lines.length - 1);
    if (inputIndex !== lastReportedIndex) {
      const guidance = whitespace
        ? "Check indentation, trailing whitespace, or line endings."
        : "Check spacing, punctuation, or line wrapping.";
      process.stdout.write(`${path}:${inputIndex + 1} ${guidance}\n`);
      lastReportedIndex = inputIndex;
      reports += 1;
      if (reports === limit) break;
    }
    if (whitespace) {
      originalIndex += 1;
      formattedIndex += 1;
      continue;
    }

    const match = findMatchingLines(
      original,
      formatted,
      originalIndex,
      formattedIndex,
    );
    if (!match) break;
    [originalIndex, formattedIndex] = match;
  }
  return reports;
}

async function diagnose() {
  const configEntry = regularFile(configPath);
  if (!configEntry || !ignorePaths.every(regularFile)) {
    throw new Error();
  }
  validateRootConfig(configEntry.size);

  const paths = trackedSources();
  const prettier = await import("prettier");
  let candidateFiles = 0;
  let totalBytes = 0;
  let reports = 0;
  for (const path of paths.slice(0, maxScannedPaths)) {
    if (
      candidateFiles === maxCandidateFiles ||
      reports === maxReports ||
      totalBytes >= maxTotalBytes
    ) {
      break;
    }
    try {
      const entry = regularFile(path);
      if (!entry || entry.size > maxTotalBytes - totalBytes) continue;
      const fileInfo = await prettier.getFileInfo(path, {
        ignorePath: ignorePaths,
        resolveConfig: false,
      });
      if (fileInfo.ignored || !fileInfo.inferredParser) continue;
      candidateFiles += 1;
      totalBytes += entry.size;
      const source = readSource(path, entry.size);
      if (source === undefined) continue;

      const config = await prettier.resolveConfig(path, {
        config: configPath,
        // EditorConfig discovery can read files outside the diagnostic limits.
        editorconfig: false,
      });
      if (config?.plugins?.length) continue;
      const formatted = await prettier.format(source, { ...config, filepath: path });
      if (formatted === source) continue;

      reports += reportDifferences(
        path,
        source,
        formatted,
        Math.min(maxReportsPerFile, maxReports - reports),
      );
    } catch {
      // Parser and filesystem errors can contain file contents or paths.
    }
  }
  if (reports === 0) {
    process.stdout.write("No formatting locations found within diagnostic limits.\n");
  }
}

try {
  await diagnose();
} catch {
  process.stdout.write("Formatting diagnostics unavailable.\n");
}
