# M4-T95 Bind a separate administrator decision to the exact reviewed send or share

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T95-signing-delivery-decisions |
| Base | milestone/M4 |
| Depends on | T10, T16, T56, T71, T77, T79, T87, T88 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Keep one authoritative, immutable administrator disposition on the exact review, independently of the reviewer and any Governance or Equity decision.

## Scope

Only a new private storage migration under supabase/migrations/ starting at 20261201005430, isolated tests under supabase/tests/ and docs/signing-decisions.md. Follow docs/signing.md, ADR 0030, T77, T87 and T88. No exposed role or RPC, user authentication, delivery, lifecycle transition or authorization from caller assertions.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Store at most one initial disposition per exact review. Bind tenant, envelope, purpose, mode, both review identities, exact T04 commitment, T77 terms, deciding administrator user, reserved membership identity and full grant version, action, trusted decision time and unique operation and evidence identities. Preserve history on grant withdrawal. Reject changes and replacement. Bind a positive decision to the exact T10 send_authorized event and member principal. Distinguish viewer share from signing send. Rejection must prevent approval on that review and must never appear as an authorization.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit. Require a current reviewed selection, current T77 terms and applicable link at insertion. Check strict expiry under lock. Bind the evidence and event atomically and document the later service's separate session, T79, source, access, audit, replay and revocation checks. An isolated decision row cannot send a message or release content.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Test both modes, viewer-only share, exact event and disposition binding, crossed scope, stale review, same-role grant edit, rejection followed by approval, rollback and replay. Exercise fixed failure diagnostics under the T87 rules. Never include the input commitment in an error.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Persist the initial send or share decision separately from review and transport.

- in_progress — Implement private immutable send and share decisions in 05430 with isolated RLS tests and no delivery or service access.

- in_review — PR #486 at e4df805. Hosted run 52158742074 passed. Independent review assigned. Round 1 covers the private 05430 decision and T10 event. Guard now checks the private terms lookup privilege and rejects forged times under RLS.

- changes_requested — Round 1 on PR #486. Linked consent eligibility lacks decision-level coverage.

- changes_requested — Fix 1 assigned at e4df805. Extend the isolated linked-consent fixture. Verify the exact event and separately stale consent reviewer and author grants without residual effects.

- in_review — PR #486 at 67d179c. Hosted run 52163959640 passed. Independent review assigned. Round 2 covers linked consent approval and independent changes to each governance grant.

- in_review — APPROVE. Hosted run 52163959640 passed. Round 2 approved. A send or share needs an exact administrator decision. The linked consent tests recheck both Governance grants. Delivery remains disabled.

- done — PR #486 squash-merged at cb9d3f1. Round 2 approved. A send or share needs an exact administrator decision. The linked consent tests recheck both Governance grants. Delivery remains disabled.
