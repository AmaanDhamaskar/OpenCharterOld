// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const version = "6.5.438";
const maxInputBytes = 8 * 1024 * 1024;

// Hashes of the unmodified files in the published npm archive.
const files = {
  "build/pdf.mjs":
    "cbabeebf4df66f3fe736f2fa2792d332e019a878b0aa88d5e2be17d439079de4",
  "build/pdf.worker.mjs":
    "43710009ea26bfbcb615524946e46e3aaf8ad927514f5e465e8ff6d18044ffe9",
  "build/pdf.renderer.mjs":
    "e16505dc5b955910b2ef80e97f6a7ea00f45764ba414d5f8082573d895d1d17c",
  "package.json":
    "bf96384ed16c41f33b30f8d7461c3da61c971c17438b6f81e95a225af794db45",
  LICENSE: "0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594",
};

const assetGroups = {
  cmaps: {
    count: 169,
    sha256: "604c03d6eefa9b37b5d9ad26b8b768d48675b94e81c855248585266f488f7a2e",
  },
  iccs: {
    count: 2,
    sha256: "36a7dd7ec4841f1c13b3625f441bf9404ba27f392aa4474349510eb4f507f9ec",
  },
  standard_fonts: {
    count: 16,
    sha256: "36d98448f4eafeaecdd062aba4c2a3ee51e6431b43c07736bb01dc03d24354dc",
  },
  wasm: {
    count: 15,
    sha256: "2669db5c13564a345e1fb3a7180ddde0463e005af92adfbc791ec6cbc087d43a",
  },
};

function checkDirectory(root: string, directory: string): void {
  const stat = lstatSync(join(root, directory), { throwIfNoEntry: false });
  if (!stat?.isDirectory()) {
    throw new Error(`Invalid PDF.js input directory: ${directory}`);
  }
}

function readInput(root: string, path: string): Buffer {
  const absolutePath = join(root, path);
  const stat = lstatSync(absolutePath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > maxInputBytes) {
    throw new Error(`Invalid PDF.js input: ${path}`);
  }
  return readFileSync(absolutePath);
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Verify the qualified files at the resolved development package root. */
export function checkPdfjsInputs(root: string): void {
  checkDirectory(root, ".");
  checkDirectory(root, "build");

  for (const [path, expected] of Object.entries(files)) {
    const bytes = readInput(root, path);
    if (path === "package.json") {
      const manifest = JSON.parse(bytes.toString("utf8")) as {
        name?: string;
        version?: string;
      } | null;
      if (manifest?.name !== "pdfjs-dist" || manifest.version !== version) {
        throw new Error("Unexpected PDF.js package version");
      }
    }
    if (sha256(bytes) !== expected) {
      throw new Error(`Changed PDF.js input: ${path}`);
    }
  }

  for (const [directory, expected] of Object.entries(assetGroups)) {
    checkDirectory(root, directory);
    const names = readdirSync(join(root, directory)).sort();
    if (names.length !== expected.count) {
      throw new Error(`Changed PDF.js asset group: ${directory}`);
    }

    const tree = createHash("sha256");
    for (const name of names) {
      const relativePath = `${directory}/${name}`;
      const digest = sha256(readInput(root, relativePath));
      tree.update(`${relativePath}\0${digest}\n`);
    }
    if (tree.digest("hex") !== expected.sha256) {
      throw new Error(`Changed PDF.js asset group: ${directory}`);
    }
  }
}
