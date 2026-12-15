# Worker holder replay reader

The internal `createSupabaseHolderReplayReader(env)` factory in
`apps/worker/src/holder-replay/reader.ts` prepares an authorized snapshot for T38. Pass the
selected company UUID, actor UUID, membership UUID and exact UTC membership timestamp
from trusted server context. Supply the original caller's access token, the trusted projection
callback, and the request's abort signal. The same session can look up its own holder binding
with any workspace scope, including when the holder is a company administrator.

The reader verifies the bearer with Supabase Auth, matches its subject to the requested actor,
and requires current email confirmation and a non-anonymous user. It accepts a legacy bearer
that omits the anonymous claim and a bearer with the JSON boolean `false`. It uses that
bearer and the public key for the T81 lookup, with the verified user as both actor and recipient.
T81 verifies the exact membership and mapping. The worker passes only the verified subject and
the original anonymous flag, when present, to the T96 service RPCs. Each call binds the company,
recipient, grant UUID, grant timestamp, mapping UUID and posted stakeholder row UUID.
[T81 mapping](holder-mapping.md) and [T96 replay](holder-replay.md)

The worker reads up to 5,000 ordered OCF objects in 250-row pages. Every continuation carries
the original revision and count. The reader checks the full binding, offset, count, ordering
and final revision, and validates each unmodified payload against the pinned official OCF
schemas. The ledger must contain the bound stakeholder OCF ID as a unique stakeholder record.
The trusted callback receives the ordered payloads, the holder's OCF ID and the operation's
abort signal. Keep the payloads and intermediate replay inside the callback. Return only the
restricted holder projection. The reader verifies the same bearer again after projection,
then confirms the exact binding and ledger revision and count with T96 before releasing the
callback result. The final authority check holds at the database confirmation boundary.
Continue to apply independent authorization for document access.

## Configuration and limits

The factory uses `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` and returns null for invalid configuration. Use a bare HTTPS
origin or explicit IPv4 loopback HTTP. The public key can be the existing anon JWT or
a Supabase publishable key. The service credential uses the existing HS256 service-role JWT
and is sent only to the two T96 operations. Auth, mapping and both replay operations connect
directly to the configured origin even when process-wide HTTP proxying is enabled. Requests
are uncached and reject redirects. Use PostgREST's normal commit mode for confirmation.

The ten-second deadline covers Auth, paging, validation, projection and confirmation. The
reader caps Auth responses at 64 KiB, mapping and confirmation responses at 4 KiB, and
all page bodies together at 16 MiB. Each page also obeys the existing bounded Equity scalar
decoder limit. Cancellation, a changed or denied snapshot and malformed responses reject the
whole operation. Errors carry fixed messages and codes. The reader emits no logs.

Apply T81, T88 and T96 before use. The reader uses existing Node.js 24 and Zod 4.6.7 (MIT),
and the pinned OCF validator through the existing Equity package. The application code is
AGPL-3.0-or-later. There are no new dependencies or configuration settings.
