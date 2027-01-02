// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import {
  candidateFixture,
  embedFixtures,
  receiptFixtures,
} from "../../packages/signing/src/pdf/cms-receipt-fixtures.ts";
import { standardExportFixture } from "../../packages/signing/src/pdf/cms-standard-export.fixture.ts";
import { runGrantAssemblyFixture } from "../../packages/signing/src/pdf/grant-signing-assembly.fixture.ts";
import { runAssemblyFixture } from "../../packages/signing/src/pdf/standard-signing-assembly.fixture.ts";

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error("Fixture request limit exceeded.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function issueStandard(digests) {
  if (
    digests.length !== 2 ||
    !digests.every((digest) => /^[0-9a-f]{64}$/.test(digest))
  ) {
    throw new Error("Invalid synthetic issuance input.");
  }
  const [python, fixture, publicEvidence] = process.argv.slice(3);
  const launcher = fileURLToPath(
    new URL("test-cms-receipt.py", import.meta.url),
  );
  const input = Buffer.from(digests.join(""), "hex");
  try {
    const result = spawnSync(
      python,
      ["-I", launcher, "--issue-standard-fixture", fixture],
      {
        input,
        timeout: 10_000,
        maxBuffer: 160 * 1024,
        killSignal: "SIGKILL",
        stdio: ["pipe", "pipe", "pipe", Number(publicEvidence)],
      },
    );
    if (result.error || result.status !== 0 || result.stderr.length !== 0) {
      throw new Error("Synthetic standard issuance failed.");
    }
    return JSON.parse(result.stdout.toString("ascii"));
  } finally {
    input.fill(0);
  }
}

try {
  const action = process.argv[2];
  const grantProfile = action.startsWith("posted-")
    ? "posted-equity-grant"
    : action.startsWith("pending-")
      ? "pending-equity-grant"
      : undefined;
  const mode = grantProfile
    ? action.replace(/^(posted|pending)-/u, "")
    : action;
  const expectedArgs = mode === "standard" ? 6 : 3;
  if (process.version !== "v24.23.0" || process.argv.length !== expectedArgs) {
    throw new Error("Unexpected fixture invocation.");
  }
  if (action === "candidate") {
    process.stdout.write(JSON.stringify(await candidateFixture()));
  } else if (action === "embed") {
    const { candidate, first, second } = await readRequest();
    const results = await embedFixtures(candidate, first, second);
    process.stdout.write(JSON.stringify(results));
  } else if (action === "receipt") {
    const { original, first, replacement, second, leaf, covered } =
      await readRequest();
    await receiptFixtures(original, first, replacement, second, leaf, covered);
    process.stdout.write("passed");
  } else if (mode === "assembly") {
    const { evidence, faults } = await readRequest();
    let phase = "documents";
    try {
      const checking = (current) => {
        phase = current;
      };
      if (grantProfile) {
        await runGrantAssemblyFixture(grantProfile, evidence, faults, checking);
      } else {
        await runAssemblyFixture(evidence, faults, checking);
      }
      process.stdout.write("passed");
    } catch {
      process.stdout.write(phase);
    }
  } else if (mode === "standard") {
    process.stdout.write(
      JSON.stringify(await standardExportFixture(issueStandard, grantProfile)),
    );
  } else {
    throw new Error("Unknown fixture action.");
  }
} catch {
  process.exitCode = 1;
}
