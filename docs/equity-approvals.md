# Equity approvals

An Equity decision is one administrator's explicit approval or rejection of an
[immutable proposal](equity-proposals.md). The decision journal, `public.equity_decisions`,
records the verified user, membership ID and grant version, decision, and UTC decision time.
Its tenant-qualified foreign key binds the request and complete review digest to the exact
proposal. The proposal retains the proposer and original grant, operation, expected ledger
revision, validated OCF batch, import context and exact vault evidence links.

## Record a decision

Use `public.record_equity_decision` with the acting user's authenticated Supabase session.
The procedure derives the actor from `auth.uid()` and requires a current admin grant for the
target company. Display the exact proposal and its effect before confirmation. Submit the
membership ID, full timestamp and review digest captured for that review, together with the
explicit decision. Preserve all fractional timestamp digits. Keep the digest and review
parameters out of URLs and diagnostics.

| Parameter | Required value |
| --- | --- |
| `p_company_id` | UUID of the company under review |
| `p_request_id` | Immutable request UUID |
| `p_review_sha256` | The exact 64-character lowercase hex review digest |
| `p_decision` | `approve` or `reject` |
| `p_membership_id` | Admin membership UUID captured for the review |
| `p_membership_updated_at` | Exact version timestamp of that membership |

The JSON receipt contains `company_id`, `request_id`, `decision_id`, `actor_id`,
`membership_id`, `membership_updated_at`, `decision`, `decided_at`, `intent`,
`expected_revision` (a decimal string) and `review_sha256` (lowercase hex). Scoped
review and execution reads belong to [M2-T48](tasks/M2/M2-T48-proposal-read.md).
Recover ambiguous outcomes from authoritative state before presenting another confirmation.

The procedure requires READ COMMITTED. It checks the exact current admin grant before taking
the company row lock. After acquiring that lock, it rechecks the admin grant and verifies the
proposer grant by ID and exact `updated_at`. Shared row locks on both grants last until the
transaction ends. The procedure checks the full digest and compares the immutable request's
prior revision with the fresh ledger head. Grant changes and ledger changes can invalidate an
outstanding review. Each proposal accepts one decision. An exact replay or a request to replace
a recorded decision is rejected.

| SQLSTATE | Meaning |
| --- | --- |
| `22023` | Invalid decision inputs |
| `25000` | Transaction isolation must be READ COMMITTED |
| `42501` | Decision authority is unavailable |
| `P0002` | Review is unavailable or changed, or the ledger revision changed |
| `23505` | The request already has a decision |
| `P0001` | The decision or its audit records could not be stored |

The journal has deny-by-default RLS. Direct table access is revoked for browser and worker roles.
Only the authenticated role can execute the decision function, which also rejects anonymous Auth
users. Approval and rejection each append an Equity history event and audit record with the
tenant, request, resulting status, actor and time. The audit record carries the status in its
action name and has empty details. A failed history or audit insert rolls back the decision.

## Posting handoff

[M2-T23](tasks/M2/M2-T23-atomic-posting.md) can use a recorded `approve` decision ID as its
`approval_id`, joining on the same company, request and review digest. The posting operation
must acquire the company lock before reading current state, lock and recheck the original
grants, confirm the revision and decision, and atomically consume the decision to post the
validated batch. Historical IDs and timestamps survive membership revocation. An admin's
decision authorizes entering the change in the ledger. Corporate consent and instrument
evidence remain linked to the immutable request for verification. The decision procedure
records only the human decision and its history.

The migration uses existing PostgreSQL 17 and Supabase Auth primitives. It adds no dependencies
or runtime configuration and is licensed under AGPL-3.0-or-later.

Run `bash scripts/db/equity_decision_races.sh` with the local Supabase Postgres
`17.12.0.006` Docker image to verify authorization and state changes under contention. The script
creates and removes its own network-isolated database with fictional fixtures.
