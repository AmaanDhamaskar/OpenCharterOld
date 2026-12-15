# Verify scenario share requests and decisions

After a share request, approval or revocation, use `read_scenario_share_receipt` in a new
transaction to check the committed state. Pass the exact `p_company_id` and `p_request_id`
with the caller's `p_membership_id` and `p_membership_updated_at`. Keep the request UUID
if the original response is lost. The request UUID is unique within its company.

Use the caller's authenticated Supabase bearer. The RPC requires a current verified Auth user
and the exact current company grant version. A current company admin can read a receipt.
The requester can read it while their original grant ID remains current and has Equity
scope. Pass the current version of that grant even if it changed since the request.
Only a current admin can read the history if the original owner grant was replaced.

## Response

- `request` matches the immutable T43 request metadata, including its company, request and
  scenario UUIDs, owner and recipient IDs with their recorded grants and versions, engine
  version, source ledger revision, expiry and creation time.
- `approval` and `revocation` are independent. Each is null until recorded and then contains
  `actor_id`, `membership_id`, `membership_updated_at` and `decided_at`. A request cancelled
  before approval has a revocation and a null approval.
- `eligible_to_open` reports whether the recorded approval is unrevoked, unexpired and backed
  by the exact live owner, recipient and approving admin grants and verified users. A later
  change to any of those grants can end eligibility while the decisions remain in the receipt.

When recovering from a lost response, compare the entire request scope to the intended request.
For approval or revocation, check the corresponding decision and compare the recorded actor
and grant version to the intended action. Keep timestamps at full precision and keep
`request.ledger_revision` as a decimal string. A receipt describes the committed record at the
time of the read. A failed receipt call leaves the outcome unknown.

The RPC uses T43's company lock and reads fresh state at read committed isolation. Each
successful read records an `equity.scenario.share.receipt.read` audit entry with the caller,
company, request UUID and time. If the audit fails, the RPC fails. The response contains only
share metadata. Only [T43's open RPC](scenario-security.md#open-and-revoke) can return the
scenario inputs, after checking the recipient's own session and current authority.

## Deployment

Apply `20261201003200_scenario_share_receipts.sql` after the T43 migration. Serve this RPC
through the same [commit-only PostgREST configuration](scenario-security.md#deployment-and-verification)
as T43 so a successful receipt read commits its audit entry. Run the authorization tests
with `pnpm test:db` against isolated local Supabase. There are no new dependencies, settings
or licence changes. The migration and tests use AGPL-3.0-or-later.
