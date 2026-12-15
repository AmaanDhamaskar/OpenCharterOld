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

The share RPCs serve direct authenticated human actions. Any future agent integration must
go through its own recorded approval boundary.

## Use scenario sharing in the workspace

1. The recipient opens `/equity/sharing` in their signed-in Equity workspace.
   They give their recipient reference to the owner through their chosen private channel.
   The reference contains their own company, user, membership and exact UTC grant version.
2. The owner opens the intended copy in the private scenario library and reviews a share
   request with that reference and a future UTC expiry. Confirm the displayed scenario ID,
   revision and recipient. Names can repeat. Give the administrator the displayed request ID.
3. The administrator opens **Manage scenario shares** in the library, checks that request ID,
   and reviews the stored request. The confirmation displays the exact immutable snapshot,
   recipient, grant versions and expiry. The server rechecks the reviewed scope and current
   authority before recording approval.
4. An authorized owner or administrator checks the request ID and selects **Copy approved link**.
   The server checks the committed receipt and current eligibility again. Copying places a
   same-origin URL on the clipboard and displays the URL for manual copying. The owner or
   administrator delivers it privately outside OpenCharter. The recipient opens it while
   signed in to the company with the approved grant.

The same management page shows pending, expired, revoked and approved states. An expired request
hides approval review and link copying. The copy action checks expiry again after reading and
reauthorizing the current receipt. An authorized owner or administrator confirms revocation
against the exact request. If a mutation response
is lost or its committed result cannot be verified, **Check receipt** recovers the original
attempt by its request ID, exact scope and actor grant. Recovery reads the receipt without
submitting another mutation. A receipt reports recorded history and current eligibility.
Opening the link independently rechecks recipient access and recomputes the approved snapshot.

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

The UI uses the existing Next.js 16.4.6 and React 19.3.1 (MIT) server actions, Zod 4.6.7
(MIT) and the browser clipboard. The SQL APIs use the existing Supabase Auth roles and
audit log. The workflow adds no configuration or dependencies. Code and tests use
AGPL-3.0-or-later.
