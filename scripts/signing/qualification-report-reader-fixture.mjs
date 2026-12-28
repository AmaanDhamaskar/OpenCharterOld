// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import process from "node:process";
import {
  compareSealQualificationReports,
  readSealQualificationReport,
} from "../../packages/signing/src/activation/qualification-report.ts";

const maxRequestBytes = 768 * 1024;
const maxReportBytes = 66_048;

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxRequestBytes) throw new Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function checkReport({ report, expected }) {
  const bytes = Buffer.from(report, "base64");
  assert(bytes.length > 0 && bytes.length <= maxReportBytes);
  assert.equal(bytes.toString("base64"), report);
  const digest = expected.ownerCandidate.qualificationReportSha256;
  const runtime = expected.runtimeSha256;
  const policy = expected.policySha256;
  const checked = readSealQualificationReport(bytes, digest, runtime, policy);
  assert(checked);
  assert.deepEqual(
    {
      ...checked,
      qualifiedAtMs: String(checked.qualifiedAtMs),
      windows: checked.windows.map(({ notBeforeSeconds, notAfterSeconds }) => ({
        notBeforeSeconds: String(notBeforeSeconds),
        notAfterSeconds: String(notAfterSeconds),
      })),
    },
    expected,
  );
  return { bytes, digest, runtime, policy, checked };
}

function wrongPin(pin) {
  return (pin[0] === "0" ? "1" : "0") + pin.slice(1);
}

function checkReports(fixtures) {
  const {
    selfSigned,
    equivalentNames,
    retained,
    fresh,
    reordered,
    reprotected,
    changedChain,
    reissued,
  } = Object.fromEntries(
    Object.entries(fixtures).map(([name, item]) => [name, checkReport(item)]),
  );
  assert.equal(selfSigned.checked.windows.length, 1);
  assert.equal(equivalentNames.checked.windows.length, 1);
  assert.equal(retained.checked.windows.length, 3);
  const match = compareSealQualificationReports(
    retained.checked,
    fresh.checked,
  );
  assert(match);
  assert.equal(match.retained, retained.checked);
  assert.equal(match.retained.qualifiedAtMs, retained.checked.qualifiedAtMs);
  assert.equal(
    match.retained.ownerCandidate.qualificationReportSha256,
    retained.digest,
  );
  assert.equal(match.freshQualifiedAtMs, fresh.checked.qualifiedAtMs);
  assert.equal(match.freshQualificationReportSha256, fresh.digest);
  assert.equal(match.freshQualifiedAtMs - match.retained.qualifiedAtMs, 1_000n);
  assert.notEqual(match.freshQualificationReportSha256, retained.digest);

  for (const other of [reordered, reprotected, changedChain, reissued]) {
    assert.equal(
      compareSealQualificationReports(retained.checked, other.checked),
      null,
    );
  }
  assert.equal(
    compareSealQualificationReports(retained.checked, undefined),
    null,
  );

  const { bytes, digest, runtime, policy } = retained;
  const truncated = bytes.subarray(0, bytes.length - 1);
  const truncatedDigest = createHash("sha256").update(truncated).digest("hex");
  const invalidEvidence = [
    [undefined, digest, runtime, policy],
    [bytes, undefined, runtime, policy],
    [bytes, fresh.digest, runtime, policy],
    [bytes, selfSigned.digest, runtime, policy],
    [truncated, digest, runtime, policy],
    [truncated, truncatedDigest, runtime, policy],
    [bytes, digest, wrongPin(runtime), policy],
    [bytes, digest, runtime, wrongPin(policy)],
  ];
  for (const evidence of invalidEvidence) {
    assert.equal(readSealQualificationReport(...evidence), null);
  }
}

try {
  if (process.version !== "v24.23.0" || process.argv.length !== 2) {
    throw new Error();
  }
  checkReports(await readRequest());
  process.stdout.write("passed");
} catch {
  process.stderr.write("Qualification report reader fixture failed.\n");
  process.exitCode = 1;
}
