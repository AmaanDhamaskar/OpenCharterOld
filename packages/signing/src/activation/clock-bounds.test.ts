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
    checkedAtElapsedNs: 25n,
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
      { checkedAtElapsedNs: 19n },
      { checkedAtElapsedNs: 110n },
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

  it("denies decisions expiring before comparison", () => {
    const delayed = evidence(expiry - 5n);
    const checkDelayed = () =>
      checkIssuerClocks(comparisonPolicy, delayed, decision, chain);
    expect(checkDelayed).toThrow(denied);
  });
});
