# 0034 Scope guest invitations, codes and sessions

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T13 review](../reviews/tasks/M4-T13.md) |
| Task | [M4-T13](../tasks/M4/M4-T13-guest-credentials.md) |

[ADR 0027](0027-signing-boundaries.md) defines guest access. [ADR 0033](0033-sealed-finalization.md)
requires separate verification for each sealed final confirmation attempt.

## Scope and authentication

The worker uses one exact scope with canonical lower-case UUIDs for the company, envelope,
immutable review revision and recipient assignment. The purpose is `sign`, `view` or
`final-confirmation`. Only `final-confirmation` includes an attempt UUID. The attempt must
identify the pinned candidate manifest and certificate assignment. Replacing either requires a
new attempt and fresh credentials for each signer. The invitation carries opaque scope only.
It includes no email address, signer name, document title or content.

Version 1 invitations carry dotted, canonical fields in the order prefix `gi1`, key version,
company, envelope, review revision, assignment, purpose, attempt (or a single hyphen),
expiry (integer UTC milliseconds), a 256-bit random nonce and an HMAC-SHA-256 tag. Generate
each nonce independently with Node's `randomBytes`. Encode nonces, tags and verifiers as
canonical unpadded base64url. Use HMAC-SHA-256 with separate domain labels for invitation
authentication, stored invitation verification, email code verification and session verification.
Include the format and key versions in each MAC input. Compare fixed 32-byte authenticators
with `timingSafeEqual`. Verify using trusted server time. Credentials expire at their stated
expiry instant.

Before any database lookup, verify the invitation's format, signature, expiry, configured
company and expected purpose. The server chooses the company and allowed purpose independently
of the invitation. Use only the verified envelope, review, assignment, purpose and attempt
and the separately derived keyed verifier in the tenant-qualified lookup. Compare that scope
to the exact live records. Recheck grants, stage, release policy, expiry, revocation and any
required director contact version. Apply this contract on the private POST, with the neutral
landing and fragment handling in [the signing flow](../signing.md#guest-credentials-and-evidence-privacy).

## Code and session integration

Atomically consume the invitation and create its challenge. The code is an independent
eight-digit string generated with unbiased Node `randomInt` and zero padding. Cap its lifetime
at ten minutes. Bind its verifier to the invitation verifier, exact scope, challenge UUID
and expiry. Send to the currently approved mailbox only. A resend replaces the challenge
with a new UUID and code and atomically invalidates the prior challenge. Rate-limit challenge
issuance and attempts across invitation replacement by tenant and assignment. Also limit
ingress and cap each challenge at five failed attempts. Increment counters and consume the
successful challenge atomically with session creation to prevent concurrent replays.

A session has a fresh 256-bit secret and an independent UUID locator in the `gs1` format.
The UUID is only a selector. Use it with independently configured company scope to retrieve
a record. Verify its keyed verifier against the exact session scope, challenge UUID, expiry,
locator and secret. Cap the session lifetime at fifteen minutes. At creation bound the
lifetime by the eligible assignment, envelope and any attempt expiry. Use fresh credentials
for each successful verification. When replacing a session, atomically invalidate the prior
session being replaced and install a fresh locator and verifier. Never recover a session by
replaying its invitation or challenge. Verify live grant and revocation state at each use.
Revoke affected invitations, challenges and sessions when the assignment, authorization or
attempt loses eligibility. Append the required audit before any protected release.

Persist only the keyed verifiers and the metadata needed for scope, lookup, expiry and
consumption. Keep bearer credentials and codes in transient delivery or verification paths.
Use secure, HTTP-only, same-site session cookies and CSRF protection. Return a generic failure
on unavailable or invalid credentials. Exclude credentials, verifiers and recipient identity
from errors, logs and traces.

## Configuration and rotation

Load `APP_SIGNING_GUEST_KEY` only in the worker's credential service. Provision 32 random bytes
encoded as canonical base64 through the deployment's secret store. Use a dedicated key outside
the database and separate from `APP_ENCRYPTION_KEY` and all signing or provider keys. The key
loader pins one positive integer key version, initially 1. Coordinate version and key changes
across workers. Stop using the previous version when rotating the key. Outstanding credentials
require reissue after fresh authorization checks. Keep issued credentials out of diagnostic data
during rotation and incident response.

The primitives use Node's built-in cryptography and the existing Zod dependency.
This decision adds no dependencies or licence changes.
