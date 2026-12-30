// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

const nsPerSecond = 1_000_000_000n;
const rateDenominator = 1_000_000_000n;
const nsPerMillisecond = 1_000_000n;
const maxUtcNs = 253_402_300_800n * nsPerSecond - 1n;
const maxElapsedNs = (1n << 64n) - 1n;
const maxUtcSeconds = maxUtcNs / nsPerSecond;
const minCertificateStartSeconds = -62_167_219_200n; // 0000-01-01T00:00:00Z
const maxDriftPpb = rateDenominator - 1n;
const maxCertificateWindows = 8;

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
  elapsedErrorNs: elapsedNs,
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
  comparisonCapture: captureSchema,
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
      notBeforeSeconds: z
        .bigint()
        .min(minCertificateStartSeconds)
        .max(maxUtcSeconds),
      notAfterSeconds: utcSeconds,
    }),
  )
  .min(1)
  .max(maxCertificateWindows);

export type SigningClockPolicy = Readonly<z.infer<typeof policySchema>>;
export type SigningClockSample = Readonly<z.infer<typeof sampleSchema>>;
export type IssuerClockPolicy = Readonly<
  z.infer<typeof comparisonPolicySchema>
>;
export type IssuerClockEvidence = Readonly<z.infer<typeof comparisonSchema>>;

type Capture = Readonly<z.infer<typeof captureSchema>>;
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

function maximumReferenceElapsed(reportedNs: bigint, ratePpb: bigint): bigint {
  const slowDenominator = rateDenominator - ratePpb;
  const roundedNumerator = reportedNs * rateDenominator + slowDenominator - 1n;
  return roundedNumerator / slowDenominator;
}

function elapsedCapture(reading: z.infer<typeof readingSchema>): Capture {
  const earliestElapsedNs = reading.elapsedNs - reading.elapsedErrorNs;
  const latestElapsedNs = reading.elapsedNs + reading.elapsedErrorNs;
  requireClock(earliestElapsedNs >= 0n && latestElapsedNs <= maxElapsedNs);
  return { earliestElapsedNs, latestElapsedNs };
}

function elapsedBetween(before: Capture, after: Capture, ratePpb: bigint) {
  requireClock(
    before.earliestElapsedNs <= before.latestElapsedNs &&
      after.earliestElapsedNs <= after.latestElapsedNs &&
      before.earliestElapsedNs <= after.latestElapsedNs,
  );

  // The adapter establishes order even when the measurement bounds overlap.
  const shortest = after.earliestElapsedNs - before.latestElapsedNs;
  const longest = after.latestElapsedNs - before.earliestElapsedNs;
  const nonnegativeShortest = shortest < 0n ? 0n : shortest;
  const fastDenominator = rateDenominator + ratePpb;
  return {
    minimumNs: (nonnegativeShortest * rateDenominator) / fastDenominator,
    maximumNs: maximumReferenceElapsed(longest, ratePpb),
  };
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
  const qualifiedCapture = elapsedCapture(qualified);
  const currentCapture = elapsedCapture(current);
  const elapsed = current.elapsedNs - qualified.elapsedNs;
  const monotonic = current.monotonicNs - qualified.monotonicNs;
  requireClock(
    qualified.clockId === policy.clockId &&
      current.clockId === policy.clockId &&
      qualified.continuityId === policy.continuityId &&
      current.continuityId === policy.continuityId &&
      sample.referenceId === policy.referenceId &&
      referenceObservedAtNs <= qualifiedCapture.earliestElapsedNs &&
      elapsed >= 0n &&
      monotonic >= 0n &&
      absolute(elapsed - monotonic) <= policy.maxCounterSkewNs &&
      current.utcNs >= qualified.utcNs,
  );

  const referenceAgeUpperNs = maximumReferenceElapsed(
    currentCapture.latestElapsedNs - referenceObservedAtNs,
    policy.maxDriftPpb,
  );
  requireClock(referenceAgeUpperNs < policy.maxReferenceAgeNs);
  const { minimumNs, maximumNs } = elapsedBetween(
    qualifiedCapture,
    currentCapture,
    policy.maxDriftPpb,
  );
  const relativeEarliest =
    qualified.utcNs + minimumNs - qualified.captureErrorNs;
  const relativeLatest = qualified.utcNs + maximumNs + qualified.captureErrorNs;
  const observedEarliest = current.utcNs - current.captureErrorNs;
  const observedLatest = current.utcNs + current.captureErrorNs;
  requireClock(
    relativeEarliest <= observedLatest && observedEarliest <= relativeLatest,
  );

  // The shared UTC correction cancels in the consistency check above.
  const projectedEarliest = relativeEarliest - sample.referenceErrorNs;
  const projectedLatest = relativeLatest + sample.referenceErrorNs;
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
  capture: Capture,
  comparisonCapture: Capture,
  comparisonPolicy: IssuerClockPolicy,
): Interval {
  const { minimumNs, maximumNs } = elapsedBetween(
    capture,
    comparisonCapture,
    comparisonPolicy.observerMaxDriftPpb,
  );
  requireClock(
    maximumNs < comparisonPolicy.maxObservationAgeNs &&
      qualified.referenceAgeUpperNs + maximumNs < clockPolicy.maxReferenceAgeNs,
  );
  return boundedInterval(
    qualified.interval.earliestUtcNs + minimumNs,
    qualified.interval.latestUtcNs + maximumNs,
    clockPolicy,
  );
}

function parseCertificateWindows(input: unknown) {
  try {
    if (!Array.isArray(input)) {
      denyClock();
    }
    const length = input.length;
    requireClock(
      Number.isInteger(length) &&
        length >= 1 &&
        length <= maxCertificateWindows,
    );
    return certificateWindowsSchema.parse(
      Array.from({ length }, (_, index): unknown => input[index]),
    );
  } catch {
    denyClock();
  }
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

function checkIssuerClockExchange(
  policy: IssuerClockPolicy,
  evidenceInput: unknown,
  decisionWindowInput: unknown,
  certificateWindowsInput: unknown,
) {
  const evidence = parse(comparisonSchema, evidenceInput);
  const decision = decisionWindow(decisionWindowInput);
  const certificates = parseCertificateWindows(certificateWindowsInput);
  requireClock(
    policy.service.clockId !== policy.issuer.clockId &&
      policy.service.referenceId === policy.issuer.referenceId &&
      evidence.observerId === policy.observerId &&
      evidence.observerContinuityId === policy.observerContinuityId,
  );

  const service = qualify(policy.service, evidence.service);
  const issuer = qualify(policy.issuer, evidence.issuer);
  const { serviceCapture, issuerCapture, comparisonCapture } = evidence;
  if (policy.relation === "service-then-issuer") {
    requireClock(
      serviceCapture.latestElapsedNs <= issuerCapture.earliestElapsedNs,
    );
    const elapsed = elapsedBetween(
      serviceCapture,
      issuerCapture,
      policy.observerMaxDriftPpb,
    );
    // The shared comparison instant cancels in the difference between captures.
    requireElapsedAgreement(service.interval, issuer.interval, elapsed);
  } else {
    requireClock(
      serviceCapture.earliestElapsedNs <= issuerCapture.latestElapsedNs &&
        issuerCapture.earliestElapsedNs <= serviceCapture.latestElapsedNs &&
        overlaps(service.interval, issuer.interval),
    );
  }

  const serviceNow = projectToComparison(
    service,
    policy.service,
    serviceCapture,
    comparisonCapture,
    policy,
  );
  const issuerNow = projectToComparison(
    issuer,
    policy.issuer,
    issuerCapture,
    comparisonCapture,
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
  return {
    evidence,
    captures: { service: service.interval, issuer: issuer.interval },
    intervals: Object.freeze({ service: serviceNow, issuer: issuerNow }),
  };
}

/** Compare fresh service and issuer readings immediately before private use. */
export function checkIssuerClocks(
  policyInput: unknown,
  evidenceInput: unknown,
  decisionWindowInput: unknown,
  certificateWindowsInput: unknown,
): Readonly<{ service: Interval; issuer: Interval }> {
  return checkIssuerClockExchange(
    parse(comparisonPolicySchema, policyInput),
    evidenceInput,
    decisionWindowInput,
    certificateWindowsInput,
  ).intervals;
}

function requireElapsedAgreement(
  before: Interval,
  after: Interval,
  { minimumNs, maximumNs }: ReturnType<typeof elapsedBetween>,
) {
  requireClock(
    minimumNs <= maximumNs &&
      after.earliestUtcNs - before.latestUtcNs <= maximumNs &&
      minimumNs <= after.latestUtcNs - before.earliestUtcNs,
  );
}

function intersection(first: Interval, second: Interval): Interval {
  return {
    earliestUtcNs:
      first.earliestUtcNs > second.earliestUtcNs
        ? first.earliestUtcNs
        : second.earliestUtcNs,
    latestUtcNs:
      first.latestUtcNs < second.latestUtcNs
        ? first.latestUtcNs
        : second.latestUtcNs,
  };
}

/** Check requalification and acceptance in the same qualified continuity epochs. */
export function checkIssuerClockSequence(
  policyInput: unknown,
  earlierInput: unknown,
  laterInput: unknown,
  decisionWindowInput: unknown,
  certificateWindowsInput: unknown,
) {
  const policy = parse(comparisonPolicySchema, policyInput);
  const earlier = checkIssuerClockExchange(
    policy,
    earlierInput,
    decisionWindowInput,
    certificateWindowsInput,
  );
  const later = checkIssuerClockExchange(
    policy,
    laterInput,
    decisionWindowInput,
    certificateWindowsInput,
  );
  const before = earlier.evidence;
  const after = later.evidence;
  const observerDrift = policy.observerMaxDriftPpb;

  for (const role of ["service", "issuer"] as const) {
    const priorReading = before[role].current;
    const freshReading = after[role].current;
    const elapsed = freshReading.elapsedNs - priorReading.elapsedNs;
    const monotonic = freshReading.monotonicNs - priorReading.monotonicNs;
    requireClock(
      elapsed >= 0n &&
        monotonic >= 0n &&
        absolute(elapsed - monotonic) <= policy[role].maxCounterSkewNs,
    );

    const capture = role === "service" ? "serviceCapture" : "issuerCapture";
    elapsedBetween(before.comparisonCapture, after[capture], observerDrift);
    const observer = elapsedBetween(
      before[capture],
      after[capture],
      observerDrift,
    );
    const local = elapsedBetween(
      elapsedCapture(priorReading),
      elapsedCapture(freshReading),
      policy[role].maxDriftPpb,
    );
    requireElapsedAgreement(earlier.captures[role], later.captures[role], {
      minimumNs:
        observer.minimumNs > local.minimumNs
          ? observer.minimumNs
          : local.minimumNs,
      maximumNs:
        observer.maximumNs < local.maximumNs
          ? observer.maximumNs
          : local.maximumNs,
    });
  }

  requireElapsedAgreement(
    intersection(earlier.intervals.service, earlier.intervals.issuer),
    intersection(later.intervals.service, later.intervals.issuer),
    elapsedBetween(
      before.comparisonCapture,
      after.comparisonCapture,
      observerDrift,
    ),
  );
  return Object.freeze({
    earlier: earlier.intervals,
    later: later.intervals,
    earlierIssuer: Object.freeze({
      utcNs: before.issuer.current.utcNs,
      interval: earlier.captures.issuer,
    }),
  });
}
