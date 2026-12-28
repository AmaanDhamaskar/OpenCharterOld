# Qualified Auth generations for member signing

Migration 05500 adds private, tenant-scoped evidence for the
[T88 member session profile](signing-service.md#member-session-profile).
An unprovisioned company has no active generation. A generation records a
provisioner's attestation of the compatible deployment. PostgreSQL can
compare the expected evidence and serialize changes to it. Independent
deployment verification establishes what the external Auth instances
actually run.

## Evidence and transitions

The provisioner records the company, positive generation number, exact
release `v2.200.0` and these five separate 32-byte commitments.

| Commitment               | What the provisioner verifies                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Deployment               | The exact single signing deployment and its approved Auth routing and instance inventory.                        |
| Auth build               | The immutable artifact digest of the exact qualified Auth v2.200.0 build. A version label alone is insufficient. |
| Effective session policy | The pinned supported policy and agreement on the effective settings at every instance.                           |
| Issuer                   | The exact configured Auth issuer that the broker and worker verify.                                              |
| Database                 | The exact qualified primary database identity used by Auth and by the signing transactions.                      |

The effective session policy explicitly attests that timebox, inactivity
timeout and low-AAL timeout are unset and single-session enforcement is
false. The check requires a matching commitment for each field and the
pinned version. Missing, incompatible, stale or mixed evidence fails closed.
To produce matching commitments, the provisioner and deployment startup
verification must use the same versioned, domain-separated encoding of the
verified identity evidence. Hand off the exact typed commitments through
the qualified deployment configuration. Look up and compare the underlying
issuer and database identity through trusted configuration and infrastructure
evidence. Store only the commitments and bounded assertions in PostgreSQL.
Credentials, URLs, user identifiers and free-form configuration are excluded
from the row. A commitment by itself provides no evidence about an Auth
instance, workload or configuration the provisioner has failed to verify.
[Pinned Auth settings](https://github.com/supabase/auth/blob/v2.200.0/internal/conf/configuration.go#L267-L287) ·
[Deployment qualification](signing-deployment.md)

The provisioner records generation 1 with
`opencharter_private.record_signing_auth_generation` in Read Committed.
The database stamps its activation time. Disable the exact active generation
with `opencharter_private.disable_signing_auth_generation`. This single
transition records primary database time after it obtains the write lock.
A replacement requires the disabled predecessor in the same company and
the next consecutive number. The primary key prevents replacement of a
historical row, and the partial unique index permits one active generation
per company. Changes to identity, other updates and deletion are rejected
by the history guards. Backward clock movement that prevents recording a
disable must keep admission closed until the transition is confirmed.

## Transaction order

At startup, compare the independently qualified, configured company
generation and all five commitments plus the pin against the primary using
`opencharter_private.require_signing_auth_generation`. Keep admission closed
if qualification or comparison is unavailable. Use the same expected evidence
for each member request. Resolve the company and verified bearer inputs from
the [T88 member authentication boundary](signing-service.md#request-and-authority-boundaries).
Supply the company, generation, deployment commitment, Auth version, Auth
build commitment, policy commitment, issuer commitment and database commitment
in that order.

Within the accepting Read Committed transaction, call the generation check
first. It selects the exact active row `FOR SHARE`, then checks that row and
all expected evidence again in a fresh statement. Keep the lock through commit.
Disabling the row conflicts with this lock. An old profile check that waits
on its disable must fail after the disable commits, even when another
generation has already been recorded. Rollback of a competing disable leaves
the original generation eligible for a new check.

After the generation lock, take the company and exact grant locks, then Auth
user and session locks, in the [T88 order](signing-service.md#physical-transaction-profile).
Use [T111 eligibility and revocation](signing-member-revocation.md#checking-member-eligibility)
for the exact verified user, session and token deadlines. Recheck fresh
deadlines and resource authority at final authorization. Auth row and
revocation checks remain required after the generation check succeeds.
Keep these locks through commit and follow T88's separate release and
receipt rules.

## Single-deployment changes

1. Close member admission on every broker and worker serving this deployment.
   Fence stale workers and block new provisioning while the change is underway.
2. Disable each company's active generation against the existing primary.
   This waits for admitted member transactions to finish holding their shared
   locks. Confirm all disables committed and drain remaining member work and
   pending releases under the T88 rules. Resolve any uncertain disable outcome
   before proceeding.
3. Change the underlying Auth release, instance set, routing, effective session
   policy, configured issuer or database only after all companies are disabled
   and the deployment has drained. Keep admission closed during replacement,
   rollback and restore.
4. Have the independent deployment provisioner verify the exact image and its
   provenance, the effective policy at every instance behind the issuer, the
   issuer and routing, and the common primary database identity. Requalify
   the actual Auth and signing integration. Record each replacement at the
   next generation with the reverified evidence. If any instance is unverifiable,
   incompatible or different from the qualified profile, keep admission closed.
5. Start the new processes against the requalified primary and require startup
   comparison before opening admission. Each transaction still checks the same
   generation and exact commitments under lock. A restored primary must be
   reconciled with the independent current generation and qualification
   evidence before use.

Only the independent provisioner can attest the external state. The rollout
procedure applies across all companies even though SQL serializes each
company's profile separately.

## Privileges and verification

The table and invoker helpers have explicit ACL revokes and forced deny-only
RLS. The invoker functions that read or write it set `row_security = off`
so ordinary roles cannot mistake invisible evidence for a valid result. The
setting grants no RLS bypass. Migration 05500 adds no effective runtime grants
or activation configuration. Future scoped access needs the T88 protected
context, independent non-bypass role qualification and deployment approval.

The helpers return fixed unavailable (`42501`) or contention (`40001`)
errors. Qualify the physical connection, server and client diagnostics
through commit under the [T87 SQL boundary](signing-sql-privacy.md#required-write-boundary).

The rollback-only synthetic SQL fixture covers exact evidence and mismatches,
profile transitions, retained history, the shared row lock, T111 composition
and browser and worker denials.

The workspace CI job runs `bash scripts/db/signing_member_lock_races.sh`
against the T93 pinned disposable PostgreSQL image with networking disabled
and the real migrations through 05500. Run the same command locally after
preparing the image with `python3 .github/ci/prepare_race_image.py`. The suite
holds transactions open on independent connections and uses
`pg_blocking_pids` to check each wait. It verifies that an admitted transaction
drains before disable, a committed disable or replacement denies old evidence,
and a rolled-back replacement leaves it eligible. It races member eligibility
and sign-out for the exact session in both directions and checks the committed
or rolled-back revocation. An unrelated tenant completes while the original
connections still contend. Separate waits cross the stored session deadline
and the submitted JWT expiry using the database wall clock. A committed
account ban also denies a waiting member check.

The harness uses synthetic Auth rows and a privileged database test
connection to inspect the locks and run the private helpers. Live Auth
verification and non-bypass runtime permissions require separate isolated
qualification before activation. This suite adds no dependencies, deployment
configuration or licence changes. The tests and documentation use the
repository's AGPL-3.0-or-later licence.
