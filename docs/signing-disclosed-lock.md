# Lock a disclosed guest command

[Migration 05740](../supabase/migrations/20261201005740_signing_disclosed_guest_command_lock.sql)
adds the private invoker `lock_disclosed_signing_guest_command`. Use it for
an admitted [T230 request](signing-disclosed-requests.md) on the credential
worker's qualified Read Committed connection. Bind the tenant, HTTPS
origin, active proof generation and credential key version, verified flow
and session locators, authenticated workload principal, purpose, and live
workload and request deadlines in epoch milliseconds. Use the flow and
session locators parsed in worker custody. Supply one of these normalized
SQL selections from the admitted command.

| Command | Selection |
| --- | --- |
| Preview | `{"command":"preview","ordinal":1}` |
| Download | `{"command":"download","ordinal":1}` |
| Electronic consent | `{"command":"consent","version":1,"accepted":true}` |

Document ordinals run from 1 through 8 and refer to the recipient's
filtered review order. Each selection has exactly the listed members.
T230 owns the original wire spelling, order and duplicate-member checks.
Keep raw credentials, tab and command proofs, and the admitted request
in worker memory.

T206 takes the company lock first. T141 and T77 use the [T51 lock order](signing-contact-history.md#transaction-contract-for-the-signing-service)
for the exact applicable live memberships in ID order, including the send
administrator, reviewer, sealed assembler and any linked consent grants.
They recheck the full grant versions, current accounts, source access,
approved decision and applicable contact evidence. T206 then locks the
assignment and exact credential and flow rows and checks live revocation
and authority in later statements. The worker holds these locks through
the accepting transaction's commit. Retry contention with fresh live checks.

After the waits, the function resolves the single committed T224 disclosure
for the exact flow and session. It checks its authenticated login and
workload, assignment, review number and GUID, commitment, purpose, mode,
policy references, expiry, bound authority and session deadline. The
review's locked T10 head and count can advance after the original disclosure.
Both the current request deadline and the existing review, authority and
session deadlines are exclusive. The disclosure exchange's response deadline
applies to delivery of that notice.

The private projection includes these fields.

| Field | Contents |
| --- | --- |
| `locked` | The T206 current proof context and millisecond check time. |
| `access` | The T229 scope, exact approved expiry and fresh UTC database time with all six fractional digits. |
| `receipt` | The exact committed T229 `{ operationId, verifiers }` from the T224 audit. |
| `review` | The T224 scope for the current exact review, including commitment, policies and ordered recipient grants. |
| `journal` | The current T231 checkpoint with tenant, envelope, count and head. |
| `selection` | The normalized command and its resolved scope. |

A document selection adds `document` with the original review slot,
document ID, exact version ID and grant access. It also adds the exact
T71 normalized `rendition` with artifact purpose, resource and ciphertext
version IDs, frame digest and key version. Preview-only grants qualify
only for preview. Consent is limited to a signer with the reviewed
electronic consent policy and literal versioned acceptance. It carries
the complete ordered `documents` assigned to that signer. A committed
signature for the same assignment already bars consent at this boundary.

Use the projection as input to the worker's independent authorization.
Load the complete review and authoritative T04 row and commitment via the
qualified private read. Verify T79 and match the reviewed scope, assigned
versions and permissions to the SQL projection. Authenticate the full T10
prefix and exact T116 receipt pairs with T231 against the fresh checkpoint.
Require the corresponding eligible signer or viewer-only stage. For T229,
assemble `current` with the projected `locked` and `access` plus those
independently checked review and committed history inputs. Verify the
admitted T189-shaped request, selected T229 target and the exact projected
receipt, using the worker's trusted clock and cancellation signal.
[T229 proof verification](signing-guest-notice.md#next-command-proofs)

Before document access, qualify the complete T71 artifact set, authorize
the specific preview or download and check the exact resource binding in
the authorized processing lane. Pass the command, review, journal and
worker verdict to the applicable T88 protected preparation and accepting
transaction. Recheck live scope and exclusive deadlines after any waits
and through commit submission. The command then needs its own committed
access audit or explicit consent receipt on the original exchange before
releasing content or confirming consent. Confirm commit using the qualified
T113 connection. A signature has its own separate authorization,
confirmation and receipt. The lock function returns only private metadata
and changes no signing or credential history.
[T71 artifact handling](signing-reviewed-pdfs.md#required-check-before-use) ·
[T88 private transactions](signing-service.md#locked-guest-verification)

The private function uses fixed T87 contention, isolation and unavailable
diagnostics. Keep the typed bind, connection, logging and response
protections in force. Browser and shared service roles have no execute
grants. The existing T13, T120 and T189 key configuration applies.
The migration adds no settings or dependencies. The repository's
AGPL-3.0-or-later licence applies.
[T87 diagnostic controls](signing-sql-privacy.md#required-write-boundary)
