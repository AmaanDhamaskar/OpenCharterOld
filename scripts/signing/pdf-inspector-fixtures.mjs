// SPDX-License-Identifier: AGPL-3.0-or-later

import process from "node:process";
import { inspectorControlSet } from "../../packages/signing/src/pdf/inspector-handoff-fixtures.ts";
import { createPdfInspectorHandoff } from "../../packages/signing/src/pdf/inspector-handoff.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";

try {
  const [index = "0", ...extra] = process.argv.slice(2);
  if (extra.length !== 0 || (index !== "0" && index !== "1")) {
    throw new Error("invalid_fixture_index");
  }
  const { projection, review, sources } = inspectorControlSet();
  const admission = await admitPdfSourceSet(projection, review, sources);
  const handoff = createPdfInspectorHandoff(admission, projection, review);
  let frame = await handoff.nextFrame(0);
  if (index === "1") {
    frame = await handoff.nextFrame(1);
  }
  process.stdout.write(frame);
} catch {
  process.stderr.write("pdf_inspector_fixture_unavailable\n");
  process.exitCode = 1;
}
