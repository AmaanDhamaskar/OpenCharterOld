# M4-T266 Keep guest deadline guards valid when the private executor returns

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T266-signing-guest-commit-roles |
| Base | milestone/M4 |
| Depends on | T87, T88, T102, T113, T122, T234, T240, T241, T255 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Support the T88 execute-only guest login for the committed consent, document preparation and release operations without granting it direct table access. M4-T255 review round 1 identified the distinction between the effective executor during a protected command and the caller at deferred trigger execution.

## Scope

One forward migration 20261201005776 under supabase/migrations/, isolated fixtures under supabase/tests/, scripts/db/ and directly related private test helpers under packages/signing/src/ plus docs/signing-service.md, docs/signing-electronic-consent.md and docs/signing-document-release.md. Use PostgreSQL 17. No changes to applied migrations, production grants, activation, unrelated flows or bypass roles in the product.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reproduce the deferred invoker behavior on the pinned PostgreSQL runtime and fix the T234, T240 and T241 commit checks under separate authenticated login and restricted execution roles. Keep the execution identity, current session, exact rows and links, locked live authorization, journal event and receipt checks inside the protected write with all relevant locks held through commit. Require the documented COMMIT or rollback immediately after finish. Prevent further changes in the same transaction from silently invalidating those checks.
- [ ] Preserve exclusive deadline checks at commit itself, even for a delayed commit after the accepting function returns. Preserve physical transaction and login identity and T87 fixed diagnostics. Never give the calling login relation access. Keep FORCE RLS, deny policies and ACLs, safe search paths and existing historical evidence intact. Reconcile the T88 guidance on forcing pending constraints inside the privileged block with leaving only the necessary commit guards deferred.
- [ ] Verify all three genuine operations commit successfully through a distinct execute-only login and effective command role on the disposable harness. Test late commit rollback, invalid pending or crossed records, forbidden direct reads and writes, current authorization, and unchanged behavior under the existing isolated fixtures. Document the synthetic role setup and any remaining deployment qualification. Record which checks must be completed by the private entry point before returning for T163, T184 and T215.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow up T255 review round 1. The deferred T234, T240 and T241 triggers currently need executor privileges after the private command returns.

- in_progress — Apply the T255 role finding to T234, T240 and T241 with a forward migration. Exercise genuine protected writes, authorization and deadlines under separate roles.

- in_review — PR #651 at babccb8. Hosted run 52950273054 passed. Independent review assigned. Split-role fixture covered consent and both document operations, including late rollback.

- in_review — APPROVE. Round 1 on PR #651. Round 1 approved. Consent, preparation and document release commit under the execute-only guest login with both deadlines enforced.

- done — PR #651 squash-merged at 5f2e22b. Round 1 approved. Consent, preparation and document release commit under the execute-only guest login with both deadlines enforced.
