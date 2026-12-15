# Read-only Equity scenario shares

A share authorizes one authenticated recipient to open one immutable [private scenario](private-scenarios.md).
A link contains only the company and request UUIDs. Opening it requires the recipient's own session
and the same verified Equity grant recorded in the request. The share leaves all workspace
permissions and the ledger unchanged.

## Request, review and approve

Use the original authenticated Supabase bearer for each RPC. The RPCs derive the actor from the
signed subject and require the JSON boolean `is_anonymous: false`. They also check the active,
email-confirmed Auth user and the company membership. Supply the current company, grant UUID and
exact `updated_at` for the caller. Preserve timestamp precision and pass ledger revisions as
decimal strings through JSON.

1. The owner confirms the stored scenario, one internal recipient with existing Equity read
   permission, and a finite future expiry. Call `request_scenario_share` with a fresh request UUID,
   the scenario UUID, engine version and stored source revision, the recipient's exact user,
   membership ID and membership version, and the expiry. The owner must hold the scenario's
   original grant ID and current scenario management permission. Request IDs are single-use
   within a company. A later posting preserves the scenario's original historical revision.
2. An admin calls `review_scenario_share` with the request UUID and reviews the stored scope. The
   returned JSON holds the exact company, scenario, owner, recipient, both grants and versions,
   engine version, source revision and expiry. It contains metadata only. Show the scope before
   recording a human confirmation.
3. After confirmation, call `approve_scenario_share` with the request UUID and the complete JSON
   returned by review as `p_review`. Preserve all fields and timestamp strings. The database
   compares the JSON to the immutable owner request and verifies both grants before recording the
   admin's exact grant and approval time. The returned request UUID identifies the approved share.

T45 owns confirmation UI and link transport. The share RPCs are for direct authenticated human
actions. Any future agent integration must go through its own recorded approval boundary.

## Open and revoke

`open_shared_scenario` returns the exact scenario ID, name, creation time, stored source revision
and input envelope for the recorded recipient. Before disclosure it verifies the owner, recipient
and approver's exact current grant versions and active verified Auth records, approval, expiry
and revocation. A membership edit or replacement makes the prior request unusable. An authorized
owner may create a new request under the then-current grant and seek a new approval.

`revoke_scenario_share` accepts a pending or approved request UUID. An authorized owner with the
original owner grant or any current company admin can revoke. Revocation is permanent even after
the actor's grant changes. To share again, start a new request.

Every RPC takes the company lock before checking and locking the applicable membership and Auth
rows. At read committed isolation, requests that wait behind revocation or a grant change evaluate
the committed state before disclosing inputs. Expiry is checked against the database clock after
authority locks. A read authorized before a subsequent revocation has already released its data.

Request and decision history are append-only. An audit entry for each successful request, review,
approval, open and revocation records the actor, tenant, action, timestamp and request UUID.
Audit details omit input contents, ledger rows and session claims. RLS and revoked direct
privileges restrict the tables to the scoped RPCs.

## Deployment and verification

Apply migration `20261201003100_scenario_shares.sql` after T102's private scenario migration.
Before exposing the authenticated RPCs, require commit-only mode on every PostgREST instance that
serves them. The effective `db-tx-end` setting must be `commit` (`PGRST_DB_TX_END=commit` when
setting it through the environment). This mode commits successful transactions and ignores client
transaction overrides. The open RPC returns private inputs in the transaction that inserts the
audit row, so the transaction must commit before the gateway returns success.

Verify the effective behavior through the authenticated gateway on an isolated deployment before
enabling shares and after gateway configuration changes. With a synthetic approved share, open it
once normally and once with `Prefer: tx=rollback`. Both opens must succeed, the gateway must ignore
the transaction preference, and an independent database session must see one additional matching
audit row after each response. The disposable Supabase suite in `pnpm test:e2e:auth` runs this check
against the local gateway. Enable the RPCs only after confirming commit-only behavior for the
gateway serving them.

The SQL APIs use the existing Supabase Auth roles and audit log. There are no dependency or licence
changes. Code and tests use AGPL-3.0-or-later.
