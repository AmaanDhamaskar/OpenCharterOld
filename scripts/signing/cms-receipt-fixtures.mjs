// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import process from "node:process";
import {
  candidateFixture,
  embedFixtures,
  receiptFixtures,
} from "../../packages/signing/src/pdf/cms-receipt-fixtures.ts";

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

try {
  if (process.version !== "v24.23.0" || process.argv.length !== 3) {
    throw new Error("Unexpected fixture invocation.");
  }
  const action = process.argv[2];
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
  } else {
    throw new Error("Unknown fixture action.");
  }
} catch {
  process.exitCode = 1;
}
