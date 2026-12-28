// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

const nsPerSecond = 1_000_000_000n;
const nsPerMillisecond = 1_000_000n;
const maxUtcNs = 253_402_300_800n * nsPerSecond - 1n;
const maxElapsedNs = (1n << 64n) - 1n;
const maxUtcSeconds = maxUtcNs / nsPerSecond;
const maxDriftPpb = nsPerSecond - 1n;

const elapsedNs = z.bigint().min(0n).max(maxElapsedNs);
const utcNs = z.bigint().min(0n).max(maxUtcNs);
const driftPpb = z.bigint().min(0n).max(maxDriftPpb);
const identity = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => !/[^a-zA-Z0-9_.:-]/u.test(value));

const policySchema = z.strictObject({
  clockId: identity,
  continuityId: identity,
  referenceId: identity,
  maxReferenceAgeNs: elapsedNs.gt(0n),
  maxUncertaintyNs: elapsedNs,
  maxCounterSkewNs: elapsedNs,
  maxDriftPpb: driftPpb,
});

const readingSchema = z.strictObject({
  clockId: identity,
  continuityId: identity,
  utcNs,
  elapsedNs,
  monotonicNs: elapsedNs,
  captureErrorNs: elapsedNs,
});

const sampleSchema = z.strictObject({
  referenceId: identity,
  referenceObservedAtNs: elapsedNs,
  referenceErrorNs: elapsedNs,
  qualified: readingSchema,
  current: readingSchema,
});

const comparisonPolicySchema = z.strictObject({
  service: policySchema,
  issuer: policySchema,
  observerId: identity,
  observerContinuityId: identity,
  maxObservationAgeNs: elapsedNs.gt(0n),
  observerMaxDriftPpb: driftPpb,
  relation: z.enum(["service-then-issuer", "expected-overlap"]),
});

const captureSchema = z.strictObject({
  earliestElapsedNs: elapsedNs,
  latestElapsedNs: elapsedNs,
});

const comparisonSchema = z.strictObject({
  observerId: identity,
  observerContinuityId: identity,
  checkedAtElapsedNs: elapsedNs,
  serviceCapture: captureSchema,
  issuerCapture: captureSchema,
  service: sampleSchema,
  issuer: sampleSchema,
});

const canonicalMs = z.string().regex(/^(?:0|[1-9][0-9]{0,14})(?![\s\S])/u);
const decisionWindowSchema = z.strictObject({
  notBeforeMs: canonicalMs,
  notAfterMs: canonicalMs,
});
const utcSeconds = z.bigint().min(0n).max(maxUtcSeconds);
const certificateWindowsSchema = z
  .array(
    z.strictObject({
      notBeforeSeconds: utcSeconds,
      notAfterSeconds: utcSeconds,
    }),
  )
  .min(1)
  .max(8);

export type SigningClockPolicy = Readonly<z.infer<typeof policySchema>>;
export type SigningClockSample = Readonly<z.infer<typeof sampleSchema>>;
export type IssuerClockPolicy = Readonly<
  z.infer<typeof comparisonPolicySchema>
>;
export type IssuerClockEvidence = Readonly<z.infer<typeof comparisonSchema>>;

type Interval = Readonly<{ earliestUtcNs: bigint; latestUtcNs: bigint }>;
type Window = Readonly<{ startsUtcNs: bigint; expiresUtcNs: bigint }>;

function denyClock(): never {
  throw new Error("Signing clock denied.");
}

function requireClock(condition: boolean): void {
  if (!condition) {
    denyClock();
  }
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  try {
    return schema.parse(input);
  } catch {
    denyClock();
  }
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function driftBound(durationNs: bigint, ratePpb: bigint): bigint {
  return (durationNs * ratePpb + nsPerSecond - 1n) / nsPerSecond;
}

function boundedInterval(
  earliestUtcNs: bigint,
  latestUtcNs: bigint,
  policy: SigningClockPolicy,
): Interval {
  requireClock(
    earliestUtcNs >= 0n &&
      latestUtcNs <= maxUtcNs &&
      earliestUtcNs <= latestUtcNs &&
      latestUtcNs - earliestUtcNs <= 2n * policy.maxUncertaintyNs,
  );
  return Object.freeze({ earliestUtcNs, latestUtcNs });
}

function qualify(policy: SigningClockPolicy, sample: SigningClockSample) {
  const { qualified, current, referenceObservedAtNs } = sample;
  const elapsed = current.elapsedNs - qualified.elapsedNs;
  const monotonic = current.monotonicNs - qualified.monotonicNs;
  requireClock(
    qualified.clockId === policy.clockId &&
      current.clockId === policy.clockId &&
      qualified.continuityId === policy.continuityId &&
      current.continuityId === policy.continuityId &&
      sample.referenceId === policy.referenceId &&
      referenceObservedAtNs <= qualified.elapsedNs &&
      elapsed >= 0n &&
      monotonic >= 0n &&
      absolute(elapsed - monotonic) <= policy.maxCounterSkewNs &&
      current.utcNs >= qualified.utcNs,
  );

  const referenceAgeNs = current.elapsedNs - referenceObservedAtNs;
  const referenceAgeUpperNs =
    referenceAgeNs + driftBound(referenceAgeNs, policy.maxDriftPpb);
  requireClock(referenceAgeUpperNs < policy.maxReferenceAgeNs);
  const drift = driftBound(elapsed, policy.maxDriftPpb);
  const projectedUtc = qualified.utcNs + elapsed;
  requireClock(
    absolute(current.utcNs - projectedUtc) <=
      drift + qualified.captureErrorNs + current.captureErrorNs,
  );

  // Retain the projection from the trusted reference and the wall clock's capture error.
  const projectionError =
    sample.referenceErrorNs + qualified.captureErrorNs + drift;
  const projectedEarliest = projectedUtc - projectionError;
  const projectedLatest = projectedUtc + projectionError;
  const observedEarliest = current.utcNs - current.captureErrorNs;
  const observedLatest = current.utcNs + current.captureErrorNs;
  return {
    interval: boundedInterval(
      projectedEarliest < observedEarliest
        ? projectedEarliest
        : observedEarliest,
      projectedLatest > observedLatest ? projectedLatest : observedLatest,
      policy,
    ),
    referenceAgeUpperNs,
  };
}

function decisionWindow(input: unknown): Window {
  const decision = parse(decisionWindowSchema, input);
  const startsUtcNs = BigInt(decision.notBeforeMs) * nsPerMillisecond;
  const expiresUtcNs = BigInt(decision.notAfterMs) * nsPerMillisecond;
  requireClock(startsUtcNs < expiresUtcNs && expiresUtcNs <= maxUtcNs);
  return { startsUtcNs, expiresUtcNs };
}

function requireWithin(interval: Interval, window: Window): void {
  requireClock(
    window.startsUtcNs <= interval.earliestUtcNs &&
      interval.latestUtcNs < window.expiresUtcNs,
  );
}

function overlaps(first: Interval, second: Interval): boolean {
  return (
    first.earliestUtcNs <= second.latestUtcNs &&
    second.earliestUtcNs <= first.latestUtcNs
  );
}

function projectToComparison(
  qualified: ReturnType<typeof qualify>,
  clockPolicy: SigningClockPolicy,
  capture: z.infer<typeof captureSchema>,
  checkedAtElapsedNs: bigint,
  comparisonPolicy: IssuerClockPolicy,
): Interval {
  const shortestElapsed = checkedAtElapsedNs - capture.latestElapsedNs;
  const longestElapsed = checkedAtElapsedNs - capture.earliestElapsedNs;
  requireClock(
    shortestElapsed >= 0n &&
      longestElapsed >= shortestElapsed &&
      longestElapsed < comparisonPolicy.maxObservationAgeNs,
  );

  const earliestAdvance =
    shortestElapsed -
    driftBound(shortestElapsed, comparisonPolicy.observerMaxDriftPpb);
  const latestAdvance =
    longestElapsed +
    driftBound(longestElapsed, comparisonPolicy.observerMaxDriftPpb);
  requireClock(latestAdvance < comparisonPolicy.maxObservationAgeNs);
  const referenceAge = qualified.referenceAgeUpperNs + latestAdvance;
  requireClock(referenceAge < clockPolicy.maxReferenceAgeNs);
  return boundedInterval(
    qualified.interval.earliestUtcNs + earliestAdvance,
    qualified.interval.latestUtcNs + latestAdvance,
    clockPolicy,
  );
}

/** Evaluate a fresh local reading for a control decision. */
export function checkControlClock(
  policyInput: unknown,
  sampleInput: unknown,
  decisionWindowInput: unknown,
): Interval {
  const policy = parse(policySchema, policyInput);
  const sample = parse(sampleSchema, sampleInput);
  const { interval } = qualify(policy, sample);
  requireWithin(interval, decisionWindow(decisionWindowInput));
  return interval;
}

/** Compare fresh service and issuer readings immediately before private use. */
export function checkIssuerClocks(
  policyInput: unknown,
  evidenceInput: unknown,
  decisionWindowInput: unknown,
  certificateWindowsInput: unknown,
): Readonly<{ service: Interval; issuer: Interval }> {
  const policy = parse(comparisonPolicySchema, policyInput);
  const evidence = parse(comparisonSchema, evidenceInput);
  const decision = decisionWindow(decisionWindowInput);
  requireClock(
    Array.isArray(certificateWindowsInput) &&
      certificateWindowsInput.length <= 8,
  );
  const certificates = parse(certificateWindowsSchema, certificateWindowsInput);
  requireClock(
    policy.service.clockId !== policy.issuer.clockId &&
      policy.service.referenceId === policy.issuer.referenceId &&
      evidence.observerId === policy.observerId &&
      evidence.observerContinuityId === policy.observerContinuityId,
  );

  const service = qualify(policy.service, evidence.service);
  const issuer = qualify(policy.issuer, evidence.issuer);
  const { serviceCapture, issuerCapture, checkedAtElapsedNs } = evidence;
  requireClock(
    policy.relation === "service-then-issuer"
      ? serviceCapture.latestElapsedNs <= issuerCapture.earliestElapsedNs
      : serviceCapture.earliestElapsedNs <= issuerCapture.latestElapsedNs &&
          issuerCapture.earliestElapsedNs <= serviceCapture.latestElapsedNs &&
          overlaps(service.interval, issuer.interval),
  );

  const serviceNow = projectToComparison(
    service,
    policy.service,
    serviceCapture,
    checkedAtElapsedNs,
    policy,
  );
  const issuerNow = projectToComparison(
    issuer,
    policy.issuer,
    issuerCapture,
    checkedAtElapsedNs,
    policy,
  );
  requireClock(overlaps(serviceNow, issuerNow));

  const windows = [
    decision,
    ...certificates.map((certificate) => ({
      startsUtcNs: certificate.notBeforeSeconds * nsPerSecond,
      expiresUtcNs: certificate.notAfterSeconds * nsPerSecond,
    })),
  ];
  for (const window of windows) {
    requireClock(window.startsUtcNs < window.expiresUtcNs);
    for (const interval of [
      service.interval,
      issuer.interval,
      serviceNow,
      issuerNow,
    ]) {
      requireWithin(interval, window);
    }
  }
  return Object.freeze({ service: serviceNow, issuer: issuerNow });
}
