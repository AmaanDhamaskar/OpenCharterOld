# Signing clock qualification

The internal checks in `packages/signing/src/activation/clock-bounds.ts` evaluate a qualified
deployment clock before accepting an owner decision or using the document seal key. Keep the
qualification policy in deployment custody independent of clock samples, approval records and
requests. A failure returns the fixed error `Signing clock denied.` without times or other
diagnostics. The checks acquire no time, configuration, authorization or key material.
[Activation contract](signing-activation.md) · [Owner record](signing-owner-record.md)

## Local clock evidence

Supply one reference observation and two readings from the trusted adapter. Each reading has a
configured clock identity and live continuity identity, a corrected UTC reading, a
suspend-inclusive elapsed counter and an independent monotonic counter that excludes suspension.
Every quantity is a `bigint` in integer nanoseconds except the drift rate in integer parts per
billion. UTC is Unix time from 1970 through the last nanosecond of year 9999. Counter inputs
range from zero through the largest unsigned 64-bit integer. Readings captured under different
clock or continuity identities cannot qualify together.

Capture the reference and wall-clock measurements against the same local elapsed counter. Supply
`referenceObservedAtNs` as the earliest possible elapsed instant of the reference observation,
including counter resolution and sampling uncertainty. Supply a conservative UTC error bound
through qualification, including upstream precision, offset estimation, transfer delay and drift
since the observation. Apply the same qualified correction to both wall-clock readings.

For each reading, supply `elapsedErrorNs` as an outward-rounded bound on the distance between
the reported counter value and the counter coordinate of the UTC capture. Include counter
resolution and sampling skew, even when adjacent counter reports are equal. Use
`captureErrorNs` for uncertainty in the UTC measurement, including wall-clock resolution.
Measure the skew between the local elapsed and monotonic counters independently. The current UTC
interval covers the reference projection and the current UTC capture interval. Local reference
age uses the earliest reference observation and the latest possible counter coordinate of the
current reading.

The drift policy bounds the fractional change in the counter per unit of reference elapsed time.
For nonnegative reported duration `E` and a rate bound `r` in parts per billion, the fast-counter
elapsed bound is `floor(E × 10⁹ / (10⁹ + r))` and the slow-counter elapsed bound is
`ceil(E × 10⁹ / (10⁹ − r))`. Apply them to the shortest and longest possible counter durations,
respectively. When ordered captures have overlapping measurement bounds, the shortest duration
is zero. The policy also specifies the maximum reference age, uncertainty (half of the allowed
interval width) and counter skew. A reference whose age can reach the configured limit has expired.

The adapter must detect and invalidate evidence on UTC steps, clock-source changes, boot,
counter reset or rollover, host suspension and loss of reference health. Maintain continuity
state across adjacent observations so a forward step that offsets an earlier backward step still
invalidates the evidence. Monitor the suspend-inclusive counter against the suspend-excluding
counter and use deployment-qualified suspend and resume signals. Counter read skew must be
measured separately from suspension. Use a new continuity identity and obtain a fresh reference
after any discontinuity. A point-in-time comparison can detect inconsistent evidence inside an
epoch. The adapter supplies the trusted continuity guarantee for that epoch.

## Service and issuer comparison

Use an authenticated, operation-bound exchange. The trusted observer brackets each exact
remote reading on its own suspend-inclusive elapsed counter, for example by capturing locally
before dispatch and after receipt of the matching fresh response. Include measurement
uncertainty in both brackets. After both readings are complete, bound the comparison instant
with `comparisonCapture.earliestElapsedNs` and `comparisonCapture.latestElapsedNs`. Use
outward-rounded counter coordinates that include tick resolution and sampling skew for each
endpoint. Equal counter reports can still cover a nonzero elapsed duration. Supply all three
brackets in one qualified observer epoch. Bind readings to the current operation, roles and
challenge, and reject replays or responses generated outside their brackets. The service and
issuer use distinct independently configured clock identities and the same approved reference
identity. Their local monotonic origins can differ. The observer uses separately configured
identity, continuity, drift and maximum observation age. Any observer discontinuity invalidates
all three brackets.

Select the relation for the operation independently of responses. For a sequential exchange,
the service bracket must end by the issuer bracket's start. The possible issuer-minus-service
UTC difference must overlap the elapsed-time bounds between the two captures. Compute those elapsed
bounds from the capture brackets and the observer's drift bound. Checking the difference directly
prevents uncertainty in the shared comparison instant from masking contradictory evidence. For
expected overlap, require both bracket overlap and overlapping UTC readings, including when one
bracket encloses the other.

Advance each UTC interval to the comparison instant using both its capture bracket and the
comparison bracket, with the observer's reference-relative drift bound. Add the largest
possible advance to the local upper reference age. Reject stale observations, reference
expiry, excessive uncertainty or disjoint projected intervals. Keep each interval separate
so agreement cannot trim an uncertain edge into an authorization window.

## Authorization boundaries

A decision window is the two canonical UTC millisecond strings from the independently verified
owner record. Convert them exactly to nanoseconds. For private use, supply the exact qualified
leaf-to-root certificate path as one to eight validity windows in integer UTC epoch seconds.
Certificate starts can range from `0000-01-01T00:00:00Z` (`-62167219200` seconds) through
`9999-12-31T23:59:59Z` (`253402300799` seconds), the four-digit year range supported by the
[pinned OpenSSL ASN.1 time parser](https://github.com/openssl/openssl/blob/openssl-3.5.10/doc/man3/ASN1_TIME_set.pod).
In the proleptic Gregorian calendar, the lower bound is 719,528 days before the Unix epoch
and the upper bound is one second before the start of year 10000. Certificate expiries,
clock readings and owner decision times remain nonnegative.

The integration must bind the windows to the verified certificate set and supply every path
member. Require each closed uncertainty interval, both at capture and at comparison, to fit
inside the decision window and all certificate windows. Starts are inclusive and expiry is
exclusive, including X.509 expiry under this project's native suitability policy. Use the
control-only check for decisions with no private operation. Recheck current evidence under the
applicable admission and locks before acceptance, and acquire fresh comparison evidence at
each private-use boundary.
[Certificate policy](signing-certificates.md#check-seal-eligibility) · [CMS profile](signing-cms.md)

Use separately qualified primary timestamps for acceptance and signing events, preserve the
recorded owner decision time verbatim, and keep CMS signing time from the issuer. These
deployment timestamps carry no external timestamp trust.

## Deployment evidence

1. Identify and approve the actual clock sources, time reference, clock adapter, authenticated
   observer and host configurations for the offline console, primary, control service and
   issuer. Record the clock APIs, units, counter behavior, resolutions, identity bindings
   and observed reference age. Measure errors against the approved reference and substantiate
   limits with representative sampling, load, network delays and supported host configurations.
2. Record measured transfer uncertainty, counter and UTC measurement bounds, worst-case
   reference-relative rate error and counter skew. Justify the deployment policy limits for
   uncertainty, drift, freshness and comparison age. Reproduce cases with delayed and interleaved
   replies, expired reference or certificates, clock steps, restart, suspend and resume. Verify
   the gate denies under real host conditions using disposable inputs, including expiry within a
   single observed counter tick between capture and private use.
3. Have the deployment owner review the measurements and policy before enabling use. At
   process start and before each gated operation check the live epoch, reference health,
   policy and bounds. Requalify after drift beyond the accepted limits, reference loss,
   discontinuity, or any hosting, clock configuration, runtime or adapter change. Keep
   the gate closed while required evidence is missing or expired.

This module adds no runtime configuration, dependencies or licence changes.
