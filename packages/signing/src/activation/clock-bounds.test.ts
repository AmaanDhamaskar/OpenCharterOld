// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  checkControlClock,
  checkIssuerClocks,
  type IssuerClockEvidence,
  type IssuerClockPolicy,
  type SigningClockPolicy,
  type SigningClockSample,
} from "./clock-bounds.ts";

const denied = "Signing clock denied.";
const second = 1_000_000_000n;
const ms = 1_000_000n;
const startSeconds = 1_800_000_000n;
const start = startSeconds * second;
const monotonicBase = 12_345_678_901_234_567n;

const decision = {
  notBeforeMs: "1800000000000",
  notAfterMs: "1800000000020",
};
const expiry = start + 20n * ms;

const servicePolicy: SigningClockPolicy = {
  clockId: "service",
  continuityId: "service-boot",
  referenceId: "reference",
  maxReferenceAgeNs: second,
  maxUncertaintyNs: 100n,
  maxCounterSkewNs: 0n,
  maxDriftPpb: 0n,
};
const issuerPolicy: SigningClockPolicy = {
  ...servicePolicy,
  clockId: "issuer",
  continuityId: "issuer-boot",
};

function sample(
  policy: SigningClockPolicy,
  endUtcNs: bigint,
  elapsedNs = 100n,
  referenceErrorNs = 0n,
): SigningClockSample {
  const qualified = {
    clockId: policy.clockId,
    continuityId: policy.continuityId,
    utcNs: endUtcNs - elapsedNs,
    elapsedNs: monotonicBase,
    elapsedErrorNs: 0n,
    monotonicNs: monotonicBase - 7n,
    captureErrorNs: 0n,
  };
  return {
    referenceId: policy.referenceId,
    referenceObservedAtNs: monotonicBase - 10n,
    referenceErrorNs,
    qualified,
    current: {
      ...qualified,
      utcNs: endUtcNs,
      elapsedNs: qualified.elapsedNs + elapsedNs,
      monotonicNs: qualified.monotonicNs + elapsedNs,
    },
  };
}

const comparisonPolicy: IssuerClockPolicy = {
  service: servicePolicy,
  issuer: issuerPolicy,
  observerId: "observer",
  observerContinuityId: "observer-boot",
  maxObservationAgeNs: 100n,
  observerMaxDriftPpb: 0n,
  relation: "service-then-issuer",
};
const chain = [
  { notBeforeSeconds: startSeconds, notAfterSeconds: startSeconds + 40n },
  { notBeforeSeconds: startSeconds - 1n, notAfterSeconds: startSeconds + 20n },
  { notBeforeSeconds: startSeconds - 2n, notAfterSeconds: startSeconds + 30n },
];

function evidence(issuerUtcNs = start + 1_010n): IssuerClockEvidence {
  return {
    observerId: "observer",
    observerContinuityId: "observer-boot",
    comparisonCapture: { earliestElapsedNs: 25n, latestElapsedNs: 25n },
    serviceCapture: { earliestElapsedNs: 10n, latestElapsedNs: 10n },
    issuerCapture: { earliestElapsedNs: 20n, latestElapsedNs: 20n },
    service: sample(servicePolicy, issuerUtcNs - 10n),
    issuer: sample(issuerPolicy, issuerUtcNs),
  };
}

describe("control clock bounds", () => {
  it("checks exact nanosecond decision edges", () => {
    expect(
      checkControlClock(
        servicePolicy,
        sample(servicePolicy, start + 2n, 100n, 2n),
        decision,
      ),
    ).toEqual({ earliestUtcNs: start, latestUtcNs: start + 4n });
    expect(() =>
      checkControlClock(
        servicePolicy,
        sample(servicePolicy, start + 1n, 100n, 2n),
        decision,
      ),
    ).toThrow(denied);
    expect(
      checkControlClock(
        servicePolicy,
        sample(servicePolicy, expiry - 3n, 100n, 2n),
        decision,
      ).latestUtcNs,
    ).toBe(expiry - 1n);
    expect(() =>
      checkControlClock(
        servicePolicy,
        sample(servicePolicy, expiry - 2n, 100n, 2n),
        decision,
      ),
    ).toThrow(denied);
  });

  it("rounds drift up and keeps capture error", () => {
    const policy = { ...servicePolicy, maxDriftPpb: 1n };
    const reading = sample(policy, start + 101n, 100n, 2n);
    const later = {
      ...reading,
      current: { ...reading.current, utcNs: start + 105n, captureErrorNs: 3n },
    };
    expect(checkControlClock(policy, later, decision)).toEqual({
      earliestUtcNs: start + 98n,
      latestUtcNs: start + 108n,
    });
    expect(() =>
      checkControlClock({ ...policy, maxUncertaintyNs: 4n }, later, decision),
    ).toThrow(denied);
    expect(() =>
      checkControlClock(
        policy,
        { ...later, current: { ...later.current, utcNs: start + 106n } },
        decision,
      ),
    ).toThrow(denied);
  });

  it("converts fast and slow counter rates relative to the reference", () => {
    const policy = {
      ...servicePolicy,
      maxReferenceAgeNs: 2n * second,
      maxDriftPpb: 1n,
    };
    const window = { ...decision, notAfterMs: "1800000002000" };
    const windowExpiry = start + 2n * second;
    const reading = sample(policy, windowExpiry - 3n, second);
    expect(checkControlClock(policy, reading, window)).toEqual({
      earliestUtcNs: windowExpiry - 4n,
      latestUtcNs: windowExpiry - 1n,
    });
    expect(() =>
      checkControlClock(
        policy,
        sample(policy, windowExpiry - 2n, second),
        window,
      ),
    ).toThrow(denied);

    const freshReference = {
      ...reading,
      referenceObservedAtNs: reading.qualified.elapsedNs,
    };
    expect(
      checkControlClock(
        { ...policy, maxReferenceAgeNs: second + 3n },
        freshReference,
        window,
      ),
    ).toMatchObject({ latestUtcNs: windowExpiry - 1n });
    expect(() =>
      checkControlClock(
        { ...policy, maxReferenceAgeNs: second + 2n },
        freshReference,
        window,
      ),
    ).toThrow(denied);
  });

  it("includes counter precision in projection and reference age", () => {
    const reading = sample(servicePolicy, expiry - 2n, 0n);
    const uncertain = {
      ...reading,
      qualified: { ...reading.qualified, elapsedErrorNs: 1n },
    };
    expect(checkControlClock(servicePolicy, uncertain, decision)).toEqual({
      earliestUtcNs: expiry - 2n,
      latestUtcNs: expiry - 1n,
    });
    expect(() =>
      checkControlClock(
        servicePolicy,
        { ...uncertain, current: { ...reading.current, elapsedErrorNs: 1n } },
        decision,
      ),
    ).toThrow(denied);

    const policy = { ...servicePolicy, maxReferenceAgeNs: 11n };
    const fresh = sample(policy, start + 10n, 0n);
    expect(checkControlClock(policy, fresh, decision)).toMatchObject({
      latestUtcNs: start + 10n,
    });
    expect(() =>
      checkControlClock(
        policy,
        { ...fresh, current: { ...fresh.current, elapsedErrorNs: 1n } },
        decision,
      ),
    ).toThrow(denied);
  });

  it("expires reference evidence at the age limit", () => {
    const policy = {
      ...servicePolicy,
      maxReferenceAgeNs: 112n,
      maxDriftPpb: 1n,
    };
    expect(
      checkControlClock(policy, sample(policy, start + 10n), decision),
    ).toMatchObject({ earliestUtcNs: start + 9n });
    expect(() =>
      checkControlClock(policy, sample(policy, start + 10n, 101n), decision),
    ).toThrow(denied);
  });

  it("denies jumps, suspension and identity changes", () => {
    const reading = sample(servicePolicy, start + 1_000n);
    const invalidReadings = [
      { utcNs: reading.current.utcNs + 1n },
      { utcNs: reading.qualified.utcNs - 1n },
      { monotonicNs: reading.qualified.monotonicNs - 1n },
      { elapsedNs: reading.qualified.elapsedNs - 1n },
      { elapsedNs: reading.current.elapsedNs + 1n },
      { elapsedErrorNs: reading.current.elapsedNs + 1n },
      { elapsedErrorNs: -1n },
      { elapsedErrorNs: 1 },
      { clockId: "unexpected-clock" },
      { continuityId: "after-suspend" },
    ];
    for (const invalid of invalidReadings) {
      expect(() =>
        checkControlClock(
          servicePolicy,
          { ...reading, current: { ...reading.current, ...invalid } },
          decision,
        ),
      ).toThrow(denied);
    }
    expect(() =>
      checkControlClock(
        servicePolicy,
        { ...reading, referenceId: "unexpected-reference" },
        decision,
      ),
    ).toThrow(denied);
    expect(() =>
      checkControlClock(
        servicePolicy,
        { ...reading, referenceObservedAtNs: monotonicBase + 1n },
        decision,
      ),
    ).toThrow(denied);
  });

  it("preserves and bounds large timestamps", () => {
    const end = 253_402_300_799_999_000_000n;
    const window = {
      notBeforeMs: "253402300799998",
      notAfterMs: "253402300799999",
    };
    expect(
      checkControlClock(servicePolicy, sample(servicePolicy, end - 1n), window),
    ).toEqual({ earliestUtcNs: end - 1n, latestUtcNs: end - 1n });
    for (const input of [
      null,
      { ...window, notAfterMs: 253_402_300_799_999 },
      { ...window, notAfterMs: "253402300800000" },
      { ...window, notAfterMs: "253402300799999\n" },
      { ...window, notAfterMs: window.notBeforeMs },
      { ...window, notAfterMs: "253402300799997" },
      { ...window, notAfterMs: "1".repeat(1_000) },
      { ...window, notAfterMs: "0253402300799999" },
    ]) {
      expect(() =>
        checkControlClock(
          servicePolicy,
          sample(servicePolicy, end - 1n),
          input,
        ),
      ).toThrow(denied);
    }
    const reading = sample(servicePolicy, end - 1n);
    expect(() =>
      checkControlClock(
        servicePolicy,
        { ...reading, current: { ...reading.current, elapsedNs: 1n << 64n } },
        window,
      ),
    ).toThrow(denied);
    const epoch = { notBeforeMs: "0", notAfterMs: "1" };
    const underflow = sample(servicePolicy, 0n, 0n, 1n);
    const checkEpoch = () => checkControlClock(servicePolicy, underflow, epoch);
    expect(checkEpoch).toThrow(denied);
    const rounded = {
      ...reading,
      current: { ...reading.current, utcNs: Number(end - 1n) },
    };
    const checkRounded = () =>
      checkControlClock(servicePolicy, rounded, window);
    expect(checkRounded).toThrow(denied);
    expect(() =>
      checkControlClock(
        { ...servicePolicy, maxDriftPpb: second },
        reading,
        window,
      ),
    ).toThrow(denied);
  });
});

describe("clock comparison before private use", () => {
  it("compares sequential samples at a shared instant", () => {
    const compared = start + 1_015n;
    const expected = { earliestUtcNs: compared, latestUtcNs: compared };
    expect(
      checkIssuerClocks(comparisonPolicy, evidence(), decision, chain),
    ).toEqual({ service: expected, issuer: expected });
    expect(() =>
      checkIssuerClocks(
        comparisonPolicy,
        { ...evidence(), issuer: sample(issuerPolicy, start + 1_009n) },
        decision,
        chain,
      ),
    ).toThrow(denied);
  });

  it("checks capture differences independently of the comparison bracket", () => {
    const reading = {
      ...evidence(),
      comparisonCapture: { earliestElapsedNs: 25n, latestElapsedNs: 26n },
    };
    const expected = {
      earliestUtcNs: start + 1_015n,
      latestUtcNs: start + 1_016n,
    };
    expect(
      checkIssuerClocks(comparisonPolicy, reading, decision, chain),
    ).toEqual({ service: expected, issuer: expected });

    for (const issuerUtcNs of [start + 1_009n, start + 1_011n]) {
      expect(() =>
        checkIssuerClocks(
          comparisonPolicy,
          { ...reading, issuer: sample(issuerPolicy, issuerUtcNs) },
          decision,
          chain,
        ),
      ).toThrow(new Error(denied));
    }
  });

  it("includes both capture brackets and UTC intervals in the difference", () => {
    const reading = {
      ...evidence(start + 1_008n),
      serviceCapture: { earliestElapsedNs: 10n, latestElapsedNs: 11n },
      service: sample(servicePolicy, start + 1_000n, 100n, 1n),
    };
    expect(
      checkIssuerClocks(comparisonPolicy, reading, decision, chain),
    ).toEqual({
      service: { earliestUtcNs: start + 1_013n, latestUtcNs: start + 1_016n },
      issuer: { earliestUtcNs: start + 1_013n, latestUtcNs: start + 1_013n },
    });
  });

  it("handles interleaving under the overlap policy", () => {
    const reading = {
      ...evidence(),
      serviceCapture: { earliestElapsedNs: 10n, latestElapsedNs: 25n },
      issuerCapture: { earliestElapsedNs: 15n, latestElapsedNs: 22n },
      service: sample(servicePolicy, start + 1_010n),
    };
    const policy = { ...comparisonPolicy, relation: "expected-overlap" };
    expect(checkIssuerClocks(policy, reading, decision, chain)).toEqual({
      service: { earliestUtcNs: start + 1_010n, latestUtcNs: start + 1_025n },
      issuer: { earliestUtcNs: start + 1_013n, latestUtcNs: start + 1_020n },
    });
    expect(() =>
      checkIssuerClocks(comparisonPolicy, reading, decision, chain),
    ).toThrow(denied);
    expect(() =>
      checkIssuerClocks(policy, evidence(), decision, chain),
    ).toThrow(denied);
    expect(() =>
      checkIssuerClocks(
        policy,
        { ...reading, issuer: sample(issuerPolicy, start + 1_011n) },
        decision,
        chain,
      ),
    ).toThrow(denied);
  });

  it("checks identities and freshness at comparison", () => {
    for (const invalid of [
      { observerId: "unexpected-observer" },
      { observerContinuityId: "after-restart" },
      { comparisonCapture: { earliestElapsedNs: 19n, latestElapsedNs: 19n } },
      { comparisonCapture: { earliestElapsedNs: 26n, latestElapsedNs: 25n } },
      { comparisonCapture: { earliestElapsedNs: 110n, latestElapsedNs: 110n } },
      { issuerCapture: { earliestElapsedNs: 21n, latestElapsedNs: 20n } },
      { service: sample(issuerPolicy, start + 1_000n) },
    ]) {
      expect(() =>
        checkIssuerClocks(
          comparisonPolicy,
          { ...evidence(), ...invalid },
          decision,
          chain,
        ),
      ).toThrow(denied);
    }
    expect(() =>
      checkIssuerClocks(
        {
          ...comparisonPolicy,
          service: { ...servicePolicy, maxReferenceAgeNs: 125n },
        },
        evidence(),
        decision,
        chain,
      ),
    ).toThrow(denied);
    expect(() =>
      checkIssuerClocks(
        {
          ...comparisonPolicy,
          maxObservationAgeNs: 16n,
          observerMaxDriftPpb: 1n,
        },
        evidence(),
        decision,
        chain,
      ),
    ).toThrow(denied);
  });

  it("projects observer advances with reference-relative rate bounds", () => {
    const policy = {
      ...comparisonPolicy,
      service: { ...servicePolicy, maxReferenceAgeNs: 2n * second },
      issuer: { ...issuerPolicy, maxReferenceAgeNs: 2n * second },
      maxObservationAgeNs: 2n * second,
      observerMaxDriftPpb: 1n,
    };
    const window = { ...decision, notAfterMs: "1800000002000" };
    const windowExpiry = start + 2n * second;
    const comparisonElapsed = second + 10n;
    const comparisonCapture = {
      earliestElapsedNs: comparisonElapsed,
      latestElapsedNs: comparisonElapsed,
    };
    const reading = {
      ...evidence(windowExpiry - second + 7n),
      comparisonCapture,
    };
    expect(checkIssuerClocks(policy, reading, window, chain)).toEqual({
      service: {
        earliestUtcNs: windowExpiry - 4n,
        latestUtcNs: windowExpiry - 1n,
      },
      issuer: {
        earliestUtcNs: windowExpiry - 4n,
        latestUtcNs: windowExpiry - 2n,
      },
    });
    expect(() =>
      checkIssuerClocks(
        { ...policy, maxObservationAgeNs: second + 2n },
        reading,
        window,
        chain,
      ),
    ).toThrow(denied);
    expect(() =>
      checkIssuerClocks(
        policy,
        { ...evidence(windowExpiry - second + 8n), comparisonCapture },
        window,
        chain,
      ),
    ).toThrow(denied);
  });

  it("checks both freshness limits through the observer tick", () => {
    const reading = {
      ...evidence(),
      comparisonCapture: { earliestElapsedNs: 20n, latestElapsedNs: 20n },
    };
    const uncertain = {
      ...reading,
      comparisonCapture: { ...reading.comparisonCapture, latestElapsedNs: 21n },
    };
    expect(
      checkIssuerClocks(comparisonPolicy, uncertain, decision, chain),
    ).toEqual({
      service: { earliestUtcNs: start + 1_010n, latestUtcNs: start + 1_011n },
      issuer: { earliestUtcNs: start + 1_010n, latestUtcNs: start + 1_011n },
    });
    for (const policy of [
      { ...comparisonPolicy, maxObservationAgeNs: 11n },
      {
        ...comparisonPolicy,
        service: { ...servicePolicy, maxReferenceAgeNs: 121n },
      },
    ]) {
      expect(
        checkIssuerClocks(policy, reading, decision, chain).issuer.latestUtcNs,
      ).toBe(start + 1_010n);
      expect(() =>
        checkIssuerClocks(policy, uncertain, decision, chain),
      ).toThrow(denied);
    }
  });

  it("accepts qualified chain members with pre-epoch validity starts", () => {
    const certificateChain = (notBeforeSeconds: bigint) => [
      chain[0],
      { ...chain[1], notBeforeSeconds },
      chain[2],
    ];
    const compared = start + 1_015n;
    const expected = { earliestUtcNs: compared, latestUtcNs: compared };

    for (const notBeforeSeconds of [-1n, -62_167_219_200n]) {
      expect(
        checkIssuerClocks(
          comparisonPolicy,
          evidence(),
          decision,
          certificateChain(notBeforeSeconds),
        ),
      ).toEqual({ service: expected, issuer: expected });
    }
    expect(() =>
      checkIssuerClocks(
        comparisonPolicy,
        evidence(),
        decision,
        certificateChain(-62_167_219_201n),
      ),
    ).toThrow(new Error(denied));
  });

  it("checks every certificate through comparison", () => {
    const broadDecision = { ...decision, notAfterMs: "1800000030000" };
    const chainExpiry = (startSeconds + 20n) * second;
    const beforeExpiry = evidence(chainExpiry - 6n);
    expect(
      checkIssuerClocks(comparisonPolicy, beforeExpiry, broadDecision, chain)
        .issuer.latestUtcNs,
    ).toBe(chainExpiry - 1n);
    expect(() =>
      checkIssuerClocks(
        comparisonPolicy,
        evidence(chainExpiry - 5n),
        broadDecision,
        chain,
      ),
    ).toThrow(denied);
    for (const invalidChain of [
      [],
      Array.from({ length: 9 }, () => chain[0]),
      [{ ...chain[0], notBeforeSeconds: startSeconds + 1n }],
      [{ ...chain[0], notAfterSeconds: startSeconds }],
      [{ ...chain[0], notAfterSeconds: 253_402_300_800n }],
      [{ ...chain[0], notBeforeSeconds: Number(startSeconds) }],
      [{ ...chain[0], notBeforeSeconds: startSeconds * 1_000n }],
      [{ notBeforeMs: "1800000000000", notAfterMs: "1800000020000" }],
    ]) {
      expect(() =>
        checkIssuerClocks(comparisonPolicy, evidence(), decision, invalidChain),
      ).toThrow(denied);
    }
    expect(
      checkIssuerClocks(
        comparisonPolicy,
        evidence(start + 10n),
        decision,
        chain,
      ).issuer.latestUtcNs,
    ).toBe(start + 15n);
    expect(() =>
      checkIssuerClocks(
        comparisonPolicy,
        evidence(start + 9n),
        { ...decision, notBeforeMs: "1799999999999" },
        chain,
      ),
    ).toThrow(denied);
  });

  it("denies decision and certificate expiry within one tick", () => {
    const comparisonCapture = { earliestElapsedNs: 20n, latestElapsedNs: 20n };
    const chainExpiry = (startSeconds + 20n) * second;
    const broadDecision = { ...decision, notAfterMs: "1800000030000" };
    for (const [expiresAt, window] of [
      [expiry, decision],
      [chainExpiry, broadDecision],
    ] as const) {
      const reading = { ...evidence(expiresAt - 1n), comparisonCapture };
      expect(
        checkIssuerClocks(comparisonPolicy, reading, window, chain).issuer
          .latestUtcNs,
      ).toBe(expiresAt - 1n);
      expect(() =>
        checkIssuerClocks(
          comparisonPolicy,
          {
            ...reading,
            comparisonCapture: { ...comparisonCapture, latestElapsedNs: 21n },
          },
          window,
          chain,
        ),
      ).toThrow(denied);
    }
  });

  it("keeps certificate array probe errors behind the exact denial", () => {
    const revoked = Proxy.revocable(chain, {});
    revoked.revoke();
    const unreadableLength = new Proxy(chain, {
      get(target, property, receiver) {
        if (property === "length") {
          throw new Error("Synthetic length failure");
        }
        return Reflect.get(target, property, receiver);
      },
    });
    for (const input of [revoked.proxy, unreadableLength]) {
      expect(() =>
        checkIssuerClocks(comparisonPolicy, evidence(), decision, input),
      ).toThrow(new Error(denied));
    }
  });

  it("denies decisions expiring before comparison", () => {
    const delayed = evidence(expiry - 5n);
    const checkDelayed = () =>
      checkIssuerClocks(comparisonPolicy, delayed, decision, chain);
    expect(checkDelayed).toThrow(denied);
  });
});
