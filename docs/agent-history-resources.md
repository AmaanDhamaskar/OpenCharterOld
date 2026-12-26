# Recheck assistant history resources

T106 calls `createAssistantHistoryResourceCheck({ env, companyKeys })` in the
private worker. Pass the independently confirmed T105 registration with its
original binding and invocation session ID, the T124 assistant projection, and
the T106-verified viewer's `sessionId` and `accessToken`. Pass the request's
cancellation signal. A different live session for the original actor can read
under the exact original membership ID, membership version and task grant.
The original session ID supplies provenance. The current bearer authorizes
resource access. A false result withholds the projection.

The checker reads the current exact Equity revision with the viewer's RLS
session. It confirms the selected holder or class at the registered civil date
when applicable and verifies recorded ledger values at that cutoff. It uses
[T23's ledger evidence rules](agent-ledger-answers.md) to compare the exact
ordered bundle, including each citation's answer or replay role. Rows beyond
the cutoff appear only when the dated rows cannot reproduce the answer.
The checker rereads the registered manual Compliance filter or exact obligation
twice and checks the recorded obligation revisions, due dates, status and
titles. An interrupted projection still requires its registered selection to be
eligible. A recorded financing draft must match the deterministic M2
interpretation of the original question.

Vault excerpts, including those in incomplete responses and record drafts,
require the same nonprivileged, supported current versions, document titles,
page text and reviewed terms. The checker opens only the cited pages using
the T64 commit-only audited reader. It checks the complete review state
reported on each page and verifies all applicable decisions. It rechecks
version eligibility and the title after the audited reads. A projection
with no Vault evidence requires a current grant for the original workspace.
The checker makes no new search or model request and never replays a graph.

T106 owns T105 current authority, history head, settlement, audit confirmation
and the user-facing handoff. Call the resource checker again as part of the
final recheck after audit and before release, with the same verified viewer
and projection. Honor cancellation and bearer expiry at handoff. T126
verifies Compliance closure receipts and their evidence. The history
checker cannot acquire an invocation or run the T36 active readers.

## Configuration

Use the existing `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY`. When checking Vault evidence, supply the
worker company key wrapper and the existing service credential. Enable
`AGENT_VAULT_COMMIT_ONLY_GATEWAY` only after verifying the configured
gateway as documented in the [Vault reader deployment guide](agent-vault-reader.md).
Each call has a 25-second total deadline and honors the caller's cancellation.
Equity reads keep their existing shorter bounds.

OpenCharter code uses AGPL-3.0-or-later. The existing Zod dependency uses MIT.
There are no new dependencies, deployment settings or migrations.

[History access](agent-history-access.md) ·
[History recovery](agent-history-recovery.md) ·
[Active-run readers](agent-readers.md)
