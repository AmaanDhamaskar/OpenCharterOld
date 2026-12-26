# 0030 Canonical signing event chain

| Field  | Value                                          |
| ------ | ---------------------------------------------- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T06 review](../reviews/tasks/M4-T06.md) |
| Task   | [M4-T06](../tasks/M4/M4-T06-event-chain.md)    |

## Context

The signing service needs reproducible evidence for signing and viewer-only delivery.
The journal and certificate export must agree on exact bytes in Node and PostgreSQL.
[Signing authority and content boundaries](0027-signing-boundaries.md) describes the
authority, privacy and storage controls around these events.

## Decision

Version 1 is a closed flat JSON object. All fields are required. Canonical bytes
are UTF-8 without a byte-order mark, whitespace or trailing newline. Serialize
exactly these keys in this order, independently of their order in the input.

| Field              | Canonical value                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `version`          | Integer `1`.                                                                                              |
| `companyId`        | Lowercase hyphenated UUID of the tenant.                                                                  |
| `envelopeId`       | Lowercase hyphenated UUID of the envelope.                                                                |
| `reviewRevisionId` | Lowercase hyphenated UUID of the immutable review revision.                                               |
| `sequence`         | Decimal integer from 1 through 2,147,483,647, without padding or exponent notation.                       |
| `occurredAt`       | Trusted UTC instant as `YYYY-MM-DDTHH:mm:ss.sssZ`, Gregorian AD years 0001 through 9999, at milliseconds. |
| `type`             | An event name from the closed list below.                                                                 |
| `principalKind`    | `member`, `recipient` or `service`.                                                                       |
| `principalId`      | Lowercase hyphenated UUID of the corresponding member, recipient assignment or service principal.         |
| `sourceCommitment` | Lowercase 64-character SHA-256 hex commitment to the exact protected source used by the operation.        |
| `evidenceId`       | Lowercase hyphenated UUID of the exact immutable protected evidence record.                               |
| `previousDigest`   | Lowercase 64-character SHA-256 hex of the entire preceding canonical event.                               |

Event names are `send_authorized`, `sent`, `delivery_accepted`, `delivered`,
`delivery_failed`, `delivery_unknown`, `verified`, `viewed`, `downloaded`,
`consented`, `signed`, `candidate_viewed`, `candidate_confirmed`, `seal_authorized`,
`seal_issued`, `completed`, `exported`, `permission_changed`, `revoked`, `expired`,
`cancelled` and `failed`. These are evidence types. The operation that creates
the event is responsible for checking lifecycle eligibility and authenticating
the corresponding principal.

Use the fixed ASCII identifier, event and digest alphabets. Each string is quoted
with JSON double quotes and has no characters that need escaping. Reject date-only
strings, offsets, leap seconds, normalization of invalid dates and precision beyond
milliseconds. PostgreSQL writers should pick a trusted instant with millisecond
precision before hashing and store that same instant. Keep order by sequence to
allow legitimate differences in observed clock times.

Hash the full canonical event with platform SHA-256. The first event has sequence
1 and a `previousDigest` of 64 ASCII zeroes. Each later event stores its
predecessor's digest. The current digest is computed from the complete record
and kept outside the record itself. A later reviewed revision can add events to
the envelope while older events keep their original revision bindings.

## Verification and privacy

The verifier requires a nonempty chain and a trusted company ID, envelope ID,
head digest and event count. It checks the canonical shape, exact scope,
contiguous sequence, predecessor links and final digest. An empty journal can
use the genesis digest and a zero count as storage state. The certificate
verifier requires recorded evidence.

Obtain the expected head and count from an authoritative checkpoint or authenticated
certificate evidence that is independent of the presented chain. A truncated chain
can have valid internal links. A replacement chain can recompute every link and
carry its own matching head and count. Using a checkpoint captured before the
change detects either case. Export an exact prefix when a certificate anchors that
prefix and later events exist. Verification establishes that the bytes match
the checkpoint. Authenticity of the checkpoint, recipient identity, authority,
document coverage and certificate trust require their own checks.

Record only opaque IDs, commitments and necessary event metadata in the chain.
Use the source commitment pinned by the authorized operation and keep it scoped
with the journal. Keep recipient addresses, IP and provenance details, field values,
credentials and PDF bytes in the applicable protected channels. Use immutable,
authenticated encrypted evidence records for the private detail referenced by
`evidenceId`. The chain format and verifier emit no logs. Bound the size of any
serialized input before decoding it for verification.

## Portable vectors

The first vector is a committed send with a genesis predecessor. The second is
a verified recipient view with the first event's digest as its predecessor.
The exact JSON literals provide reference bytes for independent SHA-256
implementations. The query compares both canonical projections with those
bytes and emits their digests. With the nondefault session settings below,
both `bytes_match` and `digest_matches` should be true for both rows.

```sql
BEGIN;
SET LOCAL TIME ZONE 'Pacific/Auckland';
SET LOCAL DateStyle TO 'SQL, DMY';

WITH first_vector AS (
  SELECT $json${"version":1,"companyId":"7a000000-0000-4000-8000-000000000001","envelopeId":"7a000000-0000-4000-8000-000000000002","reviewRevisionId":"7a000000-0000-4000-8000-000000000003","sequence":1,"occurredAt":"2024-02-29T03:04:05.006Z","type":"sent","principalKind":"service","principalId":"7a000000-0000-4000-8000-000000000004","sourceCommitment":"abababababababababababababababababababababababababababababababab","evidenceId":"7a000000-0000-4000-8000-000000000005","previousDigest":"0000000000000000000000000000000000000000000000000000000000000000"}$json$ AS bytes
), expected AS (
  SELECT
    bytes AS first_bytes,
    encode(sha256(convert_to(bytes, 'UTF8')), 'hex') AS first_digest
  FROM first_vector
), input AS (
  SELECT
    '7a000000-0000-4000-8000-000000000001'::uuid AS company_id,
    '7a000000-0000-4000-8000-000000000002'::uuid AS envelope_id,
    '7a000000-0000-4000-8000-000000000003'::uuid AS review_revision_id,
    event.*
  FROM expected
  CROSS JOIN LATERAL (VALUES
    (1, '2024-02-29T03:04:05.006Z'::timestamptz, 'sent', 'service',
      '7a000000-0000-4000-8000-000000000004'::uuid, repeat('ab', 32),
      '7a000000-0000-4000-8000-000000000005'::uuid, repeat('0', 64), first_bytes),
    (2, '2024-02-29T03:04:06.070Z'::timestamptz, 'viewed', 'recipient',
      '7a000000-0000-4000-8000-000000000006'::uuid, repeat('cd', 32),
      '7a000000-0000-4000-8000-000000000007'::uuid, first_digest,
      $json${"version":1,"companyId":"7a000000-0000-4000-8000-000000000001","envelopeId":"7a000000-0000-4000-8000-000000000002","reviewRevisionId":"7a000000-0000-4000-8000-000000000003","sequence":2,"occurredAt":"2024-02-29T03:04:06.070Z","type":"viewed","principalKind":"recipient","principalId":"7a000000-0000-4000-8000-000000000006","sourceCommitment":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","evidenceId":"7a000000-0000-4000-8000-000000000007","previousDigest":"$json$
        || first_digest || '"}')
  ) AS event(seq, occurred_at, event_type, principal_kind, principal_id,
             source_commitment, evidence_id, previous_digest, expected_bytes)
), encoded AS (
  SELECT seq, expected_bytes,
    format(
      '{"version":1,"companyId":"%s","envelopeId":"%s","reviewRevisionId":"%s",'
      || '"sequence":%s,"occurredAt":"%s","type":"%s","principalKind":"%s",'
      || '"principalId":"%s","sourceCommitment":"%s","evidenceId":"%s","previousDigest":"%s"}',
      company_id, envelope_id, review_revision_id, seq,
      to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      event_type, principal_kind, principal_id, source_commitment, evidence_id,
      previous_digest
    ) AS canonical
  FROM input
)
SELECT
  seq,
  convert_to(canonical, 'UTF8') = convert_to(expected_bytes, 'UTF8') AS bytes_match,
  sha256(convert_to(canonical, 'UTF8'))
    = sha256(convert_to(expected_bytes, 'UTF8')) AS digest_matches,
  encode(sha256(convert_to(canonical, 'UTF8')), 'hex') AS event_digest
FROM encoded
ORDER BY seq;
ROLLBACK;
```

The fixed template is suitable for validated rows only. Check database
constraints and canonical input representations before formatting text fields.
A `jsonb` object can carry values, then the fixed projection determines order,
punctuation and UTF-8 bytes independently of its text output.

## Consequences

The internal Node module uses the platform `node:crypto` SHA-256 implementation
and existing Zod dependency. There are no new runtime settings, dependencies
or licence changes. Journal persistence, serialized append, authority resolution,
checkpoint capture and certificate issuance belong to their integrating tasks.
