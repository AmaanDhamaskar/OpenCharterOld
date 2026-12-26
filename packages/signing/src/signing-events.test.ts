// SPDX-License-Identifier: AGPL-3.0-or-later

import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  SIGNING_EVENT_GENESIS,
  canonicalizeSigningEvent,
  digestSigningEvent,
  verifySigningEventChain,
  type SigningEvent,
} from "./signing-events.ts";

const send: SigningEvent = {
  version: 1,
  companyId: "7a000000-0000-4000-8000-000000000001",
  envelopeId: "7a000000-0000-4000-8000-000000000002",
  reviewRevisionId: "7a000000-0000-4000-8000-000000000003",
  sequence: 1,
  occurredAt: "2024-02-29T03:04:05.006Z",
  type: "sent",
  principalKind: "service",
  principalId: "7a000000-0000-4000-8000-000000000004",
  sourceCommitment: "ab".repeat(32),
  evidenceId: "7a000000-0000-4000-8000-000000000005",
  previousDigest: SIGNING_EVENT_GENESIS,
};

function digest(event: SigningEvent): string {
  const result = digestSigningEvent(event);
  if (!result) {
    throw new Error("Invalid event fixture.");
  }
  return result;
}

const view: SigningEvent = {
  ...send,
  sequence: 2,
  occurredAt: "2024-02-29T03:04:06.070Z",
  type: "viewed",
  principalKind: "recipient",
  principalId: "7a000000-0000-4000-8000-000000000006",
  sourceCommitment: "cd".repeat(32),
  evidenceId: "7a000000-0000-4000-8000-000000000007",
  previousDigest: digest(send),
};

const consent: SigningEvent = {
  ...view,
  sequence: 3,
  type: "consented",
  occurredAt: "2024-02-29T03:04:07.800Z",
  evidenceId: "7a000000-0000-4000-8000-000000000008",
  previousDigest: digest(view),
};

const firstCanonical =
  '{"version":1,' +
  '"companyId":"7a000000-0000-4000-8000-000000000001",' +
  '"envelopeId":"7a000000-0000-4000-8000-000000000002",' +
  '"reviewRevisionId":"7a000000-0000-4000-8000-000000000003",' +
  '"sequence":1,' +
  '"occurredAt":"2024-02-29T03:04:05.006Z",' +
  '"type":"sent",' +
  '"principalKind":"service",' +
  '"principalId":"7a000000-0000-4000-8000-000000000004",' +
  '"sourceCommitment":"abababababababababababababababababababababababababababababababab",' +
  '"evidenceId":"7a000000-0000-4000-8000-000000000005",' +
  '"previousDigest":"0000000000000000000000000000000000000000000000000000000000000000"}';

const secondCanonical =
  '{"version":1,' +
  '"companyId":"7a000000-0000-4000-8000-000000000001",' +
  '"envelopeId":"7a000000-0000-4000-8000-000000000002",' +
  '"reviewRevisionId":"7a000000-0000-4000-8000-000000000003",' +
  '"sequence":2,' +
  '"occurredAt":"2024-02-29T03:04:06.070Z",' +
  '"type":"viewed",' +
  '"principalKind":"recipient",' +
  '"principalId":"7a000000-0000-4000-8000-000000000006",' +
  '"sourceCommitment":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",' +
  '"evidenceId":"7a000000-0000-4000-8000-000000000007",' +
  '"previousDigest":"';

async function vectorDigest(canonical: string): Promise<string> {
  const bytes = new TextEncoder().encode(canonical);
  const hash = await webcrypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(hash).toString("hex");
}

function anchor(last: SigningEvent) {
  return {
    companyId: send.companyId,
    envelopeId: send.envelopeId,
    head: digest(last),
    count: last.sequence,
  };
}

describe("signing event encoding", () => {
  it("matches the portable UTF-8 and SHA-256 vectors", async () => {
    const firstDigest = await vectorDigest(firstCanonical);
    const secondJson = secondCanonical + firstDigest + '"}';
    const secondDigest = await vectorDigest(secondJson);

    for (const [event, canonical, head] of [
      [send, firstCanonical, firstDigest],
      [view, secondJson, secondDigest],
    ] as const) {
      const reversedKeys = Object.fromEntries(Object.entries(event).reverse());
      expect(canonicalizeSigningEvent(event)).toBe(canonical);
      expect(canonicalizeSigningEvent(reversedKeys)).toBe(canonical);
      expect(digestSigningEvent(reversedKeys)).toBe(head);
    }

    expect(
      verifySigningEventChain([send, view], {
        ...anchor(view),
        head: secondDigest,
      }),
    ).toBe(true);
  });

  it.each([
    "2023-02-29T03:04:05.006Z",
    "2024-04-31T03:04:05.006Z",
    "2024-02-29T24:00:00.000Z",
    "2024-02-29T03:04:60.006Z",
    "2024-02-29T03:04:05Z",
    "2024-02-29T03:04:05.006+00:00",
    "2024-02-29T03:04:05.006z",
    "2024-02-29T03:04:05.006Z\n",
    "0000-01-01T00:00:00.000Z",
    "+010000-01-01T00:00:00.000Z",
  ])("rejects a noncanonical or invalid UTC instant %j", (occurredAt) => {
    expect(digestSigningEvent({ ...send, occurredAt })).toBeUndefined();
  });

  it.each([
    { version: 2 },
    { companyId: send.companyId.toUpperCase() },
    { envelopeId: send.envelopeId.replaceAll("-", "") },
    { reviewRevisionId: null },
    { sequence: 0 },
    { sequence: 1.5 },
    { sequence: "1" },
    { sequence: 2_147_483_648 },
    { type: "delivered\n" },
    { principalKind: "agent" },
    { principalId: "7a000000-0000-4000-8000-00000000000\u0000" },
    { sourceCommitment: send.sourceCommitment.toUpperCase() },
    { sourceCommitment: "a".repeat(65) },
    { evidenceId: undefined },
    { previousDigest: ` ${send.previousDigest}` },
    { previousDigest: "g".repeat(64) },
    { privateDetail: "synthetic private detail" },
  ])("rejects a malformed or extra field %j", (patch) => {
    expect(canonicalizeSigningEvent({ ...send, ...patch })).toBeUndefined();
  });

  it("accepts the supported UTC year boundaries", () => {
    const first = digestSigningEvent({
      ...send,
      occurredAt: "0001-01-01T00:00:00.000Z",
    });
    const last = digestSigningEvent({
      ...send,
      occurredAt: "9999-12-31T23:59:59.999Z",
    });
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(last).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects accessors, proxies and non-plain records", () => {
    const get = vi.fn(() => send.companyId);
    const accessor = Object.defineProperty({ ...send }, "companyId", { get });
    const proxy = new Proxy(send, { get });
    const hidden = Object.defineProperty({ ...send }, "privateDetail", {
      value: "",
    });

    expect(canonicalizeSigningEvent(accessor)).toBeUndefined();
    expect(canonicalizeSigningEvent(proxy)).toBeUndefined();
    expect(canonicalizeSigningEvent(hidden)).toBeUndefined();
    expect(canonicalizeSigningEvent(Object.create(send))).toBeUndefined();
    expect(
      canonicalizeSigningEvent({ ...send, [Symbol("private")]: "" }),
    ).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });
});

describe("verifySigningEventChain", () => {
  const events = [send, view, consent];
  const expected = anchor(consent);

  it("requires a trusted, nonempty scope, head and count", () => {
    expect(verifySigningEventChain(events, expected)).toBe(true);
    expect(verifySigningEventChain(events, undefined)).toBe(false);
    const { companyId, envelopeId, count } = expected;
    const missingHead = { companyId, envelopeId, count };
    const wrongHead = { ...expected, head: digest(view) };
    const wrongCount = { ...expected, count: 2 };
    expect(verifySigningEventChain(events, missingHead)).toBe(false);
    expect(verifySigningEventChain(events, wrongHead)).toBe(false);
    expect(verifySigningEventChain(events, wrongCount)).toBe(false);
    expect(
      verifySigningEventChain([], {
        ...expected,
        count: 0,
        head: SIGNING_EVENT_GENESIS,
      }),
    ).toBe(false);
  });

  it("rejects changed, missing, duplicated and reordered events", () => {
    const changedView: SigningEvent = { ...view, type: "downloaded" };
    const changedConsent: SigningEvent = { ...consent, type: "revoked" };
    const invalidChains = [
      [send, changedView, consent],
      [send, view, changedConsent],
      [send, consent],
      [send, view],
      [send, view, view],
      [view, send, consent],
    ];

    for (const chain of invalidChains) {
      expect(verifySigningEventChain(chain, expected)).toBe(false);
    }
    const shortenedAnchor = { ...expected, count: 2 };
    const missingMiddle = [send, consent];
    expect(verifySigningEventChain(missingMiddle, shortenedAnchor)).toBe(false);
  });

  it("checks genesis and sequence even if the supplied head matches", () => {
    const wrongGenesis = { ...send, previousDigest: send.sourceCommitment };
    const skipped = { ...view, sequence: 3 };

    expect(verifySigningEventChain([wrongGenesis], anchor(wrongGenesis))).toBe(
      false,
    );
    const skippedAnchor = { ...anchor(skipped), count: 2 };
    expect(verifySigningEventChain([send, skipped], skippedAnchor)).toBe(false);
  });

  it.each(["companyId", "envelopeId"] as const)(
    "rejects a spliced %s even when its digest link and head match",
    (key) => {
      const foreignId = "7a000000-0000-4000-8000-000000000009";
      const splice = { ...view, [key]: foreignId };
      const splicedChain = [send, splice];
      expect(verifySigningEventChain(splicedChain, anchor(splice))).toBe(false);
      expect(
        verifySigningEventChain([send, view], {
          ...anchor(view),
          [key]: splice[key],
        }),
      ).toBe(false);
    },
  );

  it("binds revision, principal, source and evidence", () => {
    const replacements: Partial<SigningEvent>[] = [
      { reviewRevisionId: send.evidenceId },
      { principalId: send.principalId },
      { principalKind: "service" },
      { sourceCommitment: send.sourceCommitment },
      { evidenceId: send.evidenceId },
    ];
    for (const replacement of replacements) {
      const changed = { ...view, ...replacement };
      const changedChain = [send, changed];
      expect(verifySigningEventChain(changedChain, anchor(view))).toBe(false);
    }

    const revised = { ...view, reviewRevisionId: send.evidenceId };
    const revisedChain = [send, revised];
    expect(verifySigningEventChain(revisedChain, anchor(revised))).toBe(true);
  });

  it("rejects replacement relative to the originally trusted head", () => {
    const sourceCommitment = view.sourceCommitment;
    const replacementSend = { ...send, sourceCommitment };
    const previousDigest = digest(replacementSend);
    const replacementView = { ...view, previousDigest };
    const replacement = [replacementSend, replacementView];

    expect(verifySigningEventChain(replacement, anchor(view))).toBe(false);
    expect(verifySigningEventChain(replacement, anchor(replacementView))).toBe(
      true,
    );
    expect(verifySigningEventChain([send], anchor(send))).toBe(true);
  });

  it("rejects malformed lists and anchors without side effects", () => {
    const get = vi.fn(() => send);
    const accessor = Object.defineProperty([...events], "0", { get });

    expect(verifySigningEventChain({ ...events }, expected)).toBe(false);
    const sparseEvents = new Array<unknown>(3);
    expect(verifySigningEventChain(sparseEvents, expected)).toBe(false);
    expect(verifySigningEventChain(accessor, expected)).toBe(false);
    expect(
      verifySigningEventChain(events, {
        ...expected,
        get head() {
          get();
          return expected.head;
        },
      }),
    ).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
});
