# Freeze standard signing inputs

The private standard finalizer reserves one preparation for the current
fully signed T79 review. It supports standard signing with no link or with
the exact T56 Governance consent link. The accepting operation checks the
current T95 send decision and its journal event. It requires one exact
T234 consent and T249 signature for each assignment, with the original
verified flow, confirmation and protected evidence. Sealed signing,
secure send and Equity links require their own contracts.

The T51 company lock comes first. The operation locks the union of exact
membership rows in ID order and rechecks their versions. It locks the
authority accounts, then uses T77 and T56 for the current review, approval,
director appointments, contact versions and source bindings. It reads both
locked appointments’ inclusive terms and requires both to cover the
current civil date in the applicable jurisdiction. It checks the T71 slot set
and compares its immutable artifact identities and frame digests to the
independent T79 verification. Opening frames and preparing PDFs take place
outside these locks.

## Verify and reserve

An independently authorized verifier reloads the reviewed inputs, T10
checkpoint and journal, and T116 receipt history. It verifies T79 and
T231 against those records. It binds the resulting review, send operation,
exact journal prefix, signature pairs and ordered artifact inventory to
the target login, execution role, backend, transaction, static SQL statement
and exact `bytea` parameter. The verifier commits that private proof using
its separate privilege. A stale snapshot or an altered statement or bind
fails during the accepting operation's locked recheck. For a Governance
link, the verifier resolves the applicable IANA time zone from its trusted
jurisdiction context and records it on the scoped proof. Unlinked reviews
omit the zone. The SQL executor uses its own clock and derives the civil
date in the recorded zone.

Send a bounded UTF-8 JSON frame as the single binary `bytea` parameter.
The private caller derives the company, envelope and review from the
approved work scope. It supplies a new UUIDv4 operation ID distinct from the
approved send operation ID, a fresh 32-byte CSPRNG nonce encoded as lowercase
hex, and the authenticated deployment, service and version identities. The
workload, commit and attempt deadlines are integer Unix milliseconds. At acceptance, the proof must be less than
five seconds old and the commit deadline at most five seconds ahead.
The attempt expires within 15 minutes of issue and within the reviewed
and workload deadlines. For Governance, the first instant outside either
director's inclusive term caps both deadlines. Deployment qualification owns
the live workload identity, deadline source and trusted jurisdiction
resolution. Evidence includes both database principals
and the accepting backend and transaction.

The immutable freeze row records the candidate preparation scope and its
private access audit together. Its review number is the fence. Competing
transactions serialize on the company and only one can commit a freeze for
the exact review. The reservation consumes that review's preparation
opportunity. If it expires, a subsequent preparation needs a fresh
eligible review and decision. The exact operation and nonce cannot reserve
another attempt. A rollback leaves the review available for a fresh
physical transaction and independent proof.

Apply T87 diagnostics and T113 commit confirmation to the whole exchange.
The accepting executor checks protected rows and writes the freeze under
the original locks. The deferred T266-style guard checks the physical
login, backend, transaction, exclusive commit deadline and frozen civil term
when the original login commits. The driver releases the tentative result to the
private finalizer only after it confirms commit. The result contains the
T251 freeze coordinates and fence. On an unknown commit, retain the
original operation identity for scoped durable resolution.

## Use the fence

A later private executor command checks the exact committed attempt,
operation, fence, workload and roles under fresh locks before authorizing
work at either side of artifact processing. It uses the frozen count and
head and rechecks the immutable pairs and inventory at that checkpoint.
For Governance, the workload supplies the independently resolved jurisdiction
zone, which must match the attested zone. The operation rechecks both terms
under the original appointment lock order and uses the server clock in
that zone. Later journal entries leave the frozen prefix intact. Expiry,
review retirement, contact replacement or stale authority closes further
use of the fence.
Each later accepting write owns its terminal checks and commit confirmation.

The attempt is for private standard candidate preparation. The Governance
approval stays pending. Issuance requires a distinct current human sealing
decision on the full checked [T251 manifest](signing-standard-manifest.md).
Certificate operations, Governance closure and publication each require
their own authorization.

## Qualification

The isolated invitation-claims suite runs two committed T253 director
journeys on the pinned network-free PostgreSQL 17 runner. It uses a finalizer
login and definer distinct from the guest lane and a separate verifier
connection. Fixtures send synthetic data in an extended-protocol bind.
Deployment qualification still covers the production binary driver and
diagnostic sinks. The suite checks partial signature history, crossed proof
bindings, one-winner contention, rollback and deferred deadlines, inclusive
term boundaries, term and zone denials, send-operation collisions, authority
and contact changes, supersession, replay and prefix preservation. The populated
privilege and forced-RLS controls run in a separate rollback-only block.

A third committed director journey runs after those controls. Its review
remains valid past a virtual UTC midnight. The second director's inclusive
term ends the previous day, and the first director's term ends one day later.
Both requested deadlines extend past that midnight. The test verifies that
both stored deadlines equal midnight, that COMMIT at midnight rolls back the
reservation, and that a separately committed fence works one millisecond
before midnight and fails at midnight. The fixture sets the clock only for
proof stamping, reservation, COMMIT and fence use in its disposable database
sessions. The original journeys and deployed migration use PostgreSQL's clock.

There are no new deployment settings, grants or dependencies. The existing
AGPL-3.0-or-later licence applies.
