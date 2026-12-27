// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPdfjsInputs } from "./pdfjs-inputs.ts";

const require = createRequire(import.meta.url);
const installed = dirname(require.resolve("pdfjs-dist/package.json"));

describe("sealed PDF.js development inputs", () => {
  let fixture: string | undefined;

  function copyInputs(): string {
    fixture = mkdtempSync(join(tmpdir(), "opencharter-pdfjs-inputs-"));
    for (const path of [
      "LICENSE",
      "package.json",
      "build",
      "cmaps",
      "iccs",
      "standard_fonts",
      "wasm",
    ]) {
      cpSync(join(installed, path), join(fixture, path), { recursive: true });
    }
    return fixture;
  }

  afterEach(() => {
    if (fixture) {
      rmSync(fixture, { force: true, recursive: true });
      fixture = undefined;
    }
  });

  it("accepts the frozen distribution without evaluating its modules", () => {
    expect(() => checkPdfjsInputs(installed)).not.toThrow();
  });

  it("rejects a version mismatch", () => {
    const root = copyInputs();
    const manifest = join(root, "package.json");
    const changed = readFileSync(manifest, "utf8").replace("6.5.438", "6.5.439");
    writeFileSync(manifest, changed);
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Unexpected PDF.js package version",
    );
  });

  it("rejects a changed display adapter", () => {
    const root = copyInputs();
    const display = join(root, "build/pdf.mjs");
    appendFileSync(display, "\n");
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Changed PDF.js input: build/pdf.mjs",
    );
  });

  it("rejects a missing renderer worker", () => {
    const root = copyInputs();
    rmSync(join(root, "build/pdf.renderer.mjs"));
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Invalid PDF.js input: build/pdf.renderer.mjs",
    );
  });

  it("rejects mixed parser and renderer modules", () => {
    const root = copyInputs();
    const parser = join(root, "build/pdf.worker.mjs");
    cpSync(parser, join(root, "build/pdf.renderer.mjs"));
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Changed PDF.js input: build/pdf.renderer.mjs",
    );
  });

  it("rejects changed data and missing or unexpected assets", () => {
    const root = copyInputs();
    const notice = join(root, "cmaps/LICENSE");
    const noticeBytes = readFileSync(notice);
    writeFileSync(notice, Buffer.from("substitute"));
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Changed PDF.js asset group: cmaps",
    );
    rmSync(notice);
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Changed PDF.js asset group: cmaps",
    );
    writeFileSync(notice, noticeBytes);
    writeFileSync(join(root, "cmaps/unreviewed.bcmap"), "extra input");
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Changed PDF.js asset group: cmaps",
    );
  });

  it("rejects a symlink even when its target has the exact bytes", () => {
    const root = copyInputs();
    const relativePath = "build/pdf.worker.mjs";
    const worker = join(root, relativePath);
    rmSync(worker);
    symlinkSync(join(installed, relativePath), worker);
    expect(() => checkPdfjsInputs(root)).toThrow(
      "Invalid PDF.js input: build/pdf.worker.mjs",
    );
  });
});
