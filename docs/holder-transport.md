# Private holder projection transport

The authenticated web server sends `POST /holder` on the worker's existing
loopback listener. T39 derives the selection from its trusted current company,
authenticated user and membership. Forward the same signed-in user's original
Supabase access token in `Authorization: Bearer <access token>`. Use
`Content-Type: application/json` and a strict UTF-8 JSON object with exactly
these five string fields. The values shown here are fictional.

```json
{
  "company_id": "10000000-0000-4000-8000-000000000001",
  "actor_id": "10000000-0000-4000-8000-000000000002",
  "membership_id": "10000000-0000-4000-8000-000000000003",
  "membership_updated_at": "2026-12-01T12:30:00.123456+00:00",
  "as_of": "2026-12-01"
}
```

Use lowercase UUIDs and preserve the grant's canonical UTC version byte for
byte. Its timestamp includes seconds, the `+00:00` offset and up to six
fractional digits with trailing zeroes removed. Use an inclusive, Gregorian
`YYYY-MM-DD` cutoff in years 0001 through 9999. Omit cookies, query parameters,
compression, trailers and `Expect`. The body limit is 1,024 bytes, including
chunked bodies. The worker resolves the stakeholder from the verified user
and that user's current self-mapping. No stakeholder, mapping, instrument or
projection field is accepted on the request.
[Membership versions](membership-versions.md)
[Holder mapping](holder-mapping.md)

The worker uses T99 to verify the forwarded bearer and read the exact company,
grant and bound ledger snapshot. The T38 calculation uses only that snapshot.
A verified holder can read their own positions with any workspace scope. T99
then verifies the same bearer again and confirms the exact grant, holder
binding and ledger revision with T96 before the route serializes the result.
The 25-second transport deadline includes body receipt, projection and response
delivery. The reader's ten-second ceiling also applies to its work. A client
disconnect cancels the upstream work through the request signal.
[T99 replay reader](holder-replay-reader.md) [T38 projection](holder-access.md)

## Response

HTTP 200 carries the T38 projection as a JSON object with at most 1,048,576
uncompressed UTF-8 bytes. The top-level fields and position shapes are:

| Field | Shape |
| --- | --- |
| `mappingId` | Confirmed T81 assignment UUID |
| `stakeholderId` | Confirmed posted stakeholder row UUID |
| `asOf` | Inclusive cutoff string echoed from `as_of` |
| `stakeholderOcfId` | The bound holder's OCF ID string |
| `stock` | Array of `securityId`, `stockClassId`, `shares`, and `vesting` |
| `awards` | Array of `securityId`, `stockClassId`, `kind`, `shares`, `vestedQuantity`, `unvestedQuantity`, `stoppedQuantity`, `exercisableQuantity`, `releasableQuantity`, and `expiresOn` |
| `pendingDeliveries` | Array of `securityId`, `stockClassId`, `shares`, and `settlesOn` |
| `warrants` | Array of `securityId`, `stockClassId`, and `shares` |
| `convertibles` | Array of `securityId` and `principal` with `amount` and `currency` |

All quantities are exact strings. Unavailable class IDs on awards, pending
deliveries and warrants, award expiry dates and warrant quantities are JSON
null. Stock vesting is null for an untracked lot, an object with
`kind: "unresolved"`, or an object with `kind: "resolved"`, `vestedQuantity` and
`unvestedQuantity`. Award kind is `"option"` or `"rsu"`. Dates use
`YYYY-MM-DD`. Apply context-appropriate encoding to OCF IDs. Position arrays
may be empty. Company totals, other holders, raw ledger data and document
references stay outside the response. The web adapter checks both UUIDs against
the same current self-mapping before and after the worker request. The worker
resolves the stakeholder OCF ID from that confirmed row. Keep all three
binding identifiers on the server.
[Web holder projection client](holder-projection-client.md)

Responses are uncached. Failures have empty bodies and the connection closes.
Discard partial or interrupted responses. The worker sends these fixed route
statuses:

| Status | Meaning |
| --- | --- |
| 400 | Invalid framing, JSON or selection |
| 401 | Missing, invalid, expired, anonymous or unverified bearer |
| 403 | Denied or mismatched user, company, grant or holder binding |
| 405 | Method unsupported, with `Allow: POST` |
| 413 | Request or projection exceeds its byte limit |
| 415 | Unsupported media type or encoding |
| 503 | Disabled route, invalid upstream data, failed confirmation, deadline or unavailable projection |

## Deployment

Use the existing server-only `VAULT_WORKER_ORIGIN` for T39. Use literal IPv4
loopback HTTP locally or the authenticated private TLS proxy described for the
Equity transport. Forward the original bearer and disable proxy caching,
redirects, retries, compression, and logging or capture of headers or bodies.
The worker adds no route logging or credentials. It uses the existing
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` for T99. Missing or invalid settings disable
holder reads. Apply the T99 database prerequisites before use.
[Private worker deployment](equity-transport.md#deployment)
[T99 configuration](holder-replay-reader.md#configuration-and-limits)

The worker uses the existing Node.js 24 runtime, Zod 4.6.7 (MIT) and
in-repository Equity code (AGPL-3.0-or-later). There are no new dependencies.
Production posting registration remains with T28.

## Document authority

T39 uses the T114 private worker contract for the service-only T108 checks on
exact vault instrument versions. Verify the same company, live caller, grant
and holder binding with independent authorization for that exact version before
showing a reference. Recheck the selection and authority around the existing M1
audited vault download and before delivery. Prior projections and holder OCF
IDs confer no document rights.
[T108 checks](tasks/M2/M2-T108-holder-instruments.md)
[T114 transport](tasks/M2/M2-T114-holder-document-transport.md)
[Vault download](vault-download.md)
