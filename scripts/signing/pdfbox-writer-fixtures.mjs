// SPDX-License-Identifier: AGPL-3.0-or-later

import process from "node:process";
import { authoredAgreementCases } from "../../packages/signing/src/pdf/writer-agreement-fixtures.ts";

try {
  if (process.version !== "v24.23.0") {
    throw new Error("Unexpected Node version.");
  }
  const cases = await authoredAgreementCases();
  const response = Object.fromEntries(
    Object.entries(cases).map(([name, { pdf, coverage }]) => [
      name,
      { pdf: pdf.toString("base64"), coverage },
    ]),
  );
  process.stdout.write(JSON.stringify(response));
} catch {
  process.exitCode = 1;
}
