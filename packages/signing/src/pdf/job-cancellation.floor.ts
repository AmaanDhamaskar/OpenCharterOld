// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPdfDrawingCancellation,
  isPdfJobAborted,
  readPdfDrawingCancellation,
} from "./job-cancellation.ts";
import { observeNodeAbortSlot } from "./signing-mark-drawing.fixture.ts";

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

test("reads the platform abort slot only for unowned signals", () => {
  const owner = createPdfDrawingCancellation();
  const unowned = new AbortController();
  let ownedReads = 0;
  let unownedReads = 0;
  const restoreOwned = observeNodeAbortSlot(owner.signal, () => {
    ownedReads++;
  });
  const restoreUnowned = observeNodeAbortSlot(unowned.signal, () => {
    unownedReads++;
  });
  try {
    assert.equal(isPdfJobAborted(owner.signal), false);
    assert.equal(isPdfJobAborted(unowned.signal), false);
    assert.equal(ownedReads, 0);
    assert(unownedReads > 0);
  } finally {
    restoreOwned();
    restoreUnowned();
  }

  owner.revoke();
  unowned.abort();
  assert.equal(isPdfJobAborted(owner.signal), true);
  assert.equal(isPdfJobAborted(unowned.signal), true);
});

test("checks current authority after silent cleanup", () => {
  const owner = createPdfDrawingCancellation();
  const job = readPdfDrawingCancellation(owner.signal);
  assert(job);
  const held = Uint8Array.of(255);
  const unexpected = () => assert.fail("Job reused");
  let cleanups = 0;
  let events = 0;
  for (const signal of [owner.signal, job.workSignal, job.renderSignal]) {
    signal.addEventListener("abort", () => events++);
  }
  const claimed = job.claim(() => {
    cleanups++;
    held.fill(0);
  });
  assert.equal(claimed, true);

  const completed = job.complete(() => {
    assert.equal(held[0], 0);
    assert.equal(isPdfJobAborted(owner.signal), false);
    assert.equal(job.claim(unexpected), false);
  });
  assert.equal(completed, true);
  assert.equal(isPdfJobAborted(owner.signal), true);
  assert.equal(job.claim(unexpected), false);
  assert.equal(job.complete(unexpected), false);
  assert.equal(job.retirementSignal.aborted, false);
  owner.revoke();
  assert.equal(job.retirementSignal.aborted, true);
  assert.equal(cleanups, 1);
  assert.equal(events, 0);
});

test("still revokes if the final check cancels the job", () => {
  const owner = createPdfDrawingCancellation();
  const job = readPdfDrawingCancellation(owner.signal);
  assert(job);
  let cleanups = 0;
  const claimed = job.claim(() => {
    cleanups++;
  });
  assert.equal(claimed, true);

  assert.equal(job.complete(owner.revoke), false);
  assert.equal(owner.signal.aborted, true);
  assert.equal(job.workSignal.aborted, true);
  assert.equal(job.renderSignal.aborted, true);
  assert.equal(cleanups, 1);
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
