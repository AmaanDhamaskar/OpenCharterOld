# Private member bearer verification

The mTLS member route must authenticate the allowed broker certificate and
supply the user and session IDs it bound independently to the verified cookie
session. Strip browser identity inputs before that handoff. The private
worker verifier takes that broker evidence and the exact bearer as a single
snapshot. The broker separately resolves the selected company from verified
workspace state. [T88 service boundary](signing-service.md#request-and-authority-boundaries) ·
[T109 deployment](signing-deployment.md)

The trusted deployment supplies a canonical HTTPS Supabase origin, the exact
issuer URI on that origin and the project's public API key. Before creating
the transport, the worker requires an `sb_publishable_` key or a canonical
legacy HS256 JWT with an unambiguous `role: "anon"` claim. Other key types
close admission before any request. The configured gateway checks the key's
validity.
[Supabase API key types](https://supabase.com/docs/guides/getting-started/api-keys#key-types) ·
[Self-hosted legacy keys](https://supabase.com/docs/guides/self-hosting/self-hosted-auth-keys)

The fixed destination is `GET /auth/v1/user` on that origin. The adapter
follows the pinned `auth-js` 2.120.0 `getUser(jwt)` request contract and reads
the direct user object returned by Auth v2.200.0. It sends the same bearer
once with the configured `apikey` through the existing standalone verified
Supabase transport. TLS, redirects and network diagnostic checks use that transport.
A lookup has a five-second deadline covering the body and honors cancellation.
[Client contract](https://github.com/supabase/supabase-js/blob/v2.120.0/packages/core/auth-js/src/GoTrueClient.ts) ·
[Pinned Auth handler](https://github.com/supabase/auth/blob/v2.200.0/internal/api/user.go) ·
[Verified transport](../packages/core/src/verified-supabase-fetch.ts)

The worker requires a 200 JSON reply of at most 64 KiB with the Auth user ID,
the authenticated audience and role, and an explicit non-anonymous status.
Auth verifies the submitted bearer and looks up the referenced user and
session. The worker then checks the same token's exact configured issuer,
single authenticated audience, authenticated role, and canonical nonzero
UUIDs against the verified user and the broker's user and session. A JWT
anonymous claim, when present, must be false. Compact base64url must be
canonical and within 16 KiB. The bounded JSON scan rejects duplicate keys,
including escaped equivalents, and ambiguous spellings of protected fields.
Present NumericDates use up to ten decimal digits in Unix seconds. The
worker checks optional `iat` and `nbf` and samples fresh time to require
strictly unexpired `exp`. Every failure returns the same empty result.
[Auth bearer verification](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go#L149-L195)

The frozen result contains the user ID, session ID, token expiry and optional
not-before time in Unix milliseconds. Convert the times to finite timestamps
before passing them to the private transaction. The transaction must still
check the active T135 profile generation and use T111 to lock and check the
exact session, owner, account, revocation and deadlines under the selected
company's current membership. Apply the operation's own authority and commit
checks before any effect or release. Activation and the qualified route and
database composition are deployment work.
[T88 member profile](signing-service.md#member-session-profile) ·
[T111 eligibility](signing-member-revocation.md#checking-member-eligibility) ·
[T135 activation](signing-auth-generation.md)

The tests use synthetic transport replies and fixture identities. Code and
documentation use the repository's AGPL-3.0-or-later licence. This task adds
zero dependencies or runtime settings.
