// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
import { openBrokerDraftPresentation } from "./broker-presentation.ts";
import { draftValuesDigest } from "./presentation-projection.ts";

type Options = Parameters<typeof openBrokerDraftPresentation>[0];
type Accepted = NonNullable<Awaited<ReturnType<Options["accepted"]>>>;
type BrokerRequest = Parameters<Options["submit"]>[0];

const origin = "https://synthetic.example";
const id = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

class BrokerResponse extends Response {
  override get type(): ResponseType {
    return "basic";
  }

  override get url() {
    return origin + "/signing/guest/submit-draft";
  }
}

async function fixture() {
  const channel = new MessageChannel();
  const owner = new AbortController();
  const lifecycle = new AbortController();
  const visibility = new EventTarget();
  const exchange = Object.freeze({});
  const authority = Object.freeze({});
  const draftVersion = Object.freeze({});
  const binding = Object.freeze({
    sessionId: id(1),
    assignmentId: id(2),
    reviewRevisionId: id(3),
    reviewCommitment: "a".repeat(64),
    draftVersion,
  });
  const value = Object.freeze({
    fieldId: id(4),
    kind: "checkbox" as const,
    value: false,
  });
  const first = {
    documentSlot: 1,
    documentId: id(5),
    documentVersionId: id(6),
    resourceId: id(7),
    ciphertextVersionId: id(8),
    releases: [
      { id: id(9), remainingMs: 19_000 },
      { id: id(10), remainingMs: 12_000 },
    ],
    pages: [
      { pixelDigest: "b".repeat(64), fieldIds: [value.fieldId] },
      { pixelDigest: "c".repeat(64), fieldIds: [] },
    ],
  };
  const second = {
    documentSlot: 3,
    documentId: id(11),
    documentVersionId: id(12),
    resourceId: id(13),
    ciphertextVersionId: id(14),
    releases: [
      { id: id(15), remainingMs: 18_000 },
      { id: id(16), remainingMs: 16_000 },
    ],
    pages: [{ pixelDigest: "d".repeat(64), fieldIds: [] as string[] }],
  };
  const payload = {
    v: 1,
    flowId: id(17),
    requestId: id(18),
    draftVersion: id(19),
    sessionId: binding.sessionId,
    assignmentId: binding.assignmentId,
    reviewRevisionId: binding.reviewRevisionId,
    reviewCommitment: binding.reviewCommitment,
    valuesDigest: await draftValuesDigest([value]),
    sessionRemainingMs: 40_000,
    reviewRemainingMs: 30_000,
    previewRemainingMs: 20_000,
    slots: [first, second],
  };
  const slots = payload.slots.map(({ releases, pages, ...identity }) => ({
    ...identity,
    releaseIds: releases.map(({ id }) => id),
    pageDigests: pages.map(({ pixelDigest }) => pixelDigest),
  }));
  const pending = Object.freeze({
    operation: "preview-fields" as const,
    jobId: "e".repeat(32),
    challenge: "f".repeat(64),
    bindingDigest: "1".repeat(64),
    generation: Object.freeze({}),
    pane: Object.freeze({}),
    signal: owner.signal,
    deadline: 45_000,
    port: channel.port1,
  });
  const job = Object.freeze({
    ...pending,
    binding,
    resultSetDigest: "2".repeat(64),
    slots,
    nextSendSeq: 5,
    nextReceiveSeq: 7,
  });
  const accepted: Accepted = {
    job,
    exchange,
    requestId: payload.requestId,
    draftVersion: payload.draftVersion,
    pageFields: payload.slots.map(({ pages }) =>
      pages.map(({ fieldIds }) => [...fieldIds]),
    ),
  };
  const view = {
    job,
    authority,
    draftVersion,
    releaseIds: slots.map(({ releaseIds }) => releaseIds),
    pane: job.pane,
    visible: true,
    slot: 0,
    page: 0,
    values: [value],
  };
  const clearPane = vi.fn();
  let tick = 1_000;
  let documentDeadline = 35_000;
  let seq = job.nextReceiveSeq;

  async function submit({ url, signal }: BrokerRequest) {
    expect(url).toBe(origin + "/signing/guest/submit-draft");
    expect(signal.aborted).toBe(false);
    const response = new BrokerResponse('{"pages":[2,1]}', {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/json; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
    await response.text();
    return { exchange, response, projection: JSON.stringify(payload) };
  }

  const options: Options = {
    origin,
    flowId: payload.flowId,
    exchange,
    authority,
    draftVersion,
    values: [value],
    job: pending,
    documentDeadline: () => documentDeadline,
    visibility,
    lifecycle: lifecycle.signal,
    current: () => view.visible,
    observe: () => view,
    submit,
    accepted: async () => accepted,
    clearPane,
    now: () => tick,
  };

  function select(slot: number, page: number) {
    view.slot = slot;
    view.page = page;
    view.values = slot === 0 && page === 0 ? [value] : [];
  }

  async function acknowledge(
    present: (slot: number, page: number) => boolean,
    slot: number,
    page: number,
    reply: Record<string, unknown> = {},
  ) {
    select(slot, page);
    const outgoing = new Promise<MessageEvent<Record<string, unknown>>>(
      (resolve) => {
        channel.port2.addEventListener("message", resolve, { once: true });
        channel.port2.start();
      },
    );
    assert(present(slot, page));
    const message = (await outgoing).data;
    expect(Object.keys(message).sort()).toEqual(
      [
        "v",
        "type",
        "jobId",
        "challenge",
        "bindingDigest",
        "resultSetDigest",
        "seq",
        "slot",
        "page",
        "viewId",
      ].sort(),
    );
    const handled = new Promise<void>((resolve) => {
      channel.port1.addEventListener("message", () => resolve(), {
        once: true,
      });
    });
    channel.port2.postMessage({
      ...message,
      type: "presented",
      seq: seq++,
      pixelDigest: payload.slots[slot].pages[page].pixelDigest,
      ...reply,
    });
    await handled;
  }

  return {
    options,
    payload,
    accepted,
    view,
    lifecycle,
    visibility,
    clearPane,
    acknowledge,
    advance: (duration: number) => (tick += duration),
    setDocumentDeadline: (deadline: number) => (documentDeadline = deadline),
    close() {
      lifecycle.abort();
      channel.port1.close();
      channel.port2.close();
    },
  };
}

describe("private broker draft presentation", () => {
  it("requires every checked page, including blank pages, on the accepted port", async () => {
    const f = await fixture();
    try {
      const display = await openBrokerDraftPresentation(f.options);
      assert(display);
      expect(display.isReady()).toBe(false);
      await f.acknowledge(display.present, 0, 0);
      await f.acknowledge(display.present, 0, 1);
      expect(display.isReady()).toBe(false);
      await f.acknowledge(display.present, 1, 0);
      expect(display.isReady()).toBe(true);
      expect(await openBrokerDraftPresentation(f.options)).toBeUndefined();
      await f.acknowledge(display.present, 0, 0, {
        pixelDigest: "0".repeat(64),
      });
      expect(display.signal.aborted).toBe(true);
      expect(display.isReady()).toBe(false);
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
    }
  });

  it("captures only the current completed page set for the signature exchange", async () => {
    const f = await fixture();
    try {
      const display = await openBrokerDraftPresentation(f.options);
      assert(display);
      await f.acknowledge(display.present, 0, 0);
      expect(display.capture()).toBeUndefined();
      await f.acknowledge(display.present, 0, 1);
      await f.acknowledge(display.present, 1, 0);
      await f.acknowledge(display.present, 0, 0);
      const action = display.capture();
      assert(action);
      expect(
        action.pages.map(({ slot, page, viewId }) => [slot, page, viewId]),
      ).toEqual([
        [0, 1, 2],
        [1, 0, 3],
        [0, 0, 4],
      ]);
      expect(action.readCurrent()?.viewId).toBe(4);
      await f.acknowledge(display.present, 0, 1);
      expect(action.readCurrent()).toBeUndefined();
      const next = display.capture();
      assert(next);
      expect(next.readCurrent()?.viewId).toBe(5);
      f.lifecycle.abort();
      expect(next.signal.aborted).toBe(true);
      expect(next.readCurrent()).toBeUndefined();
    } finally {
      f.close();
    }
  });

  it.each([
    "flowId",
    "requestId",
    "draftVersion",
    "sessionId",
    "assignmentId",
    "reviewRevisionId",
    "reviewCommitment",
    "valuesDigest",
  ] as const)("rejects crossed %s", async (key) => {
    const f = await fixture();
    try {
      f.payload[key] = ["reviewCommitment", "valuesDigest"].includes(key)
        ? "3".repeat(64)
        : id(20);
      expect(await openBrokerDraftPresentation(f.options)).toBeUndefined();
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
    }
  });

  it.each(["version", "release", "page", "field", "order"] as const)(
    "rejects a changed checked %s",
    async (key) => {
      const f = await fixture();
      try {
        const [first, second] = f.payload.slots;
        if (key === "version") first.ciphertextVersionId = id(21);
        if (key === "release") first.releases.reverse();
        if (key === "page") first.pages.pop();
        if (key === "field") first.pages[0].fieldIds[0] = id(22);
        if (key === "order") f.payload.slots = [second, first];
        expect(await openBrokerDraftPresentation(f.options)).toBeUndefined();
      } finally {
        f.close();
      }
    },
  );

  it("denies a matched result on a different generation or port", async () => {
    for (const change of ["generation", "port"] as const) {
      const f = await fixture();
      const crossed = new MessageChannel();
      try {
        const job = Object.freeze({
          ...f.accepted.job,
          [change]: change === "port" ? crossed.port1 : Object.freeze({}),
        });
        const options = {
          ...f.options,
          accepted: async () => ({ ...f.accepted, job }),
        };
        expect(await openBrokerDraftPresentation(options)).toBeUndefined();
      } finally {
        f.close();
        crossed.port1.close();
        crossed.port2.close();
      }
    }
  });

  it("retires after partial delivery or a crossed exchange", async () => {
    for (const change of ["partial", "exchange"] as const) {
      const f = await fixture();
      try {
        const accepted = vi.fn(f.options.accepted);
        const options: Options = {
          ...f.options,
          accepted,
          async submit(request) {
            const result = await f.options.submit(request);
            return change === "partial"
              ? { ...result, projection: result.projection.slice(0, -1) }
              : { ...result, exchange: Object.freeze({}) };
          },
        };
        expect(await openBrokerDraftPresentation(options)).toBeUndefined();
        expect(accepted).not.toHaveBeenCalled();
        expect(f.clearPane).toHaveBeenCalledOnce();
      } finally {
        f.close();
      }
    }
  });

  it("charges transit to the earliest clearance and rejects deadline equality", async () => {
    const f = await fixture();
    try {
      const options: Options = {
        ...f.options,
        async submit(request) {
          const delivery = await f.options.submit(request);
          f.advance(12_000);
          return delivery;
        },
      };
      expect(await openBrokerDraftPresentation(options)).toBeUndefined();
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
    }
  });

  it("retires at the current T256 deadline and on a backwards clock", async () => {
    for (const change of ["document", "rollback"] as const) {
      const f = await fixture();
      try {
        const display = await openBrokerDraftPresentation(f.options);
        assert(display);
        await f.acknowledge(display.present, 0, 0);
        await f.acknowledge(display.present, 0, 1);
        await f.acknowledge(display.present, 1, 0);
        expect(display.isReady()).toBe(true);
        if (change === "document") f.setDocumentDeadline(1_000);
        else f.advance(-1);
        expect(display.isReady()).toBe(false);
        expect(display.signal.aborted).toBe(true);
      } finally {
        f.close();
      }
    }
  });

  it.each([
    ["presentation", "expiry", 5],
    // The T239 deadline expires while the broker lease is still live.
    ["presentation", "request expiry", 5],
    ["readiness", "expiry", 4],
    ["presentation", "cancellation", 5],
  ] as const)(
    "rejects %s on %s during its final observation",
    async (operation, change, checks) => {
      const f = await fixture();
      try {
        let observations = 0;
        let stopAt = -1;
        const display = await openBrokerDraftPresentation({
          ...f.options,
          current() {
            if (++observations === stopAt) {
              if (change === "expiry") f.advance(12_000);
              else if (change === "request expiry") f.advance(5_000);
              else f.lifecycle.abort();
            }
            return f.options.current();
          },
        });
        assert(display);
        if (operation === "readiness") {
          await f.acknowledge(display.present, 0, 0);
          await f.acknowledge(display.present, 0, 1);
          await f.acknowledge(display.present, 1, 0);
          expect(display.isReady()).toBe(true);
        }

        const post = vi.spyOn(f.options.job.port, "postMessage");
        // Include the T239 checks before the final readiness or send check.
        stopAt = observations + checks;
        expect(
          operation === "readiness" ? display.isReady() : display.present(0, 0),
        ).toBe(false);
        expect(observations).toBe(stopAt);
        expect(post).not.toHaveBeenCalled();
        expect(display.signal.aborted).toBe(true);
        expect(f.clearPane).toHaveBeenCalledOnce();
      } finally {
        f.close();
      }
    },
  );

  it("clears a ready pane at a shortened document deadline without further interaction", async () => {
    const f = await fixture();
    vi.useFakeTimers();
    try {
      const display = await openBrokerDraftPresentation(f.options);
      assert(display);
      await f.acknowledge(display.present, 0, 0);
      await f.acknowledge(display.present, 0, 1);
      await f.acknowledge(display.present, 1, 0);

      f.setDocumentDeadline(1_100);
      expect(display.isReady()).toBe(true);
      f.advance(99);
      vi.advanceTimersByTime(99);
      expect(f.clearPane).not.toHaveBeenCalled();

      f.advance(1);
      vi.advanceTimersByTime(1);
      expect(display.signal.aborted).toBe(true);
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
      vi.useRealTimers();
    }
  });

  it("times out one unfinished presentation and clears the pane", async () => {
    const f = await fixture();
    vi.useFakeTimers();
    try {
      const display = await openBrokerDraftPresentation(f.options);
      assert(display);
      expect(display.present(0, 0)).toBe(true);
      f.advance(5_000);
      vi.advanceTimersByTime(5_000);
      expect(display.signal.aborted).toBe(true);
      expect(display.isReady()).toBe(false);
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
      vi.useRealTimers();
    }
  });

  it("retires on visibility loss or teardown even before the next message", async () => {
    for (const change of ["visibility", "teardown"] as const) {
      const f = await fixture();
      try {
        const display = await openBrokerDraftPresentation(f.options);
        assert(display);
        expect(display.present(0, 0)).toBe(true);
        if (change === "visibility") {
          f.view.visible = false;
          f.visibility.dispatchEvent(new Event("visibilitychange"));
          f.view.visible = true;
        } else {
          display.retire();
        }
        expect(display.signal.aborted).toBe(true);
        expect(display.present(0, 0)).toBe(false);
        expect(display.isReady()).toBe(false);
        expect(f.clearPane).toHaveBeenCalledOnce();
      } finally {
        f.close();
      }
    }
  });

  it("rejects a visible page without the actual accessible draft values", async () => {
    const f = await fixture();
    try {
      const display = await openBrokerDraftPresentation(f.options);
      assert(display);
      f.view.values = [];
      expect(display.present(0, 0)).toBe(false);
      expect(display.signal.aborted).toBe(true);
    } finally {
      f.close();
    }
  });

  it("cancels a stalled accepted result and ignores a later completion", async () => {
    const f = await fixture();
    try {
      const accepted = vi.fn(() => new Promise<Accepted>(() => {}));
      const opening = openBrokerDraftPresentation({ ...f.options, accepted });
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
      f.lifecycle.abort();
      expect(await opening).toBeUndefined();
      expect(f.clearPane).toHaveBeenCalledOnce();
    } finally {
      f.close();
    }
  });
});
