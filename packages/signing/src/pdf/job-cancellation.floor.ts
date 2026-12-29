// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPdfDrawingCancellation,
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";

test("reads the owned signal and its private cancellation state", () => {
  const owner = createPdfDrawingCancellation();
  const job = readPdfDrawingCancellation(owner.signal);
  assert(job);
  const unowned = new AbortController().signal;
  const proxy = new Proxy(owner.signal, {});
  assert.equal(readPdfDrawingCancellation(unowned), undefined);
  assert.equal(readPdfDrawingCancellation(proxy), undefined);

  let reads = 0;
  Object.defineProperty(owner.signal, "aborted", {
    get() {
      reads++;
      return false;
    },
  });
  assert.equal(isPdfJobAborted(owner.signal), false);
  assert.equal(isPdfJobAborted(job.workSignal), false);
  assert.equal(isPdfJobAborted(job.renderSignal), false);
  assert.notEqual(job.renderSignal, owner.signal);
  assert.notEqual(job.renderSignal, job.workSignal);
  owner.revoke();
  assert.equal(isPdfJobAborted(owner.signal), true);
  assert.equal(isPdfJobAborted(job.workSignal), true);
  assert.equal(isPdfJobAborted(job.renderSignal), true);
  assert.equal(reads, 0);
  const clear = () => assert.fail("Revoked job claimed");
  assert.equal(job.claim(clear), false);
});

for (const fault of ["stopped propagation", "throwing dispatch"]) {
  test(`invalidates and cleans owned bytes before ${fault}`, () => {
    const owner = createPdfDrawingCancellation();
    const job = readPdfDrawingCancellation(owner.signal);
    assert(job);
    const held = Uint8Array.of(255);
    let cleanups = 0;
    const observed: [number, boolean][] = [];
    job.workSignal.addEventListener("abort", () => {
      observed.push([held[0], isPdfJobAborted(owner.signal)]);
    });
    job.renderSignal.addEventListener("abort", () => {
      observed.push([held[0], isPdfJobAborted(owner.signal)]);
    });
    if (fault === "stopped propagation") {
      owner.signal.addEventListener("abort", (event) => {
        observed.push([held[0], isPdfJobAborted(job.renderSignal)]);
        event.stopImmediatePropagation();
      });
    } else {
      Object.defineProperty(owner.signal, "dispatchEvent", {
        value() {
          observed.push([held[0], isPdfJobAborted(job.renderSignal)]);
          throw new Error("Synthetic dispatch failure");
        },
      });
    }

    assert.equal(
      job.claim(() => {
        cleanups++;
        held.fill(0);
      }),
      true,
    );
    const clear = () => assert.fail("Duplicate job claimed");
    assert.equal(job.claim(clear), false);

    owner.revoke();
    owner.revoke();
    assert.deepEqual(observed, [
      [0, true],
      [0, true],
      [0, true],
    ]);
    assert.equal(cleanups, 1);
    assert.equal(held[0], 0);
  });
}
